//! A sealed auction. Seat 0 sells, the others bid once. The highest bid wins and pays the second highest, so nobody gains from bidding
//! anything but what it is worth to them. The bids stay in here: the end tells who won and the price, never who bid what.
//!
//! The price moves inside the stakes: the winner gets the stake minus the price, the seller the stake plus the price. So the payouts
//! always add up to the pot, and no bid can be higher than the stake.
//!
//! `Sealed` is the same auction with a proof at its end (`proven.rs`).
use std::sync::OnceLock;

use lathra_auction_proof::{commitment, hammer, Bid, Claim, Prover};

use crate::app::{amount, json, text, App, Say, Value};

fn reserve(params: &Value, stake: i128) -> Result<i128, String> {
    if !(1..=80).contains(&params["item"].as_str().unwrap_or("").trim().chars().count()) {
        return Err("an auction needs an `item`, 1 to 80 characters".into());
    }
    let reserve = if params["reserve"].is_null() { 0 } else { amount(&params["reserve"])? };
    if reserve > stake {
        return Err("the reserve cannot be higher than the stake, because no bid can".into());
    }
    Ok(reserve)
}
/// Who gets what, and who is told what. `bids` by seat.
fn end(stake: i128, bids: &[Option<i128>], sold: Option<(usize, i128)>) -> (Vec<i128>, Say) {
    let mut pay = vec![stake; bids.len()];
    let mut say = Say::nothing();
    if let Some((winner, price)) = sold {
        pay[winner] -= price;
        pay[0] += price;
        say = say.and_all(json!({ "type": "sold", "winner": winner, "price": text(price) }));
    } else {
        say = say.and_all(json!({ "type": "unsold" }));
    }
    for (seat, bid) in bids.iter().enumerate().skip(1) {
        let price = sold.filter(|(w, _)| *w == seat).map(|(_, p)| text(p));
        say = say.and_to(seat, json!({ "type": "yours", "won": price.is_some(), "bid": bid.map(text), "price": price }));
    }
    (pay, say)
}
/// The bidder reads that the bid is in, and everybody that there is one more.
fn taken(from: usize, bid: Option<i128>, sent: usize, all: usize) -> Say {
    let say = Say::to(from, json!({ "type": "taken", "bid": bid.map(text) })).and_all(json!({ "type": "bidder", "seat": from, "in": sent, "of": all }));
    if sent == all {
        say.done()
    } else {
        say
    }
}

pub struct Auction {
    stake: i128,
    reserve: i128,
    /// by seat; seat 0 never bids. `Some(None)`: passed.
    bids: Vec<Option<Option<i128>>>,
}

impl Auction {
    /// Winner and price: the second highest bid, or the reserve. Equal highest bids: `randomness` picks.
    fn hammer(&self, randomness: &[u8; 32]) -> Option<(usize, i128)> {
        let mut good: Vec<(i128, usize)> = (1..self.bids.len())
            .filter_map(|seat| Some((self.bids[seat]??, seat)))
            .filter(|(bid, _)| *bid >= self.reserve)
            .collect();
        good.sort_by_key(|&(bid, seat)| (-bid, seat));
        let best = good.first()?.0;
        let equal = good.iter().filter(|(bid, _)| *bid == best).count();
        let n = u64::from_be_bytes(randomness[..8].try_into().unwrap());
        Some((good[(n % equal as u64) as usize].1, good.get(1).map_or(self.reserve, |second| second.0)))
    }
}

impl App for Auction {
    fn open(params: &Value, players: usize, stake: i128) -> Result<Self, String> {
        let reserve = reserve(params, stake)?;
        Ok(Auction { stake, reserve, bids: vec![None; players] })
    }

    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        if from == 0 {
            return Err("you sell here, the others bid".into());
        }
        if self.bids[from].is_some() {
            return Err("one bid each".into());
        }
        let bid = if msg["pass"] == true { None } else { Some(amount(&msg["bid"])?) };
        if bid.is_some_and(|b| b <= 0 || b > self.stake) {
            return Err(format!("a bid is more than 0 and at most the stake, {}", text(self.stake)));
        }
        self.bids[from] = Some(bid);
        let (sent, all) = (self.bids.iter().flatten().count(), self.bids.len() - 1);
        Ok(taken(from, bid, sent, all))
    }

    fn finish(&mut self, randomness: [u8; 32]) -> (Vec<i128>, Say) {
        let bids: Vec<_> = self.bids.iter().map(|b| b.flatten()).collect();
        end(self.stake, &bids, self.hammer(&randomness))
    }
}

