//! Every rule both ways. The proofs in here are real: the server's prover makes them with the key that `vk.rs` belongs to.
extern crate std;

use super::*;
use lathra_auction_proof::{commitment, hammer, Bid, Claim, Prover};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    crypto::Hash,
    testutils::{Address as _, IssuerFlags, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, IntoVal, InvokeError, Val,
};
use std::{sync::OnceLock, vec::Vec as StdVec};

const START: i128 = 10_000;
const STAKE: i128 = 200;
const TIMEOUT: u64 = 600;

fn prover() -> &'static Prover {
    static P: OnceLock<Prover> = OnceLock::new();
    P.get_or_init(Prover::ours)
}

struct Auction {
    env: Env,
    hub: ProvenAuctionClient<'static>,
    token: Address,
    issuer: StellarAssetClient<'static>,
    players: StdVec<Address>,
    id: u64,
    reserve: i128,
    bids: StdVec<Bid>,
}

fn blinding(n: u8) -> [u8; 32] {
    let mut b = [n; 32];
    b[0] = 0;
    b
}

impl Auction {
    /// Opened, and nobody has put anything in.
    fn new(bids: &[u64], reserve: i128) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_465_600);
        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        let token = sac.address();
        let issuer = StellarAssetClient::new(&env, &token);
        let players: StdVec<Address> = (0..=bids.len()).map(|_| Address::generate(&env)).collect();
        for p in &players {
            issuer.mint(p, &START);
        }
        let hub = ProvenAuctionClient::new(&env, &env.register(ProvenAuction, ()));
        let bids = bids.iter().zip(1..).map(|(&amount, i)| Bid { amount, blinding: blinding(i) }).collect();
        let mut a = Auction { env, hub, token, issuer, players, id: 0, reserve, bids };
        a.id = a.open(1);
        a
    }
    fn open(&self, salt: u8) -> u64 {
        self.hub.open(&self.players[0], &BytesN::from_array(&self.env, &[salt; 32]), &self.item(), &self.token, &self.all(), &STAKE, &self.reserve, &TIMEOUT)
    }
    fn item(&self) -> String {
        String::from_str(&self.env, "a lamp")
    }
    fn all(&self) -> Vec<Address> {
        Vec::from_slice(&self.env, &self.players)
    }
    fn commitment(&self, id: u64, seat: usize) -> BytesN<32> {
        let c = commitment(&self.hub.proof_session(&id).to_array(), seat as u32, &self.bids[seat - 1]).unwrap();
        BytesN::from_array(&self.env, &c)
    }
    fn join(&self, id: u64, seat: usize) {
        self.hub.join(&id, &self.players[seat], &(seat > 0).then(|| self.commitment(id, seat)));
    }
    /// Opened, and everybody is in.
    fn full(bids: &[u64], reserve: i128) -> Self {
        let a = Self::new(bids, reserve);
        (0..a.players.len()).for_each(|seat| a.join(a.id, seat));
        a
    }
    fn right(&self) -> Claim {
        hammer(&self.bids.iter().map(|b| b.amount).collect::<StdVec<_>>(), self.reserve as u64)
    }
    fn prove(&self, id: u64) -> BytesN<256> {
        let session = self.hub.proof_session(&id).to_array();
        let (_, p) = prover().end(&session, STAKE as u64, self.reserve as u64, &self.bids).unwrap();
        BytesN::from_array(&self.env, &p)
    }
    fn settle(&self) {
        let c = self.right();
        self.hub.settle(&self.id, &c.winner, &(c.price as i128), &self.prove(self.id));
    }
    fn has(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(who)
    }
    /// What each player has more or less than at the start.
    fn moved(&self) -> StdVec<i128> {
        self.players.iter().map(|p| self.has(p) - START).collect()
    }
    fn later(&self, secs: u64) {
        self.env.ledger().set_timestamp(self.env.ledger().timestamp() + secs);
    }
    fn session(&self) -> Session {
        self.hub.get_session(&self.id)
    }
    /// The contract still has exactly what it owes.
    fn adds_up(&self) {
        let s = self.session();
        assert_eq!(self.has(&self.hub.address), s.owed.iter().sum::<i128>());
        assert_eq!(s.payouts.iter().sum::<i128>(), STAKE * s.deposited.iter().filter(|d| *d).count() as i128);
    }
}

