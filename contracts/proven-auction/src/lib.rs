//! A sealed auction that pays only on a proof.
//!
//! Seat 0 sells, one to five others bid once. Each bidder puts in the stake together with a commitment to their bid,
//! `Poseidon("lathra/bid/v1", session, seat, bid, blinding)`. When all are in, somebody who was told the bids makes a Groth16 proof that this
//! seat won and that this is the price (`circuits/auction.circom` has the rules), and `settle` pays by it. The contract takes the
//! commitments, the stake and the reserve for the check from its own storage and works out the payouts itself.
//!
//! - There is no operator key: whoever has the proof may send it, and nobody's signature stands in for it.
//! - There is no admin and no way to replace this code or its verifying key (`vk.rs`).
//! - No proof in time: anybody may call `refund`, and every stake goes back.
//! - Somebody who can't be paid, because their account is closed for example, holds up nobody: their amount stays here for them, and
//!   `claim` pays it to the same address later.
//!
//! What it does not do: it can't make anybody prove anything, so whoever knows the bids can let an auction end in a refund. And it can't
//! make a token behave: an issuer that may claw it back can take it from this contract, too, and a token contract of somebody's own can
//! charge the sender extra or let balances shrink, so that the last ones to be paid find too little here. Ordinary Stellar assets do neither.
#![no_std]

mod groth16;
mod vk;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, xdr::ToXdr, Address, Bytes, BytesN, Env, String, Vec,
};

pub const BIDDERS: usize = 5;
pub const MIN_PLAYERS: u32 = 2;
pub const MAX_PLAYERS: u32 = BIDDERS as u32 + 1;
pub const MIN_TIMEOUT_SECS: u64 = 60;
pub const MAX_TIMEOUT_SECS: u64 = 7 * 86_400;
/// The seller can end up with twice the stake, and an account on Stellar holds at most `i64::MAX` of a token.
pub const MAX_STAKE: i128 = i64::MAX as i128 / 2;
/// 80 characters of four bytes
pub const MAX_ITEM_BYTES: u32 = 320;
/// Session ids: first 8 bytes of sha256(domain || creator XDR || salt), the same as SessionHub's.
pub const SESSION_ID_DOMAIN: &[u8] = b"lathra/session-id/v3";
/// What a session is called inside a proof: sha256(domain || network || this contract || id), its first byte 0 so that it fits the field.
pub const PROOF_SESSION_DOMAIN: &[u8] = b"lathra/proven-auction/v1";

const DAY_LEDGERS: u32 = 17_280;
const KEEP_LEDGERS: u32 = 60 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The proof does not show that this winner and this price follow from this session's commitments.
    ProofRefused = 1,
    /// No such seat, a price that is negative or above the stake, or a price without a winner.
    BadResult = 2,
    /// 2 to 6 different players, and whoever opens it is one of them.
    InvalidPlayers = 3,
    /// The stake is more than 0 and at most `MAX_STAKE`.
    InvalidStake = 4,
    /// The reserve is between 0 and the stake.
    InvalidReserve = 5,
    InvalidTimeout = 6,
    /// The item has 1 to 320 bytes.
    InvalidItem = 7,
    /// This creator already used this salt: pick another one.
    SessionExists = 8,
    UnknownSession = 9,
    /// It was settled or refunded already.
    SessionNotOpen = 10,
    /// Its time is over: only refund() is possible now.
    SessionTimedOut = 11,
    /// refund() before its time is over.
    TimeoutNotReached = 12,
    NotAPlayer = 13,
    AlreadyDeposited = 14,
    /// A bidder brings a commitment that is a number of the field and not 0; the seller brings none.
    BadCommitment = 15,
    /// Not everybody is in yet.
    NotFunded = 16,
    /// Nothing is waiting for this player here.
    NothingToClaim = 17,
    /// This token would deliver less than the stake here.
    ShortDelivery = 18,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Settled = 1,
    Refunded = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Session {
    pub id: u64,
    pub creator: Address,
    /// what is sold, in the seller's words
    pub item: String,
    pub token: Address,
    /// seat 0 sells
    pub players: Vec<Address>,
    pub stake: i128,
    /// the lowest price
    pub reserve: i128,
    pub deposited: Vec<bool>,
    /// by seat; 0 for the seller and for whoever is not in yet
    pub commitments: Vec<BytesN<32>>,
    pub opened_at: u64,
    pub timeout_at: u64,
    pub status: Status,
    /// a seat, or 0: not sold (also while it is open)
    pub winner: u32,
    pub price: i128,
    /// what each seat got at the end, or gets with `claim`
    pub payouts: Vec<i128>,
    /// the part of it that could not be paid yet
    pub owed: Vec<i128>,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Session(u64),
}

