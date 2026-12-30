//! Quicknet tlock tenders. No operator, upgrade entry point or privileged opener.
#![no_std]

mod consts;
use consts::{FP_HALF, G2_GENERATOR};
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype,
    crypto::bls12_381::{Bls12381Fr, Bls12381G2Affine},
    token,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Map, Vec,
};

const BEACON: &str = "CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G";
const GENESIS: u64 = 1_692_803_367;
const DAY: u64 = 86_400;
// A ledger close time can trail wall time. Reserve ten quicknet periods.
const LEAD: u64 = 30;

#[contractclient(name = "BeaconClient")]
pub trait Beacon {
    fn current_round(env: Env) -> u64;
    fn randomness(env: Env, round: u64) -> Option<BytesN<32>>;
}

fn beacon(e: &Env) -> BeaconClient<'_> {
    BeaconClient::new(e, &Address::from_str(e, BEACON))
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadTerms = 1,
    BadRound = 2,
    AlreadyExists = 3,
    UnknownTender = 4,
    Closed = 5,
    BadDeposit = 6,
    DuplicateBid = 7,
    Full = 8,
    NotPublished = 9,
    UnknownBid = 10,
    AlreadyOpened = 11,
    WrongOpening = 12,
    TooSoon = 13,
    AlreadySettled = 14,
    ShortDelivery = 15,
    NothingOwed = 16,
}

#[contracttype]
#[derive(Clone)]
pub struct Bid {
    pub bidder: Address,
    pub u: BytesN<96>,
    pub v: BytesN<32>,
    pub w: BytesN<32>,
    pub price: Option<i128>,
}

#[contracttype]
#[derive(Clone)]
pub struct Tender {
    pub buyer: Address,
    pub text_hash: BytesN<32>,
    pub token: Address,
    pub budget: i128,
    pub deposit: i128,
    pub round: u64,
    pub release: u64,
    pub close: u64,
    pub bids: Vec<Bid>,
    pub settled: bool,
    pub winner: Option<Address>,
    pub owed: Map<Address, i128>,
}

fn save(e: &Env, id: u64, t: &Tender) {
    let store = e.storage().persistent();
    store.set(&id, t);
    // Cover the longest round, opening window and emergency wait.
    let ttl = 45 * 17_280;
    store.extend_ttl(&id, ttl / 2, ttl);
    e.storage().instance().extend_ttl(ttl / 2, ttl);
}

fn take(e: &Env, t: &Tender, from: &Address, amount: i128) -> Result<(), Error> {
    let tok = token::Client::new(e, &t.token);
    let me = e.current_contract_address();
    let before = tok.balance(&me);
    tok.transfer(from, &me, &amount);
    if tok.balance(&me) - before != amount {
        return Err(Error::ShortDelivery);
    }
    Ok(())
}

// A missing account or frozen trustline must not strand everybody else's funds.
fn pay(e: &Env, t: &mut Tender, to: Address, amount: i128) {
    let tok = token::Client::new(e, &t.token);
    if amount > 0
        && !matches!(
            tok.try_transfer(&e.current_contract_address(), &to, &amount),
            Ok(Ok(()))
        )
    {
        t.owed.set(to, amount);
    }
}