fn is<T: core::fmt::Debug, C: core::fmt::Debug>(r: Result<Result<T, C>, Result<Error, InvokeError>>, e: Error) {
    match r {
        Err(Ok(got)) => assert_eq!(got, e),
        other => panic!("{other:?} and not {e:?}"),
    }
}

// ------------------------------------------------------------------ what is right

#[test]
fn the_highest_bid_wins_and_pays_the_second_highest() {
    let a = Auction::full(&[120, 75, 30], 20);
    assert_eq!(a.moved(), [-200; 4]);
    a.settle();
    assert_eq!(a.moved(), [75, -75, 0, 0]);
    let s = a.session();
    assert_eq!((s.status, s.winner, s.price), (Status::Settled, 1, 75));
    assert_eq!(s.payouts, vec![&a.env, 275, 125, 200, 200]);
    a.adds_up();
}

#[test]
fn every_kind_of_end() {
    for (bids, reserve, moved) in [
        (&[80u64][..], 25, &[25i128, -25][..]),          // one bidder pays the reserve
        (&[80], 0, &[0, 0]),                             // or nothing without one
        (&[24, 10], 25, &[0, 0, 0]),                     // all below the reserve
        (&[0, 0], 0, &[0, 0, 0]),                        // all pass
        (&[40, 90, 90], 0, &[90, 0, -90, 0]),            // equal: the lowest seat
        (&[200, 200], 200, &[200, -200, 0]),             // the whole stake
        (&[10, 20, 30, 40, 50], 0, &[40, 0, 0, 0, 0, -40]), // six players
    ] {
        let a = Auction::full(bids, reserve);
        a.settle();
        assert_eq!(a.moved(), moved, "{bids:?} with the reserve {reserve}");
        a.adds_up();
    }
}

#[test]
fn anybody_may_check_without_sending_also_afterwards() {
    let a = Auction::full(&[120, 75], 0);
    let p = a.prove(a.id);
    a.hub.check(&a.id, &1, &75, &p);
    a.settle();
    a.hub.check(&a.id, &1, &75, &p);
    is(a.hub.try_check(&a.id, &2, &75, &p), Error::ProofRefused);
    is(a.hub.try_check(&a.id, &1, &76, &p), Error::ProofRefused);
}

// ------------------------------------------------------------------ what is wrong

#[test]
fn another_winner_or_price_is_refused() {
    let a = Auction::full(&[120, 75, 30], 20);
    let p = a.prove(a.id);
    for (winner, price) in [(2, 75), (3, 75), (1, 74), (1, 76), (1, 0), (1, 200), (0, 0)] {
        is(a.hub.try_settle(&a.id, &winner, &price, &p), Error::ProofRefused);
    }
    for (winner, price) in [(4, 75), (u32::MAX, 75), (0, 75), (1, -1), (1, 201), (1, i128::MIN), (1, i128::MAX)] {
        is(a.hub.try_settle(&a.id, &winner, &price, &p), Error::BadResult);
    }
    assert_eq!((a.moved(), a.session().status), (StdVec::from([-200; 4]), Status::Open));
}

#[test]
fn a_changed_proof_is_refused() {
    let a = Auction::full(&[120, 75], 0);
    let p = a.prove(a.id).to_array();
    // A instead of C, and C instead of A: points of the curve, but no proof
    let mut swapped = p;
    swapped[..64].copy_from_slice(&p[192..]);
    swapped[192..].copy_from_slice(&p[..64]);
    is(a.hub.try_settle(&a.id, &1, &75, &BytesN::from_array(&a.env, &swapped)), Error::ProofRefused);
    // the empty proof: every point is the neutral one
    is(a.hub.try_settle(&a.id, &1, &75, &BytesN::from_array(&a.env, &[0; 256])), Error::ProofRefused);
    // no points of the curve at all: the host stops it
    for at in [10, 40, 100, 200, 255] {
        let mut bad = p;
        bad[at] ^= 1;
        assert!(a.hub.try_settle(&a.id, &1, &75, &BytesN::from_array(&a.env, &bad)).is_err());
    }
    assert_eq!(a.moved(), [-200; 3]);
}

