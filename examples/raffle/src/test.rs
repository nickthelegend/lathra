//! Every way a raffle can end, with the real VRF and beacon contracts and a real drand round.
extern crate std;

use super::*;
use lathra_beacon::Beacon;
use lathra_vrf::{Error as VrfError, Vrf as LathraVrf, VrfClient as RealVrf, DST, GENESIS, PERIOD};
use soroban_sdk::{
    crypto::bls12_381::Bls12381Fr,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, IssuerFlags, Ledger,
    },
    token::StellarAssetClient,
    xdr::{self, ToXdr, WriteXdr},
    Bytes,
};
use std::{rc::Rc, vec, vec::Vec};

const PRICE: i128 = 5_0000000;
/// What every account has before it buys.
const START: i128 = 100_0000000;

fn hex<const N: usize>(s: &serde_json::Value) -> [u8; N] {
    let s = s.as_str().unwrap();
    let bytes: Vec<u8> = (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect();
    bytes.try_into().unwrap()
}

struct World {
    env: Env,
    raffles: RafflesClient<'static>,
    vrf: RealVrf<'static>,
    money: TokenClient<'static>,
    asset: StellarAssetClient<'static>,
    credit: xdr::Asset,
    secret: [u8; 32],
    drand: [u8; 96],
    /// A proof that lands now waits for the drand round we have the real signature of.
    now: u64,
    round_at: u64,
}

fn world() -> World {
    let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
    env.mock_all_auths();
    let key: serde_json::Value = serde_json::from_str(include_str!("../../../fixtures/vrf/vectors.json")).unwrap();
    let rounds: serde_json::Value = serde_json::from_str(include_str!("../../../fixtures/drand/quicknet.json")).unwrap();
    let round = &rounds["rounds"][4];

    let beacon = env.register(Beacon, ());
    let vrf = env.register(LathraVrf, (BytesN::from_array(&env, &hex::<192>(&key["public_key"])), beacon));
    let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    let raffles = env.register(Raffles, (vrf.clone(), asset.address()));
    let round_at = GENESIS + (round["round"].as_u64().unwrap() - 1) * PERIOD;
    World {
        raffles: RafflesClient::new(&env, &raffles),
        vrf: RealVrf::new(&env, &vrf),
        money: TokenClient::new(&env, &asset.address()),
        asset: StellarAssetClient::new(&env, &asset.address()),
        credit: asset.asset(),
        secret: hex(&key["secret_key"]),
        drand: hex(&round["signature_uncompressed"]),
        now: round_at - 12,
        round_at,
        env,
    }
}

impl World {
    fn id(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }
    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }
    /// Raffle `n`, sold out a minute before `closes_at` to so many new accounts.
    fn sold(&self, n: u8, tickets: usize, closes_at: u64) -> (BytesN<32>, Vec<Address>) {
        let id = self.id(n);
        self.at(closes_at - 60);
        self.raffles.open(&id, &PRICE, &(tickets.max(1) as u32 + 1), &closes_at);
        let buyers: Vec<Address> = (0..tickets).map(|_| Address::generate(&self.env)).collect();
        for (i, b) in buyers.iter().enumerate() {
            self.asset.mint(b, &START);
            assert_eq!(self.raffles.buy(&id, b), i as u32);
        }
        (id, buyers)
    }
    fn draw(&self, id: &BytesN<32>, at: u64) -> BytesN<32> {
        self.at(at);
        self.raffles.draw(id)
    }
    /// The proof lands at `now`, and with it the round we can finish with.
    fn prove(&self, draw: &BytesN<32>) {
        self.at(self.now);
        let bls = self.env.crypto().bls12_381();
        let h = bls.hash_to_g1(draw.as_ref(), &Bytes::from_slice(&self.env, DST));
        let key = Bls12381Fr::from_bytes(BytesN::from_array(&self.env, &self.secret));
        self.vrf.prove(draw, &bls.g1_mul(&h, &key).to_bytes());
        assert_eq!(self.vrf.round_at(draw), Some(self.round_at));
    }
    fn finish(&self, draw: &BytesN<32>) {
        self.vrf.finish(draw, &Some(BytesN::from_array(&self.env, &self.drand)));
    }
    /// Sales end, and the number is there. Returns which ticket it names.
    fn drawn(&self, id: &BytesN<32>) -> usize {
        let draw = self.draw(id, self.now);
        self.prove(&draw);
        self.finish(&draw);
        self.at(self.round_at + 5);
        self.vrf.number(&draw, &0, &(self.raffles.raffle(id).tickets as u64 - 1)) as usize
    }
    fn balances(&self, who: &[Address]) -> Vec<i128> {
        who.iter().map(|a| self.money.balance(a)).collect()
    }
    fn held(&self) -> i128 {
        self.money.balance(&self.raffles.address)
    }
}

