//! A sealed auction. Seat 0 sells, the others bid once. The highest bid wins and pays the second highest, so nobody gains from bidding
//! anything but what it is worth to them. The bids stay in here: the end tells who won and the price, never who bid what.
//!
//! The price moves inside the stakes: the winner gets the stake minus the price, the seller the stake plus the price. So the payouts
//! always add up to the pot, and no bid can be higher than the stake.
use crate::app::{amount, json, text, App, Say, Value};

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
        if !(1..=80).contains(&params["item"].as_str().unwrap_or("").trim().chars().count()) {
            return Err("an auction needs an `item`, 1 to 80 characters".into());
        }
        let reserve = if params["reserve"].is_null() { 0 } else { amount(&params["reserve"])? };
        if reserve > stake {
            return Err("the reserve cannot be higher than the stake, because no bid can".into());
        }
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
        let say = Say::to(from, json!({ "type": "taken", "bid": bid.map(text) }))
            .and_all(json!({ "type": "bidder", "seat": from, "in": sent, "of": all }));
        Ok(if sent == all { say.done() } else { say })
    }

    fn finish(&mut self, randomness: [u8; 32]) -> (Vec<i128>, Say) {
        let sold = self.hammer(&randomness);
        let mut pay = vec![self.stake; self.bids.len()];
        let mut say = Say::nothing();
        if let Some((winner, price)) = sold {
            pay[winner] -= price;
            pay[0] += price;
            say = say.and_all(json!({ "type": "sold", "winner": winner, "price": text(price) }));
        } else {
            say = say.and_all(json!({ "type": "unsold" }));
        }
        for seat in 1..self.bids.len() {
            let price = sold.filter(|(w, _)| *w == seat).map(|(_, p)| text(p));
            let bid = self.bids[seat].flatten().map(text);
            say = say.and_to(seat, json!({ "type": "yours", "won": price.is_some(), "bid": bid, "price": price }));
        }
        (pay, say)
    }
}