#[test]
fn a_proof_works_once_and_for_its_own_session() {
    let a = Auction::full(&[120, 75], 0);
    let p = a.prove(a.id);
    a.hub.settle(&a.id, &1, &75, &p);
    is(a.hub.try_settle(&a.id, &1, &75, &p), Error::SessionNotOpen);
    // the same people, the same bids, the same blindings: another session
    let two = a.open(2);
    (0..3).for_each(|seat| a.join(two, seat));
    is(a.hub.try_settle(&two, &1, &75, &p), Error::ProofRefused);
    a.hub.settle(&two, &1, &75, &a.prove(two));
    // and the same session id in another contract
    let other = ProvenAuctionClient::new(&a.env, &a.env.register(ProvenAuction, ()));
    let id = other.open(&a.players[0], &BytesN::from_array(&a.env, &[1; 32]), &a.item(), &a.token, &a.all(), &STAKE, &0, &TIMEOUT);
    assert_eq!(id, a.id);
    assert_ne!(other.proof_session(&id), a.hub.proof_session(&id));
}

#[test]
fn a_commitment_copied_from_another_session_or_seat_has_no_proof() {
    // seat 2 puts in what seat 1 made, or what it made itself for another session
    for theirs in [|a: &Auction, _: u64| a.commitment(a.id, 1), |a: &Auction, two: u64| a.commitment(two, 2)] {
        let a = Auction::new(&[120, 75], 0);
        let two = a.open(2);
        a.join(a.id, 0);
        a.join(a.id, 1);
        a.hub.join(&a.id, &a.players[2], &Some(theirs(&a, two)));
        is(a.hub.try_settle(&a.id, &1, &75, &a.prove(a.id)), Error::ProofRefused);
        // it ends in a refund
        a.later(TIMEOUT);
        a.hub.refund(&a.id);
        assert_eq!(a.moved(), [0; 3]);
    }
}

#[test]
fn swapped_seats_are_refused() {
    let a = Auction::new(&[120, 75], 0);
    a.join(a.id, 0);
    a.hub.join(&a.id, &a.players[1], &Some(a.commitment(a.id, 2)));
    a.hub.join(&a.id, &a.players[2], &Some(a.commitment(a.id, 1)));
    let p = a.prove(a.id);
    is(a.hub.try_settle(&a.id, &1, &75, &p), Error::ProofRefused);
    is(a.hub.try_settle(&a.id, &2, &75, &p), Error::ProofRefused);
}

#[test]
fn a_bid_above_the_stake_has_no_proof() {
    let a = Auction::full(&[201, 75], 0);
    let session = a.hub.proof_session(&a.id).to_array();
    for claim in [Claim { winner: 1, price: 75 }, Claim { winner: 2, price: 0 }, Claim { winner: 0, price: 0 }] {
        assert!(prover().prove(&session, STAKE as u64, 0, &a.bids, &claim).is_err());
    }
    // a proof about a larger stake is a proof about another auction
    let (c, p) = prover().end(&session, 201, 0, &a.bids).unwrap();
    is(a.hub.try_settle(&a.id, &c.winner, &(c.price as i128), &BytesN::from_array(&a.env, &p)), Error::ProofRefused);
    // and so is one about another reserve
    let a = Auction::full(&[120, 75], 80);
    let (c, p) = prover().end(&a.hub.proof_session(&a.id).to_array(), STAKE as u64, 0, &a.bids).unwrap();
    assert_eq!(c.price, 75);
    is(a.hub.try_settle(&a.id, &1, &75, &BytesN::from_array(&a.env, &p)), Error::ProofRefused);
}

#[test]
fn a_proof_that_leaves_a_bidder_out_is_refused() {
    let a = Auction::full(&[120, 75, 100], 0);
    let (c, p) = prover().end(&a.hub.proof_session(&a.id).to_array(), STAKE as u64, 0, &a.bids[..2]).unwrap();
    assert_eq!((c.winner, c.price), (1, 75));
    is(a.hub.try_settle(&a.id, &1, &75, &BytesN::from_array(&a.env, &p)), Error::ProofRefused);
}

// ------------------------------------------------------------------ before and after

