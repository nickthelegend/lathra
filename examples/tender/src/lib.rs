//! A sealed tender. Seat 0 has a job to give, every other seat asks a price for it. The lowest price gets the job, and is paid out of
//! seat 0's stake. The other prices stay in here: nobody is told one, not even seat 0.
use lathra_app::{amount, app, json, text, App, Say, Value};

struct Tender {
    stake: i128,
    players: usize,
    /// (price, seat), in the order they came
    prices: Vec<(i128, usize)>,
}

impl App for Tender {
    fn open(params: &Value, players: usize, stake: i128) -> Result<Self, String> {
        params["job"].as_str().ok_or("a tender needs a `job`, in words")?;
        Ok(Tender { stake, players, prices: Vec::new() })
    }

    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        if from == 0 || self.prices.iter().any(|&(_, seat)| seat == from) {
            return Err("one price from each seat but the first".into());
        }
        let price = amount(&msg["price"])?;
        if price == 0 || price > self.stake {
            return Err(format!("a price is more than 0 and at most the stake, {}", text(self.stake)));
        }
        self.prices.push((price, from));
        let say = Say::all(json!({ "type": "asked", "seat": from })); // that, not how much
        Ok(if self.prices.len() == self.players - 1 { say.done() } else { say })
    }

    fn finish(&mut self, _randomness: [u8; 32]) -> (Vec<i128>, Say) {
        let mut pay = vec![self.stake; self.players];
        // equal prices: the one that came first
        let Some(&(price, seat)) = self.prices.iter().min_by_key(|(price, _)| *price) else {
            return (pay, Say::all(json!({ "type": "nobody" })));
        };
        pay[0] -= price;
        pay[seat] += price;
        (pay, Say::all(json!({ "type": "given", "seat": seat, "price": text(price) })))
    }
}

app!(Tender);

#[test]
fn the_lowest_price_wins_and_the_others_are_never_told() {
    let mut t = Tender::open(&json!({ "job": "Paint the hall" }), 4, 200_000_000).unwrap();
    let said = [(1, "7"), (2, "4.5"), (3, "4.5")].map(|(seat, price)| t.on_message(seat, &json!({ "price": price })).unwrap());
    let (pay, end) = t.finish([0; 32]);
    assert_eq!(pay.into_iter().map(text).collect::<Vec<_>>(), ["15.5", "20", "24.5", "20"]);
    assert!(said[2].over && !said[1].over && !format!("{said:?}").contains("price"));
    assert_eq!(end, Say::all(json!({ "type": "given", "seat": 2, "price": "4.5" })));
}

#[test]
fn what_is_no_price_changes_nothing() {
    let mut t = Tender::open(&json!({ "job": "Paint the hall" }), 3, 200_000_000).unwrap();
    assert!([(0, "5"), (1, "0"), (1, "20.0000001")].iter().all(|(seat, price)| t.on_message(*seat, &json!({ "price": price })).is_err()));
    assert_eq!(t.finish([0; 32]).0, [200_000_000; 3]); // nobody asked a price: everybody gets the stake back
}
