//! One made-up auction, proved, with the time it takes. The JSON on stdout is what `circuits/scripts/second.mjs` has snarkjs check:
//! `cargo run --release -p lathra-auction-proof --example prove | node ../circuits/scripts/second.mjs`
use lathra_auction_proof::{commitment, Bid, Prover};
use std::time::Instant;

fn main() {
    let t = Instant::now();
    let prover = Prover::ours();
    eprintln!("key read: {:?}", t.elapsed());
    let number = || {
        let mut b: [u8; 32] = rand::random();
        b[0] = 0;
        b
    };
    let (session, stake, reserve) = (number(), 200_000_000, 20_000_000);
    let bids: Vec<Bid> = [120_000_000, 75_000_000, 0].map(|amount| Bid { amount, blinding: number() }).into();
    let mut made = None;
    for _ in 0..4 {
        let t = Instant::now();
        made = Some(prover.end(&session, stake, reserve, &bids).unwrap());
        eprintln!("proved and checked: {:?}", t.elapsed());
    }
    let (claim, proof) = made.unwrap();
    let commitments: Vec<String> = bids.iter().zip(1..).map(|(b, seat)| hex::encode(commitment(&session, seat, b).unwrap())).collect();
    println!(
        "{}",
        serde_json::json!({ "session": hex::encode(session), "commitments": commitments, "stake": stake.to_string(), "reserve": reserve.to_string(),
            "winner": claim.winner, "price": claim.price.to_string(), "proof": hex::encode(proof) })
    );
}