#[test]
fn nothing_ends_before_everybody_is_in() {
    let a = Auction::new(&[120, 75], 0);
    a.join(a.id, 0);
    a.join(a.id, 1);
    let p = a.prove(a.id);
    is(a.hub.try_settle(&a.id, &1, &75, &p), Error::NotFunded);
    is(a.hub.try_check(&a.id, &1, &75, &p), Error::NotFunded);
    is(a.hub.try_refund(&a.id), Error::TimeoutNotReached);
    a.later(TIMEOUT - 1);
    is(a.hub.try_refund(&a.id), Error::TimeoutNotReached);
    a.later(1);
    a.hub.refund(&a.id);
    // whoever didn't come gets nothing
    assert_eq!(a.moved(), [0; 3]);
    assert_eq!(a.session().payouts, vec![&a.env, 200, 200, 0]);
    a.adds_up();
}

#[test]
fn time_is_up_for_joining_and_settling() {
    let a = Auction::new(&[120, 75], 0);
    a.join(a.id, 0);
    a.later(TIMEOUT);
    is(a.hub.try_join(&a.id, &a.players[1], &Some(a.commitment(a.id, 1))), Error::SessionTimedOut);
    let a = Auction::full(&[120, 75], 0);
    let p = a.prove(a.id);
    a.later(TIMEOUT - 1);
    a.hub.check(&a.id, &1, &75, &p);
    a.later(1);
    is(a.hub.try_settle(&a.id, &1, &75, &p), Error::SessionTimedOut);
    a.hub.refund(&a.id);
    is(a.hub.try_refund(&a.id), Error::SessionNotOpen);
    is(a.hub.try_settle(&a.id, &1, &75, &p), Error::SessionNotOpen);
    is(a.hub.try_join(&a.id, &a.players[1], &Some(a.commitment(a.id, 1))), Error::SessionNotOpen);
    assert_eq!((a.moved(), a.session().status), (StdVec::from([0; 3]), Status::Refunded));
}

#[test]
fn no_refund_after_it_was_settled() {
    let a = Auction::full(&[120, 75], 0);
    a.settle();
    a.later(TIMEOUT);
    is(a.hub.try_refund(&a.id), Error::SessionNotOpen);
    assert_eq!(a.moved(), [75, -75, 0]);
}

#[test]
fn who_can_join_and_with_what() {
    let a = Auction::new(&[120, 75], 0);
    let c = a.commitment(a.id, 1);
    let of = |b: [u8; 32]| Some(BytesN::from_array(&a.env, &b));
    is(a.hub.try_join(&a.id, &a.players[0], &Some(c.clone())), Error::BadCommitment);
    is(a.hub.try_join(&a.id, &a.players[1], &None), Error::BadCommitment);
    is(a.hub.try_join(&a.id, &a.players[1], &of([0; 32])), Error::BadCommitment);
    is(a.hub.try_join(&a.id, &a.players[1], &of(groth16::FIELD)), Error::BadCommitment);
    is(a.hub.try_join(&a.id, &a.players[1], &of([255; 32])), Error::BadCommitment);
    is(a.hub.try_join(&a.id, &Address::generate(&a.env), &Some(c.clone())), Error::NotAPlayer);
    is(a.hub.try_join(&(a.id + 1), &a.players[1], &Some(c.clone())), Error::UnknownSession);
    assert_eq!(a.moved(), [0; 3]);
    a.join(a.id, 1);
    is(a.hub.try_join(&a.id, &a.players[1], &Some(a.commitment(a.id, 2))), Error::AlreadyDeposited);
    assert_eq!(a.session().commitments.get_unchecked(1), c);
    assert_eq!(a.moved(), [0, -200, 0]);
}

/// A player who hasn't got the stake is not in, and neither is their commitment.
#[test]
fn no_stake_no_seat() {
    let a = Auction::new(&[120, 75], 0);
    TokenClient::new(&a.env, &a.token).transfer(&a.players[1], &a.players[0], &(START - STAKE + 1));
    assert!(a.hub.try_join(&a.id, &a.players[1], &Some(a.commitment(a.id, 1))).is_err());
    let s = a.session();
    assert_eq!((s.deposited.get_unchecked(1), s.commitments.get_unchecked(1).to_array()), (false, [0; 32]));
}

