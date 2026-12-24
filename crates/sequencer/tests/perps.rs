//! The private perps engine: clearing, beacon-ordered rationing, encrypted
//! accounts (tfhe-rs), funding, liquidation with auto-deleveraging, and
//! zero-sum payouts. Run in release: FHE is slow in debug builds. With
//! `--no-default-features --features practice` the same tests run on the
//! practice venue's plain accounts, in milliseconds.
use lathra_sequencer::{
    accounts::Engine,
    digest::Mark,
    perps::{allocate, clear, payouts_from_equities, price_to_micro, Kind, Market, Order, Private, Resting, Side},
};

const A: &str = "GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS";
const B: &str = "GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z";
/// 100 USDC in SAC stroops (7 decimals) = 100_000_000 micro-USD.
const STAKE: i128 = 1_000_000_000;

fn mkt(side: Side, size: u32) -> Order {
    Order { side, kind: Kind::Market, size, limit: None, leverage: 10 }
}
fn lim(side: Side, size: u32, limit: i64) -> Order {
    Order { side, kind: Kind::Limit, size, limit: Some(limit), leverage: 10 }
}
fn mark(micro: i64) -> Mark {
    // Reflector stores 14 decimals
    Mark { price: micro as i128 * 100_000_000, timestamp: 1_797_510_000 }
}

#[test]
fn reflector_prices_convert_to_micro_usd() {
    assert_eq!(price_to_micro(11_911_057_307_404, 14), 119_110);
    assert_eq!(price_to_micro(119_110, 6), 119_110);
    assert_eq!(price_to_micro(1_191, 4), 119_100);
}

#[test]
fn orders_are_validated() {
    assert!(mkt(Side::Long, 0).validate().is_err());
    assert!(mkt(Side::Long, 50_001).validate().is_err());
    assert!(Order { leverage: 11, ..mkt(Side::Long, 1) }.validate().is_err());
    assert!(Order { leverage: 0, ..mkt(Side::Long, 1) }.validate().is_err());
    assert!(Order { limit: Some(5), ..mkt(Side::Long, 1) }.validate().is_err());
    assert!(Order { limit: None, ..lim(Side::Long, 1, 5) }.validate().is_err());
    assert!(lim(Side::Short, 10, 120_000).validate().is_ok());
    assert!(lim(Side::Short, 10, 1_000_000_001).validate().is_err(), "a price that could overflow an account");
}

#[test]
fn market_orders_clear_at_the_oracle_mark() {
    let (a, b) = (mkt(Side::Long, 300), mkt(Side::Short, 500));
    assert_eq!(clear(&[(&a, 300), (&b, 500)], 119_114), Some((119_114, 300)));
    assert_eq!(clear(&[(&a, 300)], 119_114), None, "one side only: nothing crosses");
}

#[test]
fn limits_clear_at_one_uniform_price_nearest_the_mark() {
    let (a, b) = (lim(Side::Long, 1000, 121_000), lim(Side::Short, 1000, 120_000));
    // 120_000 and 121_000 both match 1000; 120_000 is nearer the mark
    assert_eq!(clear(&[(&a, 1000), (&b, 1000)], 119_114), Some((120_000, 1000)));
    // a short above every bid does not cross
    let c = lim(Side::Short, 1000, 122_000);
    assert_eq!(clear(&[(&a, 1000), (&c, 1000)], 119_114), None);
    // the price that matches the most volume wins over the nearer one
    let d = lim(Side::Long, 400, 119_500);
    let e = lim(Side::Short, 900, 119_400);
    let f = lim(Side::Long, 600, 119_400);
    assert_eq!(clear(&[(&d, 400), (&e, 900), (&f, 600)], 119_114), Some((119_400, 900)));
}

fn resting(id: u64, trader: usize, order: Order) -> Resting {
    Resting { id, trader, remaining: order.size, order }
}

