//! Heads-up Liar's Dice, the Lathra showcase.
//!
//! - Each hand deals five dice per player from the session's drand round
//!   (verified on chain) mixed with the enclave's secret seed, committed on
//!   chain before the round existed. Neither the players nor the enclave can
//!   pick the dice; only the enclave can see them.
//! - Dice are encrypted (tfhe-rs) the moment they are derived; the plaintext is
//!   zeroised. A player receives only their own dice.
//! - A challenge is resolved on ciphertexts (count, compare); only the verdict
//!   and the count are decrypted. Chip stacks stay encrypted until the end.
//! - Three hands; the loser of each hand pays one chip. Final stacks split the pot.
use sha2::{Digest, Sha256};
use tfhe::{FheBool, FheUint16, FheUint8};
use zeroize::Zeroizing;

use crate::fhe::{self, ct_digest, FheEngine};

pub const DICE: usize = 5;
pub const HANDS: u32 = 3;
pub const START_CHIPS: u16 = 3;
pub const MAX_QUANTITY: u8 = (DICE * 2) as u8;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GameError {
    NotDealt,
    Finished,
    NotYourTurn,
    BadBid,
    BidTooLow,
    NothingToChallenge,
}

impl std::fmt::Display for GameError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            GameError::NotDealt => "the dice are not dealt yet",
            GameError::Finished => "the match is over",
            GameError::NotYourTurn => "it is not your turn",
            GameError::BadBid => "a bid is 1-10 dice of a face 1-6",
            GameError::BidTooLow => "raise the quantity, or keep it and raise the face",
            GameError::NothingToChallenge => "there is no bid to call",
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct Bid {
    pub player: usize,
    pub quantity: u8,
    pub face: u8,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct HandResult {
    pub hand: u32,
    pub bidder: usize,
    pub challenger: usize,
    pub quantity: u8,
    pub face: u8,
    /// decrypted: how many dice matched (ones wild unless the bid is on ones)
    pub count: u8,
    /// decrypted: count >= quantity
    pub holds: bool,
    pub winner: usize,
    pub fhe_ms: u128,
    /// sha256 of each die's ciphertext, [player][die], hex
    pub dice_ct_digests: [[String; DICE]; 2],
}

/// Dice for (seed, randomness, session, hand, player): unbiased 1..=6 by
/// rejection sampling on sha256 output bytes.
pub fn derive_dice(seed: &[u8; 32], randomness: &[u8; 32], session: u64, hand: u32, player: u8) -> Zeroizing<[u8; DICE]> {
    let mut out = Zeroizing::new([0u8; DICE]);
    let mut n = 0usize;
    let mut counter = 0u32;
    while n < DICE {
        let mut h = Sha256::new();
        h.update(b"lathra/dice/v1");
        h.update(seed);
        h.update(randomness);
        h.update(session.to_be_bytes());
        h.update(hand.to_be_bytes());
        h.update([player]);
        h.update(counter.to_be_bytes());
        let block = Zeroizing::new(<[u8; 32]>::from(h.finalize()));
        for b in block.iter() {
            if n == DICE {
                break;
            }
            if *b < 252 {
                out[n] = b % 6 + 1;
                n += 1;
            }
        }
        counter += 1;
    }
    out
}

pub fn seed_commitment(seed: &[u8; 32]) -> [u8; 32] {
    Sha256::digest(seed).into()
}

pub struct Match {
    pub session_id: u64,
    seed: Zeroizing<[u8; 32]>,
    pub seed_commitment: [u8; 32],
    randomness: Option<[u8; 32]>,
    pub hand: u32,
    dice: Option<[Vec<FheUint8>; 2]>,
    chips: Option<[FheUint16; 2]>,
    pub bids: Vec<Bid>,
    pub turn: usize,
    pub results: Vec<HandResult>,
    transcript: [u8; 32],
    final_chips: Option<[u16; 2]>,
}

impl Match {
    pub fn new(seed: [u8; 32]) -> Self {
        let commitment = seed_commitment(&seed);
        Match {
            session_id: 0,
            seed: Zeroizing::new(seed),
            seed_commitment: commitment,
            randomness: None,
            hand: 0,
            dice: None,
            chips: None,
            bids: Vec::new(),
            turn: 0,
            results: Vec::new(),
            transcript: [0u8; 32],
            final_chips: None,
        }
    }

    pub fn is_dealt(&self) -> bool {
        self.dice.is_some()
    }

    pub fn is_finished(&self) -> bool {
        self.final_chips.is_some()
    }

    pub fn final_chips(&self) -> Option<[u16; 2]> {
        self.final_chips
    }

    pub fn randomness(&self) -> Option<[u8; 32]> {
        self.randomness
    }

    fn absorb(&mut self, record: &[u8]) {
        let mut h = Sha256::new();
        h.update(self.transcript);
        h.update(record);
        self.transcript = h.finalize().into();
    }

    fn deal_hand(&mut self, fhe: &FheEngine) {
        let r = self.randomness.expect("randomness set before dealing");
        let mut hands: [Vec<FheUint8>; 2] = [Vec::new(), Vec::new()];
        for p in 0..2u8 {
            let plain = derive_dice(&self.seed, &r, self.session_id, self.hand, p);
            hands[p as usize] = plain.iter().map(|d| fhe.encrypt_die(*d)).collect();
        }
        self.dice = Some(hands);
        self.bids.clear();
        self.turn = (self.hand % 2) as usize;
    }

    /// Deals hand 0 once the session's drand round is known (and verified).
    pub fn start(&mut self, fhe: &FheEngine, session_id: u64, randomness: [u8; 32]) {
        self.session_id = session_id;
        self.randomness = Some(randomness);
        self.chips = Some([fhe.encrypt_chips(START_CHIPS), fhe.encrypt_chips(START_CHIPS)]);
        self.absorb(&[b"start".as_slice(), &session_id.to_be_bytes(), &randomness].concat());
        self.deal_hand(fhe);
    }

    /// The player's own dice, decrypted for them alone.
    pub fn own_dice(&self, fhe: &FheEngine, player: usize) -> Result<Vec<u8>, GameError> {
        let d = self.dice.as_ref().ok_or(GameError::NotDealt)?;
        Ok(fhe.decrypt_dice(&d[player]))
    }

    pub fn bid(&mut self, player: usize, quantity: u8, face: u8) -> Result<Bid, GameError> {
        if self.is_finished() {
            return Err(GameError::Finished);
        }
        if self.dice.is_none() {
            return Err(GameError::NotDealt);
        }
        if player != self.turn {
            return Err(GameError::NotYourTurn);
        }
        if !(1..=MAX_QUANTITY).contains(&quantity) || !(1..=6).contains(&face) {
            return Err(GameError::BadBid);
        }
        if let Some(last) = self.bids.last() {
            if !(quantity > last.quantity || (quantity == last.quantity && face > last.face)) {
                return Err(GameError::BidTooLow);
            }
        }
        let b = Bid { player, quantity, face };
        self.bids.push(b);
        self.turn = 1 - player;
        self.absorb(&[b"bid".as_slice(), &[player as u8, quantity, face]].concat());
        Ok(b)
    }

    /// `player` calls the last bid a lie. Resolved on ciphertexts.
    pub fn call_liar(&mut self, fhe: &FheEngine, player: usize) -> Result<HandResult, GameError> {
        if self.is_finished() {
            return Err(GameError::Finished);
        }
        let dice = self.dice.as_ref().ok_or(GameError::NotDealt)?;
        if player != self.turn {
            return Err(GameError::NotYourTurn);
        }
        let last = *self.bids.last().ok_or(GameError::NothingToChallenge)?;
        let t = std::time::Instant::now();
        fhe.activate();
        let all: Vec<&FheUint8> = dice[0].iter().chain(dice[1].iter()).collect();
        let count_ct = fhe::count_matches(&all, last.face);
        let holds_ct = fhe::bid_holds(&count_ct, last.quantity);
        // bidder wins if the bid holds; "a wins" is that bit, or its negation
        let a_wins: FheBool = if last.player == 0 { holds_ct.clone() } else { !holds_ct.clone() };
        let chips = self.chips.as_ref().expect("chips set at start");
        let (a, b) = fhe::pay_one_chip(&a_wins, &chips[0], &chips[1]);
        let fhe_ms = t.elapsed().as_millis();
        let count = fhe.decrypt_u8(&count_ct);
        let holds = fhe.decrypt_bool(&holds_ct);
        let winner = if holds { last.player } else { player };
        let digests = [0, 1].map(|p| {
            let v: Vec<String> = dice[p].iter().map(|c| hex::encode(ct_digest(c))).collect();
            <[String; DICE]>::try_from(v).unwrap()
        });
        self.chips = Some([a, b]);
        let r = HandResult {
            hand: self.hand,
            bidder: last.player,
            challenger: player,
            quantity: last.quantity,
            face: last.face,
            count,
            holds,
            winner,
            fhe_ms,
            dice_ct_digests: digests,
        };
        let mut rec = vec![b'h', self.hand as u8, last.player as u8, player as u8, count, holds as u8];
        for p in &r.dice_ct_digests {
            for d in p {
                rec.extend_from_slice(&hex::decode(d).unwrap());
            }
        }
        self.absorb(&rec);
        self.results.push(r.clone());
        self.hand += 1;
        if self.hand >= HANDS {
            let c = self.chips.as_ref().unwrap();
            self.final_chips = Some([fhe.decrypt_chips(&c[0]), fhe.decrypt_chips(&c[1])]);
            self.dice = None;
        } else {
            self.deal_hand(fhe);
        }
        Ok(r)
    }

    /// Digests of the current encrypted chip stacks (hex), for the explorer.
    pub fn chip_digests(&self) -> Option<[String; 2]> {
        self.chips.as_ref().map(|c| [hex::encode(ct_digest(&c[0])), hex::encode(ct_digest(&c[1]))])
    }

    /// The state root settled on chain: transcript (bids, verdicts, dice
    /// ciphertext digests) plus the final chip ciphertext digests.
    pub fn state_root(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(b"lathra/state/v1");
        h.update(self.session_id.to_be_bytes());
        h.update(self.transcript);
        if let Some(c) = &self.chips {
            h.update(ct_digest(&c[0]));
            h.update(ct_digest(&c[1]));
        }
        h.finalize().into()
    }

    /// Splits the pot by the final (decrypted) chip stacks.
    pub fn payouts(&self, pot: i128) -> Option<[i128; 2]> {
        let [a, b] = self.final_chips?;
        let total = (a as i128) + (b as i128);
        let pa = pot * a as i128 / total;
        Some([pa, pot - pa])
    }
}
