extern crate std;
use super::*;
use serde_json::Value;
use soroban_sdk::testutils::{Address as _, Ledger};

const R: u64 = 1000;
const AT: u64 = GENESIS + (R - 1) * 3;

fn bytes<const N: usize>(e: &Env, v: &Value) -> BytesN<N> {
    let s = v.as_str().unwrap();
    assert_eq!(s.len(), N * 2);
    BytesN::from_array(
        e,
        &core::array::from_fn(|i| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap()),
    )
}

struct Case {
    e: Env,
    c: OpenTenderClient<'static>,
    tok: token::Client<'static>,
    buyer: Address,
    id: u64,
    fx: Value,
}

impl Case {
    fn new(budget: i128) -> Self {
        let mut e = Env::default();
        e.set_config(soroban_sdk::testutils::EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        e.mock_all_auths();
        e.ledger().set_timestamp(AT - 120);
        e.register_at(&Address::from_str(&e, BEACON), lathra_beacon::Beacon, ());
        let c = OpenTenderClient::new(&e, &e.register(OpenTender, ()));
        let token = e
            .register_stellar_asset_contract_v2(Address::generate(&e))
            .address();
        let mint = token::StellarAssetClient::new(&e, &token);
        let tok = token::Client::new(&e, &token);
        let fx: Value =
            serde_json::from_str(include_str!("../../../fixtures/drand/tender.json")).unwrap();
        let buyer = Address::from_str(&e, fx["buyer"].as_str().unwrap());
        mint.mint(&buyer, &100);
        for b in fx["bids"].as_array().unwrap() {
            mint.mint(&Address::from_str(&e, b["bidder"].as_str().unwrap()), &100);
        }
        let id = c.create(
            &buyer,
            &1,
            &BytesN::from_array(&e, &[1; 32]),
            &token,
            &budget,
            &2,
            &R,
            &120,
        );
        assert_eq!(
            id,
            u64::from_str_radix(fx["id"].as_str().unwrap(), 16).unwrap()
        );
        Self {
            e,
            c,
            tok,
            buyer,
            id,
            fx,
        }
    }
    fn who(&self, i: usize) -> Address {
        Address::from_str(&self.e, self.fx["bids"][i]["bidder"].as_str().unwrap())
    }
    fn bid(&self, i: usize) {
        let b = &self.fx["bids"][i];
        self.c.bid(
            &self.id,
            &self.who(i),
            &bytes(&self.e, &b["u"]),
            &bytes(&self.e, &b["v"]),
            &bytes(&self.e, &b["w"]),
            &2,
        );
    }
    fn publish(&self) {
        let fx: Value =
            serde_json::from_str(include_str!("../../../fixtures/drand/quicknet.json")).unwrap();
        let r = &fx["rounds"][1];
        assert_eq!(r["round"], R);
        lathra_beacon::BeaconClient::new(&self.e, &Address::from_str(&self.e, BEACON))
            .submit(&R, &bytes(&self.e, &r["signature_uncompressed"]));
    }
    fn open(&self, i: usize) -> Result<i128, Error> {
        let b = &self.fx["bids"][i];
        self.c
            .try_open(
                &self.id,
                &self.who(i),
                &bytes(&self.e, &b["sigma"]),
                &bytes(&self.e, &b["message"]),
            )
            .map(|r| r.unwrap())
            .map_err(|r| r.unwrap())
    }
    fn finish(&self) -> Option<Address> {
        self.e.ledger().set_timestamp(AT + 120);
        self.c.settle(&self.id)
    }
    fn balance(&self, i: usize) -> i128 {
        self.tok.balance(&self.who(i))
    }
}

#[test]
fn real_signature_and_tlock_js_openings_pay_lowest() {
    let s = Case::new(10);
    s.bid(0);
    s.bid(3);
    assert_eq!(s.tok.balance(&s.c.address), 14);
    s.e.ledger().set_timestamp(AT);
    assert_eq!(s.open(0), Err(Error::NotPublished));
    s.publish();
    assert_eq!(s.open(0), Ok(7));
    assert_eq!(s.open(3), Ok(5));
    assert_eq!(s.finish(), Some(s.who(3)));
    assert_eq!(
        (s.tok.balance(&s.buyer), s.balance(0), s.balance(3)),
        (95, 100, 105)
    );
    assert_eq!(s.tok.balance(&s.c.address), 0);
}

#[test]
fn too_early_even_with_signature_and_late_bid() {
    let s = Case::new(10);
    s.bid(0);
    s.publish();
    s.e.ledger().set_timestamp(AT - LEAD);
    assert_eq!(s.open(0), Err(Error::TooSoon));
    let z = BytesN::from_array(&s.e, &[0; 32]);
    assert_eq!(
        s.c.try_bid(
            &s.id,
            &s.who(1),
            &BytesN::from_array(&s.e, &[0; 96]),
            &z,
            &z,
            &2
        ),
        Err(Ok(Error::Closed))
    );
    assert_eq!(s.c.try_settle(&s.id), Err(Ok(Error::TooSoon)));
}

#[test]
fn wrong_opening_and_replays() {
    let mut s = Case::new(10);
    s.bid(0);
    let b = &s.fx["bids"][0];
    assert_eq!(
        s.c.try_bid(
            &s.id,
            &s.who(0),
            &bytes(&s.e, &b["u"]),
            &bytes(&s.e, &b["v"]),
            &bytes(&s.e, &b["w"]),
            &2
        ),
        Err(Ok(Error::DuplicateBid))
    );
    s.e.ledger().set_timestamp(AT);
    s.publish();
    let msg = s.fx["bids"][0]["message"].clone();
    s.fx["bids"][0]["message"] = s.fx["bids"][1]["message"].clone();
    assert_eq!(s.open(0), Err(Error::WrongOpening));
    s.fx["bids"][0]["message"] = msg;
    assert_eq!(s.open(0), Ok(7));
    assert_eq!(s.open(0), Err(Error::AlreadyOpened));
    s.finish();
    assert_eq!(s.c.try_settle(&s.id), Err(Ok(Error::AlreadySettled)));
}

#[test]
fn tie_by_bid_order_over_budget_and_malformed() {
    let mut s = Case::new(10);
    s.fx["bids"][3]["u"] = s.fx["bids"][0]["u"].clone();
    for i in [1, 0, 2, 3] {
        s.bid(i);
    }
    s.e.ledger().set_timestamp(AT);
    s.publish();
    for i in 0..3 {
        s.open(i).unwrap();
    }
    assert_eq!(s.open(3), Err(Error::WrongOpening));
    assert_eq!(s.finish(), Some(s.who(1)));
    assert_eq!(
        (s.balance(0), s.balance(1), s.balance(2), s.balance(3)),
        (100, 107, 100, 98)
    );
    assert_eq!(s.tok.balance(&s.buyer), 95);
}

#[test]
fn no_valid_price_refunds_even_unopened() {
    let s = Case::new(6);
    s.bid(0);
    s.bid(1);
    s.e.ledger().set_timestamp(AT);
    s.publish();
    s.open(0).unwrap();
    assert_eq!(s.finish(), None);
    assert_eq!(
        (s.tok.balance(&s.buyer), s.balance(0), s.balance(1)),
        (100, 100, 100)
    );
}

#[test]
fn nobody_bids() {
    let s = Case::new(10);
    assert_eq!(s.finish(), None);
    assert_eq!(s.tok.balance(&s.buyer), 100);
}

#[test]
fn missing_round_refunds_after_a_week() {
    let s = Case::new(10);
    s.bid(0);
    s.e.ledger().set_timestamp(AT + 120);
    assert_eq!(s.c.try_settle(&s.id), Err(Ok(Error::NotPublished)));
    s.e.ledger().set_timestamp(AT + 120 + 7 * DAY);
    assert_eq!(s.c.settle(&s.id), None);
    assert_eq!((s.tok.balance(&s.buyer), s.balance(0)), (100, 100));
}

#[test]
fn conservation_for_every_subset_of_openings_and_budget_boundary() {
    for budget in [4, 5, 7, 12] {
        for mask in 0..16 {
            let s = Case::new(budget);
            for i in 0..4 {
                s.bid(i);
            }
            s.e.ledger().set_timestamp(AT);
            s.publish();
            for i in 0..4 {
                if mask & (1 << i) != 0 {
                    s.open(i).unwrap();
                }
            }
            s.finish();
            assert_eq!(s.tok.balance(&s.c.address), 0);
            assert_eq!(
                s.tok.balance(&s.buyer) + (0..4).map(|i| s.balance(i)).sum::<i128>(),
                500
            );
        }
    }
}

#[test]
fn terms_deposit_and_capacity_are_enforced_before_transfers() {
    let s = Case::new(10);
    let zero = BytesN::from_array(&s.e, &[0; 32]);
    for round in [R - 30, R + 864_001] {
        assert_eq!(
            s.c.try_create(&s.buyer, &2, &zero, &s.tok.address, &10, &2, &round, &120),
            Err(Ok(Error::BadRound))
        );
    }
    let u = BytesN::from_array(&s.e, &[0; 96]);
    assert_eq!(
        s.c.try_bid(&s.id, &s.who(0), &u, &zero, &zero, &1),
        Err(Ok(Error::BadDeposit))
    );
    let mint = token::StellarAssetClient::new(&s.e, &s.tok.address);
    for _ in 0..16 {
        let who = Address::generate(&s.e);
        mint.mint(&who, &2);
        s.c.bid(&s.id, &who, &u, &zero, &zero, &2);
    }
    assert_eq!(
        s.c.try_bid(&s.id, &s.who(0), &u, &zero, &zero, &2),
        Err(Ok(Error::Full))
    );
    assert_eq!(s.balance(0), 100);
    assert_eq!(s.tok.balance(&s.c.address), 42);
    s.publish();
    assert_eq!(s.finish(), None);
    assert_eq!(s.tok.balance(&s.c.address), 0);
}

#[test]
fn another_bidder_cannot_win_with_copied_bytes() {
    let s = Case::new(10);
    let b = &s.fx["bids"][0];
    s.c.bid(
        &s.id,
        &s.who(1),
        &bytes(&s.e, &b["u"]),
        &bytes(&s.e, &b["v"]),
        &bytes(&s.e, &b["w"]),
        &2,
    );
    s.bid(0);
    s.e.ledger().set_timestamp(AT);
    s.publish();
    assert_eq!(
        s.c.try_open(
            &s.id,
            &s.who(1),
            &bytes(&s.e, &b["sigma"]),
            &bytes(&s.e, &b["message"])
        ),
        Err(Ok(Error::WrongOpening))
    );
    s.open(0).unwrap();
    assert_eq!(s.finish(), Some(s.who(0)));
}