#[test]
fn the_oversubscribed_side_is_rationed_in_drand_order() {
    // three equal market longs want 300 between them; only 100 is matched
    let book: Vec<Resting> = (0..3).map(|i| resting(i + 1, i as usize, mkt(Side::Long, 100))).collect();
    let r1 = [1u8; 32];
    let first = allocate(&book, Side::Long, 119_114, 100, &r1);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].1, 100);
    assert_eq!(allocate(&book, Side::Long, 119_114, 100, &r1), first, "same round, same order");
    let winners: std::collections::HashSet<usize> = (0..64u8)
        .map(|k| allocate(&book, Side::Long, 119_114, 100, &[k; 32])[0].0)
        .collect();
    assert_eq!(winners.len(), 3, "across rounds every order gets to be first");
    // market orders go first; among limits a better price beats the beacon
    let mut book2: Vec<Resting> = (0..3).map(|i| resting(i + 1, i as usize, lim(Side::Long, 100, 119_150))).collect();
    book2.push(resting(9, 0, lim(Side::Long, 100, 119_200)));
    for k in 0..8u8 {
        assert_eq!(allocate(&book2, Side::Long, 119_114, 100, &[k; 32]), vec![(3, 100)]);
    }
    book2.push(resting(10, 1, mkt(Side::Long, 100)));
    assert_eq!(allocate(&book2, Side::Long, 119_114, 100, &r1), vec![(4, 100)]);
}

#[test]
fn payouts_are_zero_sum_and_clamp_a_negative_account() {
    // equities in micro-USD for three 100 USDC accounts; one is underwater by 20.472 USD
    let eq = [-20_472_000, 220_472_000, 100_000_000];
    let p = payouts_from_equities(&eq, STAKE);
    assert_eq!(p.iter().sum::<i128>(), STAKE * 3);
    assert_eq!(p[0], 0);
    assert_eq!(p[2], STAKE, "an account at its stake is not touched");
    assert_eq!(p[1], (220_472_000 - 20_472_000) * 10);
    let p = payouts_from_equities(&[103_000_000, 97_000_000], STAKE);
    assert_eq!(p, vec![1_030_000_000, 970_000_000]);
}

fn engine() -> Engine {
    let e = Engine::generate();
    e.activate();
    e
}

#[test]
fn accounts_follow_fills_and_pay_pnl() {
    let fhe = engine();
    let mut m = Market::new(&fhe, "m".into(), 1, vec![A.into(), B.into()], STAKE);
    m.submit(0, Order { leverage: 5, ..mkt(Side::Long, 300) }).unwrap();
    m.submit(1, Order { leverage: 5, ..mkt(Side::Short, 300) }).unwrap();
    let r = m.run_batch(&fhe, mark(119_114), 119_114, 34_900_000, [1; 32]);
    assert!(r.cleared);
    assert_eq!(r.clearing_price, Some(119_114));
    assert_eq!(r.funding_rate, 0);
    let a = m.view(&fhe, 0);
    assert_eq!((a.position, a.cost, a.cash), (300, 300 * 119_114, 100_000_000));
    assert_eq!(m.view(&fhe, 1).position, -300);
    assert!(m.resting.is_empty());

    // XLM to 0.125: the long gains 300 * 5_886 micro-USD, the short loses it
    let r = m.run_batch(&fhe, mark(125_000), 125_000, 34_900_004, [2; 32]);
    assert!(!r.cleared && r.liquidated.is_empty());
    let pay = m.payouts(&fhe, 125_000);
    assert_eq!(pay, vec![(100_000_000 + 1_765_800) * 10, (100_000_000 - 1_765_800) * 10]);
    assert_eq!(pay.iter().sum::<i128>(), STAKE * 2);
    assert_ne!(m.batches[0].state_root, m.batches[1].state_root);
}

#[test]
fn margin_rejects_an_over_leveraged_order_by_one_decrypted_bit() {
    let fhe = engine();
    let mut m = Market::new(&fhe, "m".into(), 1, vec![A.into(), B.into()], STAKE);
    // 10_000 XLM at 0.119 is ~1191 USD of notional: more than 2x on 100 USD
    let id = m.submit(0, Order { leverage: 2, ..mkt(Side::Long, 10_000) }).unwrap();
    m.submit(1, mkt(Side::Short, 10_000)).unwrap();
    let r = m.run_batch(&fhe, mark(119_114), 119_114, 1, [3; 32]);
    assert!(!r.cleared);
    assert!(matches!(&m.private[0][0], Private::Rejected { order, .. } if *order == id));
    assert_eq!(m.view(&fhe, 0).position, 0);
}