#[test]
fn the_winner_gets_the_pot_and_the_others_nothing() {
    let w = world();
    let (id, buyers) = w.sold(1, 4, w.now);
    assert_eq!(w.held(), 4 * PRICE);
    let winner = w.drawn(&id);
    assert_eq!(w.raffles.pay(&id), buyers[winner]);
    let expected: Vec<i128> = (0..4).map(|i| START - PRICE + if i == winner { 4 * PRICE } else { 0 }).collect();
    assert_eq!((w.balances(&buyers), w.held()), (expected, 0));
}

#[test]
fn a_winner_is_not_paid_twice() {
    let w = world();
    let (a, _) = w.sold(1, 3, w.now);
    let (_, others) = w.sold(2, 3, w.now); // their money lies in the same contract
    w.drawn(&a);
    w.raffles.pay(&a);
    assert_eq!(w.raffles.try_pay(&a), Err(Ok(Error::Over)));
    assert_eq!(w.raffles.try_draw(&a), Err(Ok(Error::Over)));
    w.at(w.round_at + 10 * PAY_WITHIN);
    for ticket in 0..3 {
        assert_eq!(w.raffles.try_refund(&a, &ticket), Err(Ok(Error::Over)));
    }
    assert_eq!((w.balances(&others), w.held()), (vec![START - PRICE; 3], 3 * PRICE));
}

#[test]
fn nobody_can_buy_after_the_draw() {
    let w = world();
    let (id, buyers) = w.sold(1, 2, w.now);
    w.at(w.now - 1);
    assert_eq!(w.raffles.try_draw(&id), Err(Ok(Error::StillSelling)));
    assert_eq!(w.raffles.buy(&id, &buyers[0]), 2);
    // From closes_at on nobody buys, drawn or not.
    w.at(w.now);
    assert_eq!(w.raffles.try_buy(&id, &buyers[0]), Err(Ok(Error::SalesOver)));
    let draw = w.draw(&id, w.now);
    assert_eq!(w.raffles.try_buy(&id, &buyers[0]), Err(Ok(Error::SalesOver)));
    assert_eq!(w.raffles.try_draw(&id), Err(Ok(Error::AlreadyDrawn)));
    w.prove(&draw);
    w.finish(&draw);
    assert_eq!(w.raffles.try_buy(&id, &buyers[0]), Err(Ok(Error::SalesOver)));
    assert_eq!((w.raffles.raffle(&id).tickets, w.held()), (3, 3 * PRICE));
}

#[test]
fn a_refund_before_the_first_deadline_is_refused() {
    let w = world();
    let (id, _) = w.sold(1, 2, w.now);
    for time in [w.now - 1, w.now, w.now + PROOF_WITHIN] {
        w.at(time);
        assert_eq!(w.raffles.try_refund(&id, &0), Err(Ok(Error::RefundNotOpen)));
    }
    w.draw(&id, w.now + PROOF_WITHIN);
    assert_eq!(w.raffles.try_refund(&id, &0), Err(Ok(Error::RefundNotOpen)));
    w.at(w.now + PROOF_WITHIN + 1);
    w.raffles.refund(&id, &0);
}