#[test]
fn only_the_player_and_the_creator_sign() {
    let a = Auction::full(&[120, 75], 0);
    let p = a.prove(a.id);
    // from here on nobody signs anything
    a.env.set_auths(&[]);
    assert!(a.hub.try_join(&a.id, &a.players[1], &Some(a.commitment(a.id, 1))).is_err());
    assert!(a.hub.try_open(&a.players[0], &BytesN::from_array(&a.env, &[9; 32]), &a.item(), &a.token, &a.all(), &STAKE, &0, &TIMEOUT).is_err());
    a.hub.settle(&a.id, &1, &75, &p);
    assert_eq!(a.moved(), [75, -75, 0]);
}

#[test]
fn what_can_be_opened() {
    let a = Auction::new(&[120, 75], 0);
    let (e, p) = (&a.env, &a.players);
    let salt = BytesN::from_array(e, &[7; 32]);
    let try_open = |players: Vec<Address>, stake: i128, reserve: i128, secs: u64, item: &str| {
        a.hub.try_open(&p[0], &salt, &String::from_str(e, item), &a.token, &players, &stake, &reserve, &secs)
    };
    let three = || a.all();
    let some = |n: usize| Vec::from_iter(e, core::iter::once(p[0].clone()).chain((1..n).map(|_| Address::generate(e))));
    is(try_open(some(1), 200, 0, 600, "a"), Error::InvalidPlayers);
    is(try_open(some(7), 200, 0, 600, "a"), Error::InvalidPlayers);
    is(try_open(vec![e, p[0].clone(), p[1].clone(), p[1].clone()], 200, 0, 600, "a"), Error::InvalidPlayers);
    is(try_open(vec![e, p[1].clone(), p[2].clone()], 200, 0, 600, "a"), Error::InvalidPlayers);
    is(try_open(vec![e, p[0].clone(), a.hub.address.clone()], 200, 0, 600, "a"), Error::InvalidPlayers);
    for stake in [0, -1, MAX_STAKE + 1, i64::MAX as i128, i128::MAX] {
        is(try_open(three(), stake, 0, 600, "a"), Error::InvalidStake);
    }
    is(try_open(three(), 200, -1, 600, "a"), Error::InvalidReserve);
    is(try_open(three(), 200, 201, 600, "a"), Error::InvalidReserve);
    is(try_open(three(), 200, 0, 59, "a"), Error::InvalidTimeout);
    is(try_open(three(), 200, 0, 7 * 86_400 + 1, "a"), Error::InvalidTimeout);
    is(try_open(three(), 200, 0, 600, ""), Error::InvalidItem);
    is(try_open(three(), 200, 0, 600, &"a".repeat(321)), Error::InvalidItem);
    let id = try_open(some(6), MAX_STAKE, MAX_STAKE, 7 * 86_400, &"a".repeat(320)).unwrap().unwrap();
    assert_eq!(id, a.hub.session_id_for(&p[0], &salt));
    is(try_open(three(), 200, 0, 60, "a"), Error::SessionExists);
}

// ------------------------------------------------------------------ somebody who can't be paid

#[test]
fn a_closed_account_holds_up_nobody() {
    for closed in 0..4 {
        let a = Auction::full(&[120, 75, 30], 0);
        let full = [75, -75, 0, 0];
        a.issuer.set_authorized(&a.players[closed], &false);
        a.settle();
        for (seat, m) in a.moved().into_iter().enumerate() {
            assert_eq!(m, if seat == closed { -200 } else { full[seat] }, "seat {seat}, and {closed} is closed");
        }
        let owed = 200 + full[closed];
        let s = a.session();
        assert_eq!((s.status, s.owed.get_unchecked(closed as u32), s.owed.iter().sum::<i128>()), (Status::Settled, owed, owed));
        a.adds_up();
        // still closed: nothing is lost by trying
        assert!(a.hub.try_claim(&a.id, &a.players[closed]).is_err());
        a.adds_up();
        a.issuer.set_authorized(&a.players[closed], &true);
        assert_eq!(a.hub.claim(&a.id, &a.players[closed]), owed);
        assert_eq!(a.moved(), full);
        a.adds_up();
        is(a.hub.try_claim(&a.id, &a.players[closed]), Error::NothingToClaim);
    }
}

