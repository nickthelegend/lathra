//! Measures the FHE rail on this machine (release build):
//!   cargo run --release -p lathra-sequencer --bin fhe-bench
use std::time::Instant;

use lathra_sequencer::{
    accounts::{Account, Engine},
    digest::Mark,
    fhe::ct_size,
    perps::{Kind, Market, Order, Side, MM_DIVISOR},
};

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[v.len() / 2]
}

fn time<T>(runs: usize, mut f: impl FnMut() -> T) -> (f64, T) {
    let mut ts = Vec::new();
    let mut last = None;
    for _ in 0..runs {
        let t = Instant::now();
        last = Some(f());
        ts.push(t.elapsed().as_secs_f64() * 1000.0);
    }
    (median(ts), last.unwrap())
}

const A: &str = "GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS";
const B: &str = "GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z";

fn main() {
    let runs = 5;
    println!("threads: {}", std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1));
    let e = Engine::generate();
    println!("| keygen (client + server key) | {:.0} ms |", e.keygen_time.as_secs_f64() * 1000.0);
    e.activate();

    let (t, mut acct) = time(runs, || Account::open(&e, 100_000_000));
    println!("| open an account (encrypt 3 x FheInt64) | {t:.1} ms |");
    let (t, _) = time(runs, || {
        let mut a = acct.clone();
        a.fill(300, 119_114);
        a
    });
    println!("| apply a fill (2 scalar adds) | {t:.0} ms |");
    acct.fill(300, 119_114);
    let (t, _) = time(runs, || {
        let mut a = acct.clone();
        a.fund(59);
        a
    });
    println!("| apply funding (scalar mul + sub) | {t:.0} ms |");
    let (t, eq) = time(runs, || acct.equity(125_000));
    assert_eq!(e.decrypt(&eq), 100_000_000 + 300 * (125_000 - 119_114));
    println!("| equity at mark (scalar mul, add, sub) | {t:.0} ms |");
    let (t, ok) = time(runs, || acct.can_hold(200, 119_114, 5));
    assert!(e.decrypt_bool(&ok));
    println!("| margin check for an order (add, abs, 3 scalar mul, ge) | {t:.0} ms |");
    let (t, liq) = time(runs, || acct.below_maintenance(119_114, MM_DIVISOR));
    assert!(!e.decrypt_bool(&liq));
    println!("| liquidation check (abs, 3 scalar mul, lt) | {t:.0} ms |");
    let (t, _) = time(runs, || acct.view(&e));
    println!("| decrypt a trader's own account (3 x FheInt64) | {t:.2} ms |");

    // a whole two-trader batch as the sequencer runs it: margin x2, clear, fills, funding, liquidation x2
    let mut ts = Vec::new();
    for i in 0..runs {
        let mut m = Market::new(&e, "bench".into(), 1, vec![A.into(), B.into()], 1_000_000_000);
        m.submit(0, Order { side: Side::Long, kind: Kind::Limit, size: 800, limit: Some(121_000), leverage: 5 }).unwrap();
        m.submit(1, Order { side: Side::Short, kind: Kind::Limit, size: 800, limit: Some(120_000), leverage: 5 }).unwrap();
        let mark = Mark { price: 11_911_400_000_000, timestamp: 1_797_510_000 };
        let t = Instant::now();
        let r = m.run_batch(&e, mark, 119_114, i as u64 + 1, [i as u8; 32]);
        ts.push(t.elapsed().as_secs_f64() * 1000.0);
        assert!(r.cleared);
    }
    println!("| one 2-trader batch end to end (2 margin checks, 4 fills, 2 funding, 2 liquidation checks, digests) | {:.0} ms |", median(ts));

    println!("| ciphertext size FheInt64 (bincode) | {} bytes |", ct_size(&acct.pos));
    println!("| ciphertext size FheBool (bincode) | {} bytes |", ct_size(&liq));
    println!("| one account (3 x FheInt64) | {} bytes |", 3 * ct_size(&acct.pos));
}
