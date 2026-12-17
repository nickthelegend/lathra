//! Measures the FHE rail on this machine (release build):
//!   cargo run --release -p lathra-sequencer --bin fhe-bench
use std::time::Instant;

use lathra_sequencer::{
    fhe::{self, ct_size, FheEngine},
    game::{derive_dice, Match},
};
use tfhe::FheUint8;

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

fn main() {
    let runs = 5;
    println!("threads: {}", std::thread::available_parallelism().map(|n| n.get()).unwrap_or(1));
    let e = FheEngine::generate();
    println!("| keygen (client + server key) | {:.0} ms |", e.keygen_time.as_secs_f64() * 1000.0);
    e.activate();

    let seed = [7u8; 32];
    let rnd = [9u8; 32];
    let plain: Vec<u8> = (0..2u8).flat_map(|p| derive_dice(&seed, &rnd, 1, 0, p).to_vec()).collect();
    let (t, dice) = time(runs, || plain.iter().map(|d| e.encrypt_die(*d)).collect::<Vec<FheUint8>>());
    println!("| encrypt 10 dice (FheUint8) | {t:.1} ms |");
    let refs: Vec<&FheUint8> = dice.iter().collect();

    let (t, count) = time(runs, || fhe::count_matches(&refs, 3));
    let expected = plain.iter().filter(|d| **d == 3 || **d == 1).count() as u8;
    assert_eq!(e.decrypt_u8(&count), expected, "FHE count must equal the plaintext count");
    println!("| count matches over 10 dice, ones wild (10x eq+eq+or, 9 add) | {t:.0} ms |");
    let (t, _) = time(runs, || fhe::count_matches(&refs, 1));
    println!("| count ones over 10 dice (10x eq, 9 add) | {t:.0} ms |");

    let (t, holds) = time(runs, || fhe::bid_holds(&count, 4));
    assert_eq!(e.decrypt_bool(&holds), expected >= 4);
    println!("| compare count >= bid (ge) | {t:.0} ms |");

    let a = e.encrypt_chips(3);
    let b = e.encrypt_chips(3);
    let (t, (a2, b2)) = time(runs, || fhe::pay_one_chip(&holds, &a, &b));
    let (pa, pb) = (e.decrypt_chips(&a2), e.decrypt_chips(&b2));
    assert_eq!(pa + pb, 6);
    println!("| move one chip (2 add, 2 sub, 2 select on FheUint16) | {t:.0} ms |");
    let (t, lead) = time(runs, || fhe::leader_is_a(&a2, &b2));
    assert_eq!(e.decrypt_bool(&lead), pa >= pb);
    println!("| leader = max(a, b) == a (FheUint16) | {t:.0} ms |");

    let (t, _) = time(runs, || e.decrypt_dice(&dice[..5]));
    println!("| decrypt a player's 5 dice | {t:.2} ms |");

    // a whole challenge as the game runs it (count, compare, chips, digests)
    let mut ts = Vec::new();
    for i in 0..runs {
        let mut m = Match::new([i as u8; 32]);
        m.start(&e, 1, rnd);
        m.bid(0, 2, 5).unwrap();
        let t = Instant::now();
        m.call_liar(&e, 1).unwrap();
        ts.push(t.elapsed().as_secs_f64() * 1000.0);
    }
    println!("| resolve one challenge end to end (FHE + decrypt verdict + digests) | {:.0} ms |", median(ts));

    println!("| ciphertext size FheUint8 (bincode) | {} bytes |", ct_size(&dice[0]));
    println!("| ciphertext size FheUint16 (bincode) | {} bytes |", ct_size(&a));
    println!("| ciphertext size FheBool (bincode) | {} bytes |", ct_size(&holds));
}