// tlock-js 0.9.0 H3: little-endian counter, then shift just the first byte.
fn commitment(e: &Env, sigma: &BytesN<32>, message: &BytesN<32>) -> Result<[u8; 96], Error> {
    const ORDER: [u8; 32] = [
        0x73, 0xed, 0xa7, 0x53, 0x29, 0x9d, 0x7d, 0x48, 0x33, 0x39, 0xd8, 0x08, 0x09, 0xa1, 0xd8,
        0x05, 0x53, 0xbd, 0xa4, 0x02, 0xff, 0xfe, 0x5b, 0xfe, 0xff, 0xff, 0xff, 0xff, 0x00, 0x00,
        0x00, 0x01,
    ];
    let mut pre = Bytes::from_slice(e, b"IBE-H3");
    pre.append(&sigma.clone().into());
    pre.append(&message.clone().into());
    let seed = e.crypto().sha256(&pre).to_array();
    for i in 1..u16::MAX {
        let mut input = Bytes::from_array(e, &i.to_le_bytes());
        input.extend_from_array(&seed);
        let mut r = e.crypto().sha256(&input).to_array();
        r[0] >>= 1;
        if r >= ORDER {
            continue;
        }
        if r == [0; 32] {
            return Err(Error::WrongOpening);
        }
        let g = Bls12381G2Affine::from_bytes(BytesN::from_array(e, &G2_GENERATOR));
        let point = (g * Bls12381Fr::from_bytes(BytesN::from_array(e, &r))).to_array();
        // Compressed G2 sort flag uses y.c1, breaking zero ties with y.c0.
        let mut u: [u8; 96] = point[..96].try_into().unwrap();
        let y: [u8; 48] = point[96..144].try_into().unwrap();
        u[0] |= 0x80;
        if y > FP_HALF || (y == [0; 48] && point[144..] > FP_HALF[..]) {
            u[0] |= 0x20;
        }
        return Ok(u);
    }
    Err(Error::WrongOpening)
}

#[contract]
pub struct OpenTender;

#[contractimpl]
impl OpenTender {
    #[allow(clippy::too_many_arguments)]
    pub fn create(
        env: Env,
        buyer: Address,
        nonce: u64,
        text_hash: BytesN<32>,
        token: Address,
        budget: i128,
        deposit: i128,
        round: u64,
        window: u64,
    ) -> Result<u64, Error> {
        buyer.require_auth();
        if budget <= 0
            || budget > u64::MAX as i128
            || deposit <= 0
            || deposit > (i128::MAX - budget) / 16
            || !(30..=DAY).contains(&window)
        {
            return Err(Error::BadTerms);
        }
        let now = beacon(&env).current_round();
        if round < now + 2 || round > now + 864_000 {
            return Err(Error::BadRound);
        }
        let release = GENESIS + (round - 1) * 3;
        if env.ledger().timestamp() + LEAD >= release {
            return Err(Error::BadRound);
        }
        let mut seed = buyer.clone().to_xdr(&env);
        seed.extend_from_array(&nonce.to_be_bytes());
        let id = u64::from_be_bytes(
            env.crypto().sha256(&seed).to_array()[..8]
                .try_into()
                .unwrap(),
        );
        if env.storage().persistent().has(&id) {
            return Err(Error::AlreadyExists);
        }
        let t = Tender {
            buyer,
            text_hash,
            token,
            budget,
            deposit,
            round,
            release,
            close: release + window,
            bids: Vec::new(&env),
            settled: false,
            winner: None,
            owed: Map::new(&env),
        };
        take(&env, &t, &t.buyer, budget)?;
        save(&env, id, &t);
        Ok(id)
    }

    pub fn read(env: Env, tender: u64) -> Result<Tender, Error> {
        env.storage()
            .persistent()
            .get(&tender)
            .ok_or(Error::UnknownTender)
    }

    pub fn bid(
        env: Env,
        tender: u64,
        bidder: Address,
        u: BytesN<96>,
        v: BytesN<32>,
        w: BytesN<32>,
        deposit: i128,
    ) -> Result<(), Error> {
        bidder.require_auth();
        let mut t = Self::read(env.clone(), tender)?;
        if env.ledger().timestamp() + LEAD >= t.release {
            return Err(Error::Closed);
        }
        if deposit != t.deposit {
            return Err(Error::BadDeposit);
        }
        if bidder == t.buyer || t.bids.iter().any(|b| b.bidder == bidder) {
            return Err(Error::DuplicateBid);
        }
        if t.bids.len() == 16 {
            return Err(Error::Full);
        }
        take(&env, &t, &bidder, deposit)?;
        t.bids.push_back(Bid {
            bidder,
            u,
            v,
            w,
            price: None,
        });
        save(&env, tender, &t);
        Ok(())
    }

