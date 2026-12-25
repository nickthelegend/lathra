//! The prover by itself. Every proof it hands out has passed the same check the contract makes; here are the cases where there is none.
use lathra_auction_proof::{commitment, hammer, Bid, Claim, Prover};

fn bids(amounts: &[u64]) -> Vec<Bid> {
    amounts.iter().zip(1u8..).map(|(&amount, i)| Bid { amount, blinding: [0, i, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7] }).collect()
}
const SESSION: [u8; 32] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31];

#[test]
fn the_rules() {
    let is = |b: &[u64], reserve, winner, price| assert_eq!(hammer(b, reserve), Claim { winner, price }, "{b:?} {reserve}");
    is(&[120, 75, 30], 0, 1, 75);
    is(&[40, 90, 90], 0, 2, 90);
    is(&[80, 24], 25, 1, 25);
    is(&[25], 25, 1, 25);
    is(&[24, 10], 25, 0, 0);
    is(&[0, 0], 0, 0, 0);
    is(&[80], 0, 1, 0);
}

#[test]
fn only_the_right_end_has_a_proof() {
    let (p, b) = (Prover::ours(), bids(&[120, 75, 30]));
    let (claim, _) = p.end(&SESSION, 200, 20, &b).unwrap();
    assert_eq!(claim, Claim { winner: 1, price: 75 });
    for wrong in [(0, 0), (2, 75), (3, 75), (4, 75), (1, 74), (1, 76), (1, 120), (1, 20), (2, 120)] {
        assert!(p.prove(&SESSION, 200, 20, &b, &Claim { winner: wrong.0, price: wrong.1 }).is_err(), "{wrong:?}");
    }
    assert!(p.end(&SESSION, 119, 20, &b).is_err(), "a bid above the stake");
    assert!(p.end(&SESSION, 200, 20, &[]).is_err());
    assert!(p.end(&SESSION, 200, 20, &bids(&[1, 2, 3, 4, 5, 6])).is_err());
    assert!(p.end(&[255; 32], 200, 20, &b).is_err(), "a session that is no number of the field");
}

/// Two proofs of the same thing have nothing in common: each is blinded anew, so that nobody can tell the bids by trying them out.
#[test]
fn a_proof_is_never_the_same_twice() {
    let (p, b) = (Prover::ours(), bids(&[120, 75]));
    let (one, two) = (p.end(&SESSION, 200, 0, &b).unwrap().1, p.end(&SESSION, 200, 0, &b).unwrap().1);
    assert!((0..8).all(|i| one[i * 32..][..32] != two[i * 32..][..32]));
}

/// The browser makes the same commitment (`packages/sdk/test/unit/auction.test.ts`).
#[test]
fn a_commitment_is_the_same_everywhere() {
    let c = commitment(&SESSION, 1, &bids(&[120])[0]).unwrap();
    assert_eq!(hex::encode(c), "25d06c95cd5358aa4a69f0e29697201da86da140efce43b6d45285a640b7e07b");
    assert!(commitment(&SESSION, 1, &Bid { amount: 1, blinding: [255; 32] }).is_err());
}