#[contractevent(topics = ["lathra", "opened"])]
pub struct Opened {
    #[topic]
    pub id: u64,
    pub token: Address,
    pub stake: i128,
    pub reserve: i128,
    pub timeout_at: u64,
}

#[contractevent(topics = ["lathra", "deposit"])]
pub struct Deposited {
    #[topic]
    pub id: u64,
    pub player: Address,
    pub amount: i128,
    pub commitment: BytesN<32>,
}

#[contractevent(topics = ["lathra", "settled"])]
pub struct Settled {
    #[topic]
    pub id: u64,
    pub winner: u32,
    pub price: i128,
    pub payouts: Vec<i128>,
    pub owed: Vec<i128>,
}

#[contractevent(topics = ["lathra", "refunded"])]
pub struct Refunded {
    #[topic]
    pub id: u64,
    pub payouts: Vec<i128>,
    pub owed: Vec<i128>,
}

#[contractevent(topics = ["lathra", "claimed"])]
pub struct Claimed {
    #[topic]
    pub id: u64,
    pub player: Address,
    pub amount: i128,
}

fn load(env: &Env, id: u64) -> Result<Session, Error> {
    env.storage().persistent().get(&Key::Session(id)).ok_or(Error::UnknownSession)
}

fn save(env: &Env, s: &Session) {
    let key = Key::Session(s.id);
    env.storage().persistent().set(&key, s);
    // 60 days, bought when it is opened; a later call adds to it only if half of that is gone
    env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS / 2, KEEP_LEDGERS);
    env.storage().instance().extend_ttl(KEEP_LEDGERS / 2, KEEP_LEDGERS);
}

fn session_id(env: &Env, creator: &Address, salt: &BytesN<32>) -> u64 {
    let mut pre = Bytes::from_slice(env, SESSION_ID_DOMAIN);
    pre.append(&creator.to_xdr(env));
    pre.extend_from_array(&salt.to_array());
    let h = env.crypto().sha256(&pre).to_array();
    u64::from_be_bytes(h[..8].try_into().unwrap())
}

fn proof_session(env: &Env, id: u64) -> [u8; 32] {
    let mut pre = Bytes::from_slice(env, PROOF_SESSION_DOMAIN);
    pre.extend_from_array(&env.ledger().network_id().to_array());
    // the XDR of a contract's address ends with its 32 bytes
    let me = env.current_contract_address().to_xdr(env);
    pre.append(&me.slice(me.len() - 32..));
    pre.extend_from_array(&id.to_be_bytes());
    let mut h = env.crypto().sha256(&pre).to_array();
    h[0] = 0;
    h
}

fn number(x: i128) -> [u8; 32] {
    let mut b = [0; 32];
    b[16..].copy_from_slice(&x.to_be_bytes());
    b
}

/// Does the proof show that this is how this session ended? Everything else in the statement comes from the contract's storage.
fn proven(env: &Env, s: &Session, winner: u32, price: i128, proof: &BytesN<256>) -> Result<(), Error> {
    if s.deposited.iter().any(|d| !d) {
        return Err(Error::NotFunded);
    }
    if winner >= s.players.len() || price < 0 || price > s.stake || (winner == 0 && price != 0) {
        return Err(Error::BadResult);
    }
    // in the order of the circuit: session, players, one commitment for each bidder's seat, stake, reserve, winner, price
    let mut public = [[0u8; 32]; vk::PUBLIC];
    public[0] = proof_session(env, s.id);
    public[1] = number(s.players.len() as i128);
    for (seat, c) in s.commitments.iter().enumerate().skip(1) {
        public[1 + seat] = c.to_array();
    }
    public[2 + BIDDERS] = number(s.stake);
    public[3 + BIDDERS] = number(s.reserve);
    public[4 + BIDDERS] = number(winner as i128);
    public[5 + BIDDERS] = number(price);
    if !groth16::holds(env, &public, proof) {
        return Err(Error::ProofRefused);
    }
    Ok(())
}