#[test]
fn the_same_in_a_refund() {
    let a = Auction::new(&[120, 75, 30], 0);
    (0..3).for_each(|seat| a.join(a.id, seat));
    a.issuer.set_authorized(&a.players[1], &false);
    a.issuer.set_authorized(&a.players[3], &false);
    a.later(TIMEOUT);
    a.hub.refund(&a.id);
    assert_eq!(a.moved(), [0, -200, 0, 0]);
    assert_eq!(a.session().owed, vec![&a.env, 0, 200, 0, 0]);
    a.adds_up();
    a.issuer.set_authorized(&a.players[1], &true);
    a.hub.claim(&a.id, &a.players[1]);
    assert_eq!(a.moved(), [0; 4]);
    // whoever never put anything in is owed nothing
    is(a.hub.try_claim(&a.id, &a.players[3]), Error::NothingToClaim);
    a.adds_up();
}

/// What one session owes can't be taken through another one, nor by somebody else.
#[test]
fn a_claim_is_for_one_player_in_one_session() {
    let a = Auction::full(&[120, 75], 0);
    let two = a.open(2);
    (0..3).for_each(|seat| a.join(two, seat));
    is(a.hub.try_claim(&a.id, &a.players[1]), Error::NothingToClaim); // it is still open
    a.issuer.set_authorized(&a.players[2], &false);
    a.settle();
    a.issuer.set_authorized(&a.players[2], &true);
    is(a.hub.try_claim(&two, &a.players[2]), Error::NothingToClaim);
    is(a.hub.try_claim(&a.id, &a.players[1]), Error::NothingToClaim);
    is(a.hub.try_claim(&a.id, &Address::generate(&a.env)), Error::NotAPlayer);
    is(a.hub.try_claim(&7, &a.players[2]), Error::UnknownSession);
    assert_eq!(a.hub.claim(&a.id, &a.players[2]), 200);
    assert_eq!(a.has(&a.hub.address), 600, "the other session's stakes are all there");
}

// ------------------------------------------------------------------ odd accounts, odd tokens, odd amounts

/// An account whose signature check ends an auction: in the middle of a transfer, when the token can't be called again.
#[contract]
struct Meddler;
#[contracttype]
#[derive(Clone)]
struct Plan {
    hub: Address,
    id: u64,
    /// none: a refund
    end: Option<BytesN<256>>,
}
#[contractimpl]
impl Meddler {
    pub fn plan(env: Env, plan: Plan) {
        env.storage().instance().set(&0, &plan);
    }
}
#[contractimpl]
impl CustomAccountInterface for Meddler {
    type Signature = Val;
    type Error = Error;
    fn __check_auth(env: Env, _payload: Hash<32>, _signature: Val, _calls: Vec<Context>) -> Result<(), Error> {
        let plan: Plan = env.storage().instance().get(&0).unwrap();
        let hub = ProvenAuctionClient::new(&env, &plan.hub);
        match plan.end {
            Some(proof) => hub.settle(&plan.id, &1, &75, &proof),
            None => hub.refund(&plan.id),
        }
        Ok(())
    }
}

/// Whoever calls from inside a transfer of the same token ends nothing. Otherwise everybody would have to claim what they could have had at once.
#[test]
fn it_can_not_be_ended_from_inside_a_transfer() {
    for refund in [false, true] {
        let a = Auction::full(&[120, 75], 0);
        let meddler = a.env.register(Meddler, ());
        a.issuer.mint(&meddler, &10);
        let end = (!refund).then(|| a.prove(a.id));
        MeddlerClient::new(&a.env, &meddler).plan(&Plan { hub: a.hub.address.clone(), id: a.id, end });
        if refund {
            a.later(TIMEOUT);
        }
        let args = (&meddler, &a.players[2], 1i128).into_val(&a.env);
        let transfer = MockAuthInvoke { contract: &a.token, fn_name: "transfer", args, sub_invokes: &[] };
        a.env.set_auths(&[MockAuth { address: &meddler, invoke: &transfer }.into()]);
        assert!(TokenClient::new(&a.env, &a.token).try_transfer(&meddler, &a.players[2], &1).is_err());
        assert_eq!((a.session().status, a.moved(), a.has(&meddler)), (Status::Open, StdVec::from([-200; 3]), 10));
        // called as anybody else calls it, it pays everybody
        if refund {
            a.hub.refund(&a.id);
        } else {
            a.settle();
        }
        assert_eq!(a.moved(), if refund { [0, 0, 0] } else { [75, -75, 0] });
        assert_eq!(a.session().owed, vec![&a.env, 0, 0, 0]);
    }
}