#[test]
fn a_crash_liquidates_the_long_and_deleverages_the_short() {
    let fhe = engine();
    let mut m = Market::new(&fhe, "m".into(), 1, vec![A.into(), B.into()], STAKE);
    m.submit(0, lim(Side::Long, 8_000, 121_000)).unwrap();
    m.submit(1, lim(Side::Short, 8_000, 120_000)).unwrap();
    let r = m.run_batch(&fhe, mark(119_114), 119_114, 1, [4; 32]);
    assert_eq!(r.clearing_price, Some(120_000));
    // premium 886 / 8 = 110, capped at mark / 2000 = 59 micro-USD per XLM
    assert_eq!(r.funding_rate, 59);
    assert_eq!(m.view(&fhe, 0).cash, 100_000_000 - 59 * 8_000);
    assert_eq!(m.view(&fhe, 1).cash, 100_000_000 + 59 * 8_000);

    // XLM to 0.108: equity 3.528 USD < 5% of 864 USD notional
    let r = m.run_batch(&fhe, mark(108_000), 108_000, 2, [5; 32]);
    assert_eq!(r.liquidated, vec![0]);
    assert_eq!(m.private[0].last(), Some(&Private::Liquidated { batch: 2, size: 8_000, mark: 108_000 }));
    assert_eq!(m.private[1].last(), Some(&Private::Deleveraged { batch: 2, size: 8_000, mark: 108_000 }));
    let (a, b) = (m.view(&fhe, 0), m.view(&fhe, 1));
    assert_eq!((a.position, b.position), (0, 0));
    assert_eq!(a.equity(108_000), 3_528_000);
    assert_eq!(b.equity(108_000), 196_472_000);
    // flat accounts no longer move with the price
    assert_eq!(m.payouts(&fhe, 90_000), vec![35_280_000, 1_964_720_000]);
}

/// Every answer has to fit one piece of a sealed line, also in the busiest round: eight orders a match, all of them noted twice.
#[test]
#[cfg(not(feature = "fhe"))]
fn a_traders_account_always_fits_one_answer() {
    use lathra_sequencer::{
        app::{Tick, To},
        apps::perps::Perps,
        json,
        keys::ANSWER,
        perps::MAX_WAITING,
        App, Say, Value,
    };
    let mut app = Perps::open(&json!({}), 2, STAKE).unwrap();
    let account = |say: &Say, seat: usize| -> Value {
        let mine: Vec<_> = say.messages.iter().filter(|(to, m)| *to == To::One(seat) && m["type"] == "account").collect();
        assert_eq!(mine.len(), 1, "one for each trader at every match, whatever happened");
        mine[0].1.clone()
    };
    app.on_start(1);
    let order = |side: &str, kind: &str, size: u32| {
        let limit = (kind == "limit").then_some(1_000_000_000);
        json!({ "order": { "side": side, "kind": kind, "size": size, "limit": limit, "leverage": 10 } })
    };
    let (mut told, mut longest) = (0, 0);
    for round in 0..40 {
        // what is too big is refused, what matches in part is noted twice, and what does not match waits
        for i in 0..MAX_WAITING {
            let _ = app.on_message(0, &order("long", "market", if i % 2 == 0 { 30 } else { 50_000 }));
            let _ = app.on_message(1, &order("short", if round < 20 { "market" } else { "limit" }, 20));
        }
        assert!(app.on_message(1, &order("short", "limit", 20)).unwrap_err().contains("wait already"));
        let t = Tick { mark: mark(119_114), price: 119_114, drand_round: 34_900_000 + round, randomness: [round as u8; 32], last: false };
        let say = app.on_tick(&t);
        for seat in 0..2 {
            let a = account(&say, seat);
            longest = longest.max(a.to_string().len());
            if seat == 0 {
                assert_eq!(a["earlier"], told, "nothing left out");
                told += a["events"].as_array().unwrap().len();
            }
        }
    }
    let back = app.on_join(0).unwrap();
    let a = account(&back, 0);
    assert_eq!((a["events"].as_array().unwrap().len(), a["earlier"].as_u64().unwrap() as usize), (24, told - 24), "who comes back: the last ones");
    longest = longest.max(a.to_string().len());
    assert!(longest <= ANSWER, "{longest}");
}