/// Pays everybody what `s.payouts` says. Whoever can't be paid is owed it, and nobody else notices.
/// (A transaction that brings too little budget or too small a footprint fails as a whole; the host does not let that be caught.)
fn pay(env: &Env, s: &mut Session) {
    let tok = token::Client::new(env, &s.token);
    let me = env.current_contract_address();
    // Inside a transfer of this token (an account's signature check can call us from there) no payout would go through, though everybody can
    // be paid. This call fails there, too, and with it all of it: then nothing has ended yet.
    if s.payouts.iter().any(|amount| amount > 0) {
        tok.balance(&me);
    }
    for (seat, amount) in s.payouts.clone().iter().enumerate() {
        let seat = seat as u32;
        let paid = amount == 0 || matches!(tok.try_transfer(&me, s.players.get_unchecked(seat), &amount), Ok(Ok(())));
        s.owed.set(seat, if paid { 0 } else { amount });
    }
    save(env, s);
}

#[contract]
pub struct ProvenAuction;

#[contractimpl]
impl ProvenAuction {
    /// A new auction. `players[0]` sells `item`; everybody puts in the same stake, and no bid can be higher than it.
    #[allow(clippy::too_many_arguments)]
    pub fn open(
        env: Env,
        creator: Address,
        salt: BytesN<32>,
        item: String,
        token: Address,
        players: Vec<Address>,
        stake: i128,
        reserve: i128,
        timeout_secs: u64,
    ) -> Result<u64, Error> {
        creator.require_auth();
        let n = players.len();
        if !(MIN_PLAYERS..=MAX_PLAYERS).contains(&n) || !players.contains(&creator) {
            return Err(Error::InvalidPlayers);
        }
        for (i, p) in players.iter().enumerate() {
            if players.first_index_of(&p) != Some(i as u32) || p == env.current_contract_address() {
                return Err(Error::InvalidPlayers);
            }
        }
        if stake <= 0 || stake > MAX_STAKE {
            return Err(Error::InvalidStake);
        }
        if reserve < 0 || reserve > stake {
            return Err(Error::InvalidReserve);
        }
        if !(MIN_TIMEOUT_SECS..=MAX_TIMEOUT_SECS).contains(&timeout_secs) {
            return Err(Error::InvalidTimeout);
        }
        if !(1..=MAX_ITEM_BYTES).contains(&item.len()) {
            return Err(Error::InvalidItem);
        }
        let id = session_id(&env, &creator, &salt);
        if env.storage().persistent().has(&Key::Session(id)) {
            return Err(Error::SessionExists);
        }
        let now = env.ledger().timestamp();
        let none = BytesN::from_array(&env, &[0; 32]);
        let mut s = Session {
            id,
            creator,
            item,
            token,
            players,
            stake,
            reserve,
            deposited: Vec::new(&env),
            commitments: Vec::new(&env),
            opened_at: now,
            timeout_at: now + timeout_secs,
            status: Status::Open,
            winner: 0,
            price: 0,
            payouts: Vec::new(&env),
            owed: Vec::new(&env),
        };
        // all lists have their full length from the start, so that later calls don't make the entry larger
        for _ in 0..n {
            s.deposited.push_back(false);
            s.commitments.push_back(none.clone());
            s.payouts.push_back(0);
            s.owed.push_back(0);
        }
        save(&env, &s);
        Opened { id, token: s.token, stake, reserve, timeout_at: s.timeout_at }.publish(&env);
        Ok(id)
    }

    /// Puts in the player's stake, a bidder's together with the commitment to their bid. Neither can be changed or taken back.
    pub fn join(env: Env, id: u64, player: Address, commitment: Option<BytesN<32>>) -> Result<(), Error> {
        player.require_auth();
        let mut s = load(&env, id)?;
        if s.status != Status::Open {
            return Err(Error::SessionNotOpen);
        }
        if env.ledger().timestamp() >= s.timeout_at {
            return Err(Error::SessionTimedOut);
        }
        let seat = s.players.first_index_of(&player).ok_or(Error::NotAPlayer)?;
        if s.deposited.get_unchecked(seat) {
            return Err(Error::AlreadyDeposited);
        }
        let none = BytesN::from_array(&env, &[0; 32]);
        let commitment = match (seat, commitment) {
            (0, None) => none,
            (1.., Some(c)) if c != none && groth16::in_field(&c.to_array()) => c,
            _ => return Err(Error::BadCommitment),
        };
        s.deposited.set(seat, true);
        s.commitments.set(seat, commitment.clone());
        save(&env, &s);
        // a token that keeps a part for itself would have the rest paid out of other sessions' stakes
        let (tok, me) = (token::Client::new(&env, &s.token), env.current_contract_address());
        let before = tok.balance(&me);
        tok.transfer(&player, &me, &s.stake);
        if tok.balance(&me) - before < s.stake {
            return Err(Error::ShortDelivery);
        }
        Deposited { id, player, amount: s.stake, commitment }.publish(&env);
        Ok(())
    }