/// From the proof on a number can be known, so no loser may call the raffle off.
#[test]
fn with_a_proof_a_refund_is_refused_until_the_late_deadline() {
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now);
    let draw = w.draw(&id, w.now);
    w.prove(&draw);
    let refused = |time: u64| {
        w.at(time);
        assert_eq!(w.raffles.try_refund(&id, &0), Err(Ok(Error::RefundNotOpen)));
    };
    refused(w.round_at);
    refused(w.now + PROOF_WITHIN + 1);
    refused(w.round_at + PAY_WITHIN);
    // Up to that second anybody can still finish it and pay the winner.
    assert!(w.raffles.try_pay(&id).is_err());
    w.finish(&draw);
    refused(w.round_at + PAY_WITHIN);
    w.raffles.pay(&id);
    assert_eq!((w.balances(&buyers).iter().sum::<i128>(), w.held()), (3 * START, 0));
}

/// The proof comes too late: one ticket is paid back already. The number is real and finished, and it wins nothing.
#[test]
fn after_the_first_refund_no_winner_can_be_paid() {
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now - PROOF_WITHIN - 1);
    let draw = w.draw(&id, w.now - PROOF_WITHIN);
    w.at(w.now);
    w.raffles.refund(&id, &1);
    w.prove(&draw);
    w.finish(&draw);
    w.vrf.number(&draw, &0, &2);
    assert_eq!(w.raffles.try_pay(&id), Err(Ok(Error::Over)));
    // The proof does not close the refund again either.
    w.raffles.refund(&id, &0);
    w.raffles.refund(&id, &2);
    assert_eq!((w.balances(&buyers), w.held()), (vec![START; 3], 0));
}

/// The first deadline is over, but nobody has asked for a refund yet: then a proof still counts, and the winner is paid.
#[test]
fn a_late_proof_before_any_refund_closes_the_refunds_again() {
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now - 3 * PROOF_WITHIN);
    let draw = w.draw(&id, w.now - PROOF_WITHIN);
    w.prove(&draw); // two hours after the first deadline
    for time in [w.now, w.round_at, w.round_at + PAY_WITHIN] {
        w.at(time);
        assert_eq!(w.raffles.try_refund(&id, &0), Err(Ok(Error::RefundNotOpen)));
    }
    w.finish(&draw);
    let winner = w.raffles.pay(&id);
    assert_eq!(w.money.balance(&winner), START + 2 * PRICE);
    assert_eq!((w.balances(&buyers).iter().sum::<i128>(), w.held()), (3 * START, 0));
}

#[test]
fn an_owner_of_several_tickets_is_paid_for_each() {
    // refunded, with somebody else in between
    let w = world();
    let id = w.id(1);
    w.at(w.now - 60);
    w.raffles.open(&id, &PRICE, &5, &w.now);
    let buyers = [Address::generate(&w.env), Address::generate(&w.env)];
    for (ticket, buyer) in buyers.iter().enumerate() {
        w.asset.mint(buyer, &START);
        assert_eq!(w.raffles.buy(&id, buyer), ticket as u32);
    }
    for ticket in 2..5 {
        assert_eq!(w.raffles.buy(&id, &buyers[0]), ticket);
    }
    w.at(w.now + PROOF_WITHIN + 1);
    for ticket in [4, 0, 3, 2] {
        w.raffles.refund(&id, &ticket);
        assert_eq!(w.raffles.try_refund(&id, &ticket), Err(Ok(Error::UnknownTicket)));
    }
    assert_eq!((w.balances(&buyers), w.held()), (vec![START, START - PRICE], PRICE));

    // and paid: every ticket is theirs, so they get everything back
    let w = world();
    let (id, buyers) = w.sold(1, 1, w.now);
    w.at(w.now - 1);
    w.raffles.buy(&id, &buyers[0]);
    w.drawn(&id);
    assert_eq!(w.raffles.pay(&id), buyers[0]);
    assert_eq!((w.balances(&buyers), w.held()), (vec![START], 0));
}