/// The auction whose end is proven. Every bidder has a commitment to their bid on Stellar before anybody sends one here, so a bid that comes
/// in is the one that was committed to or none. Equal highest bids: the lowest seat, because a proof has no dice.
pub struct Sealed {
    stake: i128,
    reserve: i128,
    /// this session's name in a proof
    session: [u8; 32],
    /// by seat, from Stellar
    commitments: Vec<[u8; 32]>,
    bids: Vec<Option<Bid>>,
}

/// As in the contract.
const MAX_STAKE: i128 = i64::MAX as i128 / 2;

/// The key takes a moment to read, and one is enough for all auctions.
fn prover() -> &'static Prover {
    static PROVER: OnceLock<Prover> = OnceLock::new();
    PROVER.get_or_init(Prover::ours)
}

impl Sealed {
    pub fn begin(&mut self, session: [u8; 32], commitments: Vec<[u8; 32]>) {
        (self.session, self.commitments) = (session, commitments);
    }
    pub fn reserve(&self) -> i128 {
        self.reserve
    }
    /// The first seat whose bid never came.
    pub fn missing(&self) -> Option<usize> {
        (1..self.bids.len()).find(|&seat| self.bids[seat].is_none())
    }
    fn amounts(&self) -> Vec<u64> {
        self.bids.iter().skip(1).flatten().map(|b| b.amount).collect()
    }
    /// The end with its proof, for the contract.
    pub fn prove(&self) -> Result<(Claim, [u8; 256]), String> {
        let bids: Vec<Bid> = self.bids.iter().skip(1).flatten().cloned().collect();
        prover().end(&self.session, self.stake as u64, self.reserve as u64, &bids)
    }
}

impl App for Sealed {
    fn open(params: &Value, players: usize, stake: i128) -> Result<Self, String> {
        if stake > MAX_STAKE {
            return Err(format!("the stake is at most {}: the seller can end up with twice as much, and no account on Stellar holds more", text(MAX_STAKE)));
        }
        Ok(Sealed { stake, reserve: reserve(params, stake)?, session: [0; 32], commitments: Vec::new(), bids: vec![None; players] })
    }

    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        if from == 0 {
            return Err("you sell here, the others bid".into());
        }
        let bid = amount(&msg["bid"])?;
        let blinding = msg["blinding"].as_str().and_then(|b| <[u8; 32]>::try_from(hex::decode(b).ok()?).ok());
        let blinding = blinding.ok_or("a bid comes with its `blinding`, 32 bytes in hex")?;
        if !(0..=self.stake).contains(&bid) {
            return Err(format!("a bid is at most the stake, {}", text(self.stake)));
        }
        let bid = Bid { amount: bid as u64, blinding };
        if self.commitments.get(from) != Some(&commitment(&self.session, from as u32, &bid)?) {
            return Err("this is not the bid you committed to on Stellar".into());
        }
        // it can only be the same one again, from a page that was loaded anew
        if self.bids[from].is_some() {
            return Ok(Say::nothing());
        }
        let passed = bid.amount == 0;
        let amount = bid.amount as i128;
        self.bids[from] = Some(bid);
        Ok(taken(from, (!passed).then_some(amount), self.bids.iter().flatten().count(), self.bids.len() - 1))
    }

    fn finish(&mut self, _: [u8; 32]) -> (Vec<i128>, Say) {
        let Claim { winner, price } = hammer(&self.amounts(), self.reserve as u64);
        let bids: Vec<_> = self.bids.iter().map(|b| b.as_ref().map(|b| b.amount as i128).filter(|b| *b > 0)).collect();
        end(self.stake, &bids, (winner > 0).then_some((winner as usize, price as i128)))
    }

    fn as_sealed(&mut self) -> Option<&mut Sealed> {
        Some(self)
    }
}