    /// Ends the auction and pays everybody, if the proof holds. Anybody may send it. `winner` 0: not sold, and `price` is 0 then.
    pub fn settle(env: Env, id: u64, winner: u32, price: i128, proof: BytesN<256>) -> Result<(), Error> {
        let mut s = load(&env, id)?;
        if s.status != Status::Open {
            return Err(Error::SessionNotOpen);
        }
        if env.ledger().timestamp() >= s.timeout_at {
            return Err(Error::SessionTimedOut);
        }
        proven(&env, &s, winner, price, &proof)?;
        s.status = Status::Settled;
        s.winner = winner;
        s.price = price;
        for seat in 0..s.players.len() {
            s.payouts.set(seat, s.stake);
        }
        // the price moves inside the stakes, so the payouts always make the pot
        s.payouts.set(0, s.stake + price);
        if winner > 0 {
            s.payouts.set(winner, s.stake - price);
        }
        pay(&env, &mut s);
        Settled { id, winner, price, payouts: s.payouts, owed: s.owed }.publish(&env);
        Ok(())
    }

    /// Nobody brought a proof in time: every stake goes back to whoever put it in. Anybody may call it.
    pub fn refund(env: Env, id: u64) -> Result<(), Error> {
        let mut s = load(&env, id)?;
        if s.status != Status::Open {
            return Err(Error::SessionNotOpen);
        }
        if env.ledger().timestamp() < s.timeout_at {
            return Err(Error::TimeoutNotReached);
        }
        s.status = Status::Refunded;
        for (seat, paid_in) in s.deposited.iter().enumerate() {
            s.payouts.set(seat as u32, if paid_in { s.stake } else { 0 });
        }
        pay(&env, &mut s);
        Refunded { id, payouts: s.payouts, owed: s.owed }.publish(&env);
        Ok(())
    }

    /// Pays a player what `settle` or `refund` could not, to the same address and once. Anybody may call it. Fails while it still can't be paid.
    pub fn claim(env: Env, id: u64, player: Address) -> Result<i128, Error> {
        let mut s = load(&env, id)?;
        let seat = s.players.first_index_of(&player).ok_or(Error::NotAPlayer)?;
        let amount = s.owed.get_unchecked(seat);
        if amount == 0 {
            return Err(Error::NothingToClaim);
        }
        s.owed.set(seat, 0);
        save(&env, &s);
        token::Client::new(&env, &s.token).transfer(&env.current_contract_address(), &player, &amount);
        Claimed { id, player, amount }.publish(&env);
        Ok(amount)
    }

    // ---------------------------------------------------------- views

    /// Runs `settle`'s check of the proof alone, against this session's commitments. It changes nothing and works after the end, too.
    pub fn check(env: Env, id: u64, winner: u32, price: i128, proof: BytesN<256>) -> Result<(), Error> {
        proven(&env, &load(&env, id)?, winner, price, &proof)
    }

    pub fn get_session(env: Env, id: u64) -> Result<Session, Error> {
        load(&env, id)
    }

    /// The id `open` will give this creator and salt.
    pub fn session_id_for(env: Env, creator: Address, salt: BytesN<32>) -> u64 {
        session_id(&env, &creator, &salt)
    }

    /// The number that stands for this session in commitments and proofs.
    pub fn proof_session(env: Env, id: u64) -> BytesN<32> {
        BytesN::from_array(&env, &proof_session(&env, id))
    }

    /// The verifying key: alpha, beta, gamma, delta, then one point more than there are public numbers.
    pub fn key(env: Env) -> Bytes {
        let mut b = Bytes::from_array(&env, &vk::ALPHA);
        for g2 in [&vk::BETA, &vk::GAMMA, &vk::DELTA] {
            b.extend_from_array(g2);
        }
        for ic in &vk::IC {
            b.extend_from_array(ic);
        }
        b
    }

    /// sha256 of the compiled circuit the key was made for.
    pub fn circuit(env: Env) -> BytesN<32> {
        BytesN::from_array(&env, &vk::CIRCUIT)
    }
}

#[cfg(test)]
mod test;