/// Half a year later every entry has outlived its time. Stellar archives such entries and brings them back when they are used.
#[test]
fn what_is_left_behind_for_half_a_year_is_still_there() {
    let later = |w: &World| {
        w.at(w.now + 180 * 86_400);
        w.env.ledger().set_sequence_number(w.env.ledger().sequence() + 180 * DAY_LEDGERS);
    };
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now);
    later(&w);
    assert_eq!(w.raffles.try_open(&id, &1, &5, &(w.now + 181 * 86_400)), Err(Ok(Error::AlreadyOpen)));
    for ticket in 0..3 {
        w.raffles.refund(&id, &ticket);
        assert_eq!(w.raffles.try_refund(&id, &ticket), Err(Ok(Error::UnknownTicket)));
    }
    assert_eq!((w.balances(&buyers), w.held()), (vec![START; 3], 0));

    // a number that nobody paid out in all that time still pays, as long as nobody was refunded
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now);
    let winner = w.drawn(&id);
    later(&w);
    assert_eq!(w.raffles.pay(&id), buyers[winner]);
    assert_eq!(w.held(), 0);
    assert_eq!(w.raffles.try_open(&id, &1, &5, &(w.now + 181 * 86_400)), Err(Ok(Error::AlreadyOpen)));
}

#[test]
fn the_entries_live_until_everything_can_be_over() {
    let w = world();
    let id = w.id(1);
    let lives = || w.env.as_contract(&w.raffles.address, || {
        let s = w.env.storage().persistent();
        s.get_ttl(&Key::Raffle(id.clone())).min(s.get_ttl(&Key::Owners(id.clone()))).min(w.env.storage().instance().get_ttl())
    });
    let closes_at = w.now;
    w.at(closes_at - LONGEST);
    w.raffles.open(&id, &PRICE, &3, &closes_at);
    assert!(lives() >= 36 * DAY_LEDGERS, "{}", lives()); // 30 days of sales, one to pay, five more
    let buyer = Address::generate(&w.env);
    w.asset.mint(&buyer, &START);
    // a day before the end by the clock, but twice as many ledgers have come: `buy` pays for what is missing
    w.at(closes_at - 86_400);
    w.env.ledger().set_sequence_number(w.env.ledger().sequence() + 34 * DAY_LEDGERS);
    assert_eq!(lives(), 2 * DAY_LEDGERS);
    w.raffles.buy(&id, &buyer);
    assert!(lives() >= 7 * DAY_LEDGERS, "{}", lives());
}

#[test]
fn the_pot_equals_the_payouts_in_every_ending() {
    let endings: [(&str, fn(&World, &BytesN<32>)); 5] = [
        ("a winner", |w, id| {
            w.drawn(id);
            w.raffles.pay(id);
        }),
        ("nobody draws", |w, id| {
            w.at(w.now + PROOF_WITHIN + 1);
            (0..5).for_each(|t| w.raffles.refund(id, &t));
        }),
        ("no proof", |w, id| {
            w.draw(id, w.now);
            w.at(w.now + PROOF_WITHIN + 1);
            (0..5).for_each(|t| w.raffles.refund(id, &t));
        }),
        ("no drand", |w, id| {
            w.prove(&w.draw(id, w.now));
            w.at(w.round_at + PAY_WITHIN + 1);
            assert!(w.raffles.try_pay(id).is_err());
            (0..5).for_each(|t| w.raffles.refund(id, &t));
        }),
        ("a number, and nobody pays for a day", |w, id| {
            w.drawn(id);
            w.at(w.round_at + PAY_WITHIN + 1);
            (0..5).for_each(|t| w.raffles.refund(id, &t));
        }),
    ];
    for (name, end) in endings {
        let w = world();
        let (id, buyers) = w.sold(1, 5, w.now);
        end(&w, &id);
        let after = w.balances(&buyers);
        assert_eq!((after.iter().sum::<i128>(), w.held()), (5 * START, 0), "{name}");
        if name != "a winner" {
            assert_eq!(after, vec![START; 5], "{name}");
        }
        let over = if name == "a winner" { Error::Over } else { Error::UnknownTicket };
        for ticket in 0..5 {
            assert_eq!(w.raffles.try_refund(&id, &ticket), Err(Ok(over)), "{name}");
        }
    }
}