/// A token that keeps one unit of every transfer for itself, once it is told to.
#[contract]
struct Skimming;
#[contractimpl]
impl Skimming {
    pub fn mint(env: Env, to: Address, amount: i128) {
        env.storage().persistent().set(&to, &(Self::balance(env.clone(), to.clone()) + amount));
    }
    pub fn keep(env: Env, part: i128) {
        env.storage().instance().set(&0, &part);
    }
    pub fn balance(env: Env, id: Address) -> i128 {
        env.storage().persistent().get(&id).unwrap_or(0)
    }
    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let part: i128 = env.storage().instance().get(&0).unwrap_or(0);
        Self::mint(env.clone(), from, -amount);
        Self::mint(env, to, amount - part);
    }
}

#[test]
fn a_token_that_delivers_less_does_not_take_from_other_sessions() {
    let mut a = Auction::new(&[120, 75], 0);
    a.token = a.env.register(Skimming, ());
    let token = SkimmingClient::new(&a.env, &a.token);
    a.players.iter().for_each(|p| token.mint(p, &START));
    let (one, two) = (a.open(2), a.open(3));
    (0..3).for_each(|seat| a.join(one, seat));
    token.keep(&1);
    is(a.hub.try_join(&two, &a.players[0], &None), Error::ShortDelivery);
    assert_eq!(a.moved(), [-200; 3], "nothing was taken");
    assert!(!a.hub.get_session(&two).deposited.get_unchecked(0));
    // more than was asked for harms nobody
    token.keep(&-1);
    a.join(two, 0);
    assert_eq!(a.has(&a.hub.address), 3 * STAKE + STAKE + 1);
}

/// The largest stake, all of it bid, and a seller with an ordinary Stellar account, which holds no more than `i64::MAX`.
#[test]
fn the_largest_payout_fits_an_account() {
    let mut a = Auction::new(&[MAX_STAKE as u64, MAX_STAKE as u64], 0);
    // the issuer of another asset: an account of the ledger, not a contract
    let seller = a.env.register_stellar_asset_contract_v2(Address::generate(&a.env)).issuer().address();
    a.issuer.trust(&seller);
    a.players[0] = seller.clone();
    a.issuer.mint(&seller, &MAX_STAKE);
    a.players[1..].iter().for_each(|p| a.issuer.mint(p, &(MAX_STAKE - START)));
    a.id = a.hub.open(&seller, &BytesN::from_array(&a.env, &[5; 32]), &a.item(), &a.token, &a.all(), &MAX_STAKE, &0, &TIMEOUT);
    (0..3).for_each(|seat| a.join(a.id, seat));
    let session = a.hub.proof_session(&a.id).to_array();
    let (c, p) = prover().end(&session, MAX_STAKE as u64, 0, &a.bids).unwrap();
    assert_eq!((c.winner, c.price as i128), (1, MAX_STAKE));
    a.hub.settle(&a.id, &1, &MAX_STAKE, &BytesN::from_array(&a.env, &p));
    assert_eq!(a.has(&seller), i64::MAX as i128 - 1);
    assert_eq!((a.has(&a.players[1]), a.has(&a.players[2])), (0, MAX_STAKE));
    assert_eq!(a.session().owed, vec![&a.env, 0, 0, 0]);
    // and an account does not hold more: this is what a larger stake could have led to
    assert!(a.issuer.try_mint(&seller, &2).is_err());
}

// ------------------------------------------------------------------ the key

#[test]
fn the_contract_tells_its_key_and_circuit() {
    let a = Auction::new(&[1], 0);
    let key = a.hub.key();
    assert_eq!(key.len(), 64 + 3 * 128 + 12 * 64);
    assert_eq!(key.slice(..64), Bytes::from_array(&a.env, &vk::ALPHA));
    assert_eq!(key.slice(key.len() - 64..), Bytes::from_array(&a.env, &vk::IC[11]));
    let about = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../crates/auction-proof/key/key.json")).unwrap();
    let hex: std::string::String = a.hub.circuit().to_array().iter().map(|b| std::format!("{b:02x}")).collect();
    assert!(about.contains(&hex), "the contract's circuit is not the prover's");
}
