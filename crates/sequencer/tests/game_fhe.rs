//! The Liar's Dice engine with real tfhe-rs ciphertexts (keys generated per test run).
use std::sync::OnceLock;

use lathra_sequencer::{
    fhe::{self, FheEngine},
    game::{derive_dice, seed_commitment, GameError, Match, DICE, HANDS, START_CHIPS},
};
use tfhe::FheUint8;

fn engine() -> &'static FheEngine {
    static E: OnceLock<FheEngine> = OnceLock::new();
    let e = E.get_or_init(FheEngine::generate);
    e.activate();
    e
}

#[test]
fn dice_are_1_to_6_deterministic_and_distinct_per_player_and_hand() {
    let (s, r) = ([1u8; 32], [2u8; 32]);
    let a = derive_dice(&s, &r, 9, 0, 0);
    assert_eq!(*a, *derive_dice(&s, &r, 9, 0, 0));
    assert!(a.iter().all(|d| (1..=6).contains(d)));
    let mut seen = std::collections::HashSet::new();
    for hand in 0..4 {
        for p in 0..2 {
            seen.insert(derive_dice(&s, &r, 9, hand, p).to_vec());
        }
    }
    assert!(seen.len() >= 7, "hands should differ");
    assert_ne!(*a, *derive_dice(&[3u8; 32], &r, 9, 0, 0), "the secret seed changes the deal");
    assert_ne!(*a, *derive_dice(&s, &[4u8; 32], 9, 0, 0), "the drand round changes the deal");
}

#[test]
fn dice_are_close_to_uniform() {
    let mut counts = [0u32; 7];
    for i in 0..400u32 {
        for d in derive_dice(&[5u8; 32], &[6u8; 32], i as u64, 0, 0).iter() {
            counts[*d as usize] += 1;
        }
    }
    for f in 1..=6 {
        assert!((250..=420).contains(&counts[f]), "face {f}: {}", counts[f]);
    }
}

#[test]
fn fhe_count_and_compare_equal_the_plaintext() {
    let e = engine();
    for k in 0..3u8 {
        let plain: Vec<u8> = (0..2).flat_map(|p| derive_dice(&[k; 32], &[7u8; 32], 1, 0, p).to_vec()).collect();
        let cts: Vec<FheUint8> = plain.iter().map(|d| e.encrypt_die(*d)).collect();
        let refs: Vec<&FheUint8> = cts.iter().collect();
        let face = 2 + k; // 2, 3, 4
        let c = fhe::count_matches(&refs, face);
        let expected = plain.iter().filter(|d| **d == face || **d == 1).count() as u8;
        assert_eq!(e.decrypt_u8(&c), expected);
        assert_eq!(e.decrypt_bool(&fhe::bid_holds(&c, expected)), true);
        assert_eq!(e.decrypt_bool(&fhe::bid_holds(&c, expected + 1)), false);
    }
    // bidding on ones: ones are not wild
    let plain = [1u8, 1, 2, 3, 4, 5, 6, 1, 6, 6];
    let cts: Vec<FheUint8> = plain.iter().map(|d| e.encrypt_die(*d)).collect();
    let refs: Vec<&FheUint8> = cts.iter().collect();
    assert_eq!(e.decrypt_u8(&fhe::count_matches(&refs, 1)), 3);
    assert_eq!(e.decrypt_u8(&fhe::count_matches(&refs, 6)), 6);
}

#[test]
fn a_chip_moves_to_the_encrypted_winner() {
    let e = engine();
    let a = e.encrypt_chips(3);
    let b = e.encrypt_chips(3);
    let yes = fhe::bid_holds(&e.encrypt_die(5), 4); // true
    let (a2, b2) = fhe::pay_one_chip(&yes, &a, &b);
    assert_eq!((e.decrypt_chips(&a2), e.decrypt_chips(&b2)), (4, 2));
    let no = fhe::bid_holds(&e.encrypt_die(2), 4); // false
    let (a3, b3) = fhe::pay_one_chip(&no, &a2, &b2);
    assert_eq!((e.decrypt_chips(&a3), e.decrypt_chips(&b3)), (3, 3));
    assert!(e.decrypt_bool(&fhe::leader_is_a(&a2, &b2)));
}

#[test]
fn ciphertext_digests_differ_for_equal_plaintexts() {
    let e = engine();
    let x = e.encrypt_die(4);
    let y = e.encrypt_die(4);
    assert_ne!(fhe::ct_digest(&x), fhe::ct_digest(&y), "TFHE encryption is randomised");
}

#[test]
fn bidding_rules() {
    let e = engine();
    let mut m = Match::new([1u8; 32]);
    assert_eq!(m.bid(0, 1, 2), Err(GameError::NotDealt));
    m.start(e, 1, [2u8; 32]);
    assert_eq!(m.turn, 0);
    assert_eq!(m.bid(1, 1, 2), Err(GameError::NotYourTurn));
    assert_eq!(m.bid(0, 0, 2), Err(GameError::BadBid));
    assert_eq!(m.bid(0, 11, 2), Err(GameError::BadBid));
    assert_eq!(m.bid(0, 2, 7), Err(GameError::BadBid));
    assert_eq!(m.call_liar(e, 0).unwrap_err(), GameError::NothingToChallenge);
    m.bid(0, 2, 3).unwrap();
    assert_eq!(m.bid(1, 2, 3), Err(GameError::BidTooLow));
    assert_eq!(m.bid(1, 1, 6), Err(GameError::BidTooLow));
    m.bid(1, 2, 4).unwrap();
    m.bid(0, 3, 1).unwrap();
    assert_eq!(m.call_liar(e, 1).map(|_| ()).err(), None);
}

#[test]
fn a_full_match_settles_the_pot_by_encrypted_chips() {
    let e = engine();
    let seed = [8u8; 32];
    let mut m = Match::new(seed);
    assert_eq!(m.seed_commitment, seed_commitment(&seed));
    let rnd = [3u8; 32];
    m.start(e, 42, rnd);
    let roots_before = m.state_root();
    for hand in 0..HANDS {
        let starter = (hand % 2) as usize;
        // each player sees exactly their own derived dice
        for p in 0..2 {
            assert_eq!(m.own_dice(e, p).unwrap(), derive_dice(&seed, &rnd, 42, hand, p as u8).to_vec());
        }
        m.bid(starter, 3, 4).unwrap();
        let r = m.call_liar(e, 1 - starter).unwrap();
        let plain: Vec<u8> = (0..2).flat_map(|p| derive_dice(&seed, &rnd, 42, hand, p).to_vec()).collect();
        let expected = plain.iter().filter(|d| **d == 4 || **d == 1).count() as u8;
        assert_eq!(r.count, expected);
        assert_eq!(r.holds, expected >= 3);
        assert_eq!(r.winner, if r.holds { starter } else { 1 - starter });
        assert_eq!(r.dice_ct_digests[0].len(), DICE);
    }
    assert!(m.is_finished());
    let chips = m.final_chips().unwrap();
    assert_eq!(chips[0] + chips[1], START_CHIPS * 2);
    let wins_a = m.results.iter().filter(|r| r.winner == 0).count() as u16;
    assert_eq!(chips[0], START_CHIPS + wins_a - (HANDS as u16 - wins_a));
    let pay = m.payouts(20_000_000).unwrap();
    assert_eq!(pay[0] + pay[1], 20_000_000);
    assert_ne!(m.state_root(), roots_before);
    assert_eq!(m.bid(0, 9, 6), Err(GameError::Finished));
    assert!(m.own_dice(e, 0).is_err(), "no dice are kept after the match");
}