/// While the others' money is still there to be taken: their tickets in this raffle, and another raffle's.
#[test]
fn a_ticket_is_paid_back_once() {
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now);
    w.sold(2, 3, w.now);
    w.at(w.now + PROOF_WITHIN + 1);
    w.raffles.refund(&id, &0);
    for _ in 0..3 {
        assert_eq!(w.raffles.try_refund(&id, &0), Err(Ok(Error::UnknownTicket)));
    }
    assert_eq!(w.raffles.owner(&id, &0), None);
    assert_eq!((w.balances(&buyers), w.held()), (vec![START, START - PRICE, START - PRICE], 5 * PRICE));
}

/// Anybody sends anybody's refund, one ticket at a time. Who stays away can't hold up the rest.
#[test]
fn a_holder_who_never_comes_blocks_nobody() {
    let w = world();
    let (id, buyers) = w.sold(1, 4, w.now);
    w.at(w.now + PROOF_WITHIN + 1);
    for ticket in [3, 0, 2] {
        w.raffles.refund(&id, &ticket);
    }
    assert_eq!((w.balances(&buyers), w.held()), (vec![START, START - PRICE, START, START], PRICE));
    w.at(w.now + 365 * 86_400);
    w.raffles.refund(&id, &1);
    assert_eq!(w.held(), 0);
}

/// A winner who can't be paid holds nobody's money either: after a day the tickets are paid back.
#[test]
fn a_winner_who_cannot_receive_blocks_nobody() {
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now);
    let winner = w.drawn(&id);
    w.asset.set_authorized(&buyers[winner], &false);
    assert!(w.raffles.try_pay(&id).is_err());
    assert_eq!((w.raffles.raffle(&id).status, w.held()), (Status::Open, 3 * PRICE));

    w.at(w.round_at + PAY_WITHIN + 1);
    for ticket in 0..3 {
        assert_eq!(w.raffles.try_refund(&id, &(ticket as u32)).is_ok(), ticket != winner);
    }
    assert_eq!(w.held(), PRICE);
    // Their own ticket waits for them.
    w.asset.set_authorized(&buyers[winner], &true);
    w.raffles.refund(&id, &(winner as u32));
    assert_eq!((w.balances(&buyers), w.held()), (vec![START; 3], 0));
}

/// A real account on Stellar, G..., as the ledger keeps it.
fn account(w: &World, n: u8) -> (Address, xdr::AccountId) {
    let address = std::format!("{}", stellar_strkey::ed25519::PublicKey([n; 32]));
    (Address::from_str(&w.env, &address), xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256([n; 32]))))
}
fn put(w: &World, key: xdr::LedgerKey, data: xdr::LedgerEntryData) {
    let entry = xdr::LedgerEntry { last_modified_ledger_seq: 0, data, ext: xdr::LedgerEntryExt::V0 };
    w.env.host().add_ledger_entry(&Rc::new(key), &Rc::new(entry), None).unwrap();
}
fn fund(w: &World, account_id: &xdr::AccountId, balance: i64) {
    let data = xdr::AccountEntry {
        account_id: account_id.clone(),
        balance,
        seq_num: xdr::SequenceNumber(1),
        num_sub_entries: 0,
        inflation_dest: None,
        flags: 0,
        home_domain: Default::default(),
        thresholds: xdr::Thresholds([1, 0, 0, 0]),
        signers: Default::default(),
        ext: xdr::AccountEntryExt::V0,
    };
    put(w, xdr::LedgerKey::Account(xdr::LedgerKeyAccount { account_id: account_id.clone() }), xdr::LedgerEntryData::Account(data));
}
/// What the contract knows of a buyer whose trustline or account has gone since: a name on a ticket.
fn give(w: &World, id: &BytesN<32>, ticket: u32, to: &Address) {
    w.env.as_contract(&w.raffles.address, || {
        let mut all = owners(&w.env, id);
        all.set(ticket, to.clone());
        w.env.storage().persistent().set(&Key::Owners(id.clone()), &all);
    });
}