    pub fn open(
        env: Env,
        tender: u64,
        bidder: Address,
        sigma: BytesN<32>,
        message: BytesN<32>,
    ) -> Result<i128, Error> {
        let mut t = Self::read(env.clone(), tender)?;
        let now = env.ledger().timestamp();
        if now < t.release {
            return Err(Error::TooSoon);
        }
        if now >= t.close {
            return Err(Error::Closed);
        }
        // Beacon.submit stores a record exclusively after a successful BLS check.
        if beacon(&env).randomness(&t.round).is_none() {
            return Err(Error::NotPublished);
        }
        let (i, mut bid) = t
            .bids
            .iter()
            .enumerate()
            .find(|(_, b)| b.bidder == bidder)
            .ok_or(Error::UnknownBid)?;
        if bid.price.is_some() {
            return Err(Error::AlreadyOpened);
        }
        let mut pre = Bytes::from_slice(&env, b"IBE-H4");
        pre.append(&sigma.clone().into());
        let mask = env.crypto().sha256(&pre).to_array();
        let msg = message.to_array();
        let w = bid.w.to_array();
        let mut context = Bytes::from_array(&env, &tender.to_be_bytes());
        context.append(&bidder.to_xdr(&env));
        let price = u64::from_be_bytes(msg[..8].try_into().unwrap()) as i128;
        if price == 0
            || msg[20..] != env.crypto().sha256(&context).to_array()[..12]
            || (0..32).any(|j| msg[j] ^ mask[j] != w[j])
            || commitment(&env, &sigma, &message)? != bid.u.to_array()
        {
            return Err(Error::WrongOpening);
        }
        bid.price = Some(price);
        t.bids.set(i as u32, bid);
        save(&env, tender, &t);
        Ok(price)
    }

    pub fn settle(env: Env, tender: u64) -> Result<Option<Address>, Error> {
        let mut t = Self::read(env.clone(), tender)?;
        if t.settled {
            return Err(Error::AlreadySettled);
        }
        let now = env.ledger().timestamp();
        if now < t.close {
            return Err(Error::TooSoon);
        }
        // No publication ever needed for an empty tender. After a week even
        // a missing beacon cannot prevent refunds (or undo verified openings).
        if !t.bids.is_empty()
            && now < t.close + 7 * DAY
            && beacon(&env).randomness(&t.round).is_none()
        {
            return Err(Error::NotPublished);
        }
        let mut best = 0;
        for b in t.bids.iter() {
            if let Some(price) = b.price {
                if price <= t.budget && (best == 0 || price < best) {
                    best = price;
                    t.winner = Some(b.bidder);
                }
            }
        }
        let mut rest = t.budget - best;
        t.settled = true;
        token::Client::new(&env, &t.token).balance(&env.current_contract_address());
        for b in t.bids.clone().iter() {
            if best > 0 && b.price.is_none() {
                rest += t.deposit;
            } else {
                let amount = t.deposit
                    + if Some(&b.bidder) == t.winner.as_ref() {
                        best
                    } else {
                        0
                    };
                pay(&env, &mut t, b.bidder, amount);
            }
        }
        let buyer = t.buyer.clone();
        pay(&env, &mut t, buyer, rest);
        save(&env, tender, &t);
        Ok(t.winner)
    }

    pub fn claim(env: Env, tender: u64, recipient: Address) -> Result<(), Error> {
        let mut t = Self::read(env.clone(), tender)?;
        let amount = t.owed.get(recipient.clone()).ok_or(Error::NothingOwed)?;
        t.owed.remove(recipient.clone());
        save(&env, tender, &t);
        token::Client::new(&env, &t.token).transfer(
            &env.current_contract_address(),
            &recipient,
            &amount,
        );
        Ok(())
    }
}

#[cfg(test)]
mod test;