#[test]
fn a_winner_without_a_trustline_waits_until_they_add_one() {
    let w = world();
    let (id, _) = w.sold(1, 1, w.now);
    let (winner, account_id) = account(&w, 1);
    fund(&w, &account_id, 100_0000000);
    give(&w, &id, 0, &winner);
    w.drawn(&id);
    assert!(w.raffles.try_pay(&id).is_err());
    assert_eq!((w.raffles.raffle(&id).status, w.held()), (Status::Open, PRICE));

    let xdr::Asset::CreditAlphanum4(asset) = w.credit.clone() else { panic!() };
    let asset = xdr::TrustLineAsset::CreditAlphanum4(asset);
    let line = xdr::TrustLineEntry { account_id: account_id.clone(), asset: asset.clone(), balance: 0, limit: i64::MAX, flags: 1, ext: xdr::TrustLineEntryExt::V0 };
    put(&w, xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine { account_id, asset }), xdr::LedgerEntryData::Trustline(line));
    assert_eq!(w.raffles.pay(&id), winner);
    assert_eq!((w.money.balance(&winner), w.held()), (PRICE, 0));
}

/// With XLM. Two base reserves, 1 XLM, bring an account back that was merged; less can't, and that holds up nobody else.
#[test]
fn a_merged_account_is_paid_in_xlm_if_it_is_enough_for_an_account() {
    let mut w = world();
    w.env.ledger().set_base_reserve(5_000_000);
    let xlm = w.env.deployer().with_stellar_asset(Bytes::from_slice(&w.env, &xdr::Asset::Native.to_xdr(xdr::Limits::none()).unwrap())).deploy();
    w.raffles = RafflesClient::new(&w.env, &w.env.register(Raffles, (w.vrf.address.clone(), xlm.clone())));
    w.money = TokenClient::new(&w.env, &xlm);
    let (buyer, account_id) = account(&w, 1);
    fund(&w, &account_id, 100_0000000);
    let (merged, _) = account(&w, 2);

    w.at(w.now - 60);
    for (n, price) in [(1, 5_000_000i128), (2, 4_999_999)] {
        w.raffles.open(&w.id(n), &price, &2, &w.now);
        for ticket in 0..2 {
            w.raffles.buy(&w.id(n), &buyer);
            give(&w, &w.id(n), ticket, &merged);
        }
    }
    let had = w.money.balance(&buyer);
    // 2 x 0.4999999 XLM: too little for a new account
    w.drawn(&w.id(2));
    assert!(w.raffles.try_pay(&w.id(2)).is_err());
    give(&w, &w.id(2), 1, &buyer);
    w.at(w.round_at + PAY_WITHIN + 1);
    assert!(w.raffles.try_refund(&w.id(2), &0).is_err());
    w.raffles.refund(&w.id(2), &1);
    assert_eq!(w.money.balance(&buyer), had + 4_999_999);
    // 2 x 0.5 XLM: exactly enough
    w.drawn(&w.id(1));
    assert_eq!(w.raffles.pay(&w.id(1)), merged);
    assert_eq!((w.money.balance(&merged), w.held()), (10_000_000, 4_999_999));
}

#[test]
fn one_ticket_wins_its_own_price_back() {
    let w = world();
    let (id, buyers) = w.sold(1, 1, w.now);
    assert_eq!(w.drawn(&id), 0);
    assert_eq!(w.raffles.pay(&id), buyers[0]);
    assert_eq!((w.balances(&buyers), w.held()), (vec![START], 0));
}

#[test]
fn no_tickets_no_draw_and_nothing_held() {
    let w = world();
    let (id, _) = w.sold(1, 0, w.now);
    w.at(w.now + PROOF_WITHIN + 1);
    assert_eq!(w.raffles.try_draw(&id), Err(Ok(Error::NoTickets)));
    assert_eq!(w.raffles.try_pay(&id), Err(Ok(Error::NotDrawn)));
    assert_eq!(w.raffles.try_refund(&id, &0), Err(Ok(Error::UnknownTicket)));
    assert_eq!((w.raffles.raffle(&id).status, w.held()), (Status::Open, 0));
}

#[test]
fn a_raffle_is_opened_once_with_sane_terms() {
    let w = world();
    w.at(w.now);
    let soon = w.now + 60;
    for (price, most, closes_at) in [(0, 5, soon), (-1, 5, soon), (PRICE, 0, soon), (PRICE, MOST + 1, soon), (PRICE, 5, w.now), (PRICE, 5, w.now + LONGEST + 1)] {
        assert_eq!(w.raffles.try_open(&w.id(1), &price, &most, &closes_at), Err(Ok(Error::BadTerms)));
    }
    w.raffles.open(&w.id(1), &PRICE, &MOST, &(w.now + LONGEST));
    let terms = w.raffles.raffle(&w.id(1));
    assert_eq!((terms.price, terms.most, terms.closes_at, terms.tickets), (PRICE, MOST, w.now + LONGEST, 0));
    assert_eq!(w.raffles.try_open(&w.id(1), &1, &5, &soon), Err(Ok(Error::AlreadyOpen)));
    let nobody = Address::generate(&w.env);
    assert_eq!(w.raffles.try_buy(&w.id(2), &nobody), Err(Ok(Error::UnknownRaffle)));
}

#[test]
fn a_sold_out_raffle_sells_no_more_and_the_last_ticket_counts() {
    let w = world();
    let (id, buyers) = w.sold(1, 3, w.now);
    assert_eq!(w.raffles.owner(&id, &3), None); // there, and not sold
    assert_eq!(w.raffles.buy(&id, &buyers[2]), 3);
    assert_eq!(w.raffles.try_buy(&id, &buyers[0]), Err(Ok(Error::SoldOut)));
    assert_eq!((w.raffles.owner(&id, &3), w.raffles.owner(&id, &4)), (Some(buyers[2].clone()), None));
    assert_eq!((w.raffles.raffle(&id).tickets, w.held()), (4, 4 * PRICE));
    w.at(w.now + PROOF_WITHIN + 1);
    assert_eq!(w.raffles.try_refund(&id, &4), Err(Ok(Error::UnknownTicket)));
    w.raffles.refund(&id, &3);
}

#[test]
fn a_ticket_that_was_not_sold_is_not_paid_back() {
    let w = world();
    let (id, _) = w.sold(1, 2, w.now);
    w.sold(2, 2, w.now); // somebody else's money is there
    w.at(w.now + PROOF_WITHIN + 1);
    assert_eq!(w.raffles.try_refund(&id, &2), Err(Ok(Error::UnknownTicket)));
    assert_eq!(w.held(), 4 * PRICE);
}

/// Stellar lets a transaction write as many bytes as its simulation did. Somebody else's ticket may land in between, so no purchase and
/// no refund may make an entry longer for the next one.
#[test]
fn no_purchase_and_no_refund_makes_an_entry_longer() {
    let w = world();
    let id = w.id(1);
    let size = || w.env.as_contract(&w.raffles.address, || {
        let raffle: Raffle = w.env.storage().persistent().get(&Key::Raffle(id.clone())).unwrap();
        (raffle.to_xdr(&w.env).len(), owners(&w.env, &id).to_xdr(&w.env).len())
    });
    w.at(w.now - 60);
    w.raffles.open(&id, &PRICE, &MOST, &w.now);
    let first = size();
    assert!(first.1 < 5_000, "{} bytes", first.1);
    // an account's name is the longest there is, and an unsold ticket has one
    let account = Address::from_str(&w.env, "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS").to_xdr(&w.env).len();
    assert!(account >= Address::generate(&w.env).to_xdr(&w.env).len());
    assert_eq!(first.1, 8 + 4 + MOST * account);

    let buyer = Address::generate(&w.env);
    w.asset.mint(&buyer, &(1000 * PRICE));
    let mut last = first;
    let mut shorter = |now: (u32, u32)| {
        assert!(now.0 <= last.0 && now.1 <= last.1, "{now:?} after {last:?}");
        last = now;
    };
    for _ in 0..MOST {
        w.raffles.buy(&id, &buyer);
        shorter(size());
    }
    w.at(w.now + PROOF_WITHIN + 1);
    w.raffles.refund(&id, &0);
    last = size(); // the first one writes `Refunding`, and so does the simulation of every other
    let shorter = |now: (u32, u32)| assert!(now.0 <= last.0 && now.1 <= last.1, "{now:?} after {last:?}");
    for ticket in 1..MOST {
        w.raffles.refund(&id, &ticket);
        shorter(size());
    }
    assert_eq!((w.money.balance(&buyer), w.held()), (1000 * PRICE, 0));
}

/// Two pots lie in one contract. Neither pays with the other's money.
#[test]
fn raffles_do_not_touch_each_other() {
    let w = world();
    let (a, _) = w.sold(1, 3, w.now);
    let (b, buyers) = w.sold(2, 2, w.now);
    w.drawn(&a);
    w.raffles.pay(&a);
    assert_eq!(w.held(), 2 * PRICE);
    assert_eq!(w.raffles.try_pay(&b), Err(Ok(Error::NotDrawn)));
    w.at(w.now + PROOF_WITHIN + 1);
    w.raffles.refund(&b, &0);
    w.raffles.refund(&b, &1);
    assert_eq!((w.balances(&buyers), w.held()), (vec![START; 2], 0));
}

#[test]
fn only_the_buyer_spends_the_buyers_money() {
    let w = world();
    let (id, buyers) = w.sold(1, 1, w.now);
    w.env.set_auths(&[]);
    assert!(w.raffles.try_buy(&id, &buyers[0]).is_err());
}

/// Nobody has to sign anything but `buy`.
#[test]
fn everything_else_needs_no_signature() {
    let w = world();
    let (paid, _) = w.sold(1, 2, w.now);
    let (refunded, _) = w.sold(2, 2, w.now);
    w.env.set_auths(&[]);
    w.raffles.open(&w.id(3), &PRICE, &2, &(w.now + 60));
    w.drawn(&paid);
    w.raffles.pay(&paid);
    w.at(w.now + PROOF_WITHIN + 1);
    w.raffles.refund(&refunded, &0);
    w.raffles.refund(&refunded, &1);
    assert_eq!(w.held(), 0);
}

#[test]
fn it_shows_what_decides_and_what_is_paid_with() {
    let w = world();
    assert_eq!(w.raffles.vrf_and_token(), (w.vrf.address.clone(), w.money.address.clone()));
}

/// The seed is the raffle's id, and the VRF takes it from the raffle contract alone, once.
#[test]
fn a_stranger_cannot_use_up_the_raffles_draw() {
    let w = world();
    let (id, _) = w.sold(1, 2, w.now);
    w.env.set_auths(&[]);
    assert!(w.vrf.try_draw(&w.raffles.address, &id).is_err());
    let draw = w.draw(&id, w.now); // the raffle contract needs no signature
    assert_eq!(draw, w.vrf.draw_id(&w.raffles.address, &id));
    w.env.mock_all_auths();
    assert_eq!(w.vrf.try_draw(&w.raffles.address, &id), Err(Ok(VrfError::AlreadyDrawn)));
}
