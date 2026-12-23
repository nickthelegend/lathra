//! Rock paper scissors: a whole private app. Nobody can wait for the other's hand, because the other's hand is never shown early.
use crate::app::{json, App, Say, Value};

const HANDS: [&str; 3] = ["rock", "paper", "scissors"];

pub struct Rps {
    hands: [Option<usize>; 2],
    stake: i128,
}

impl App for Rps {
    fn open(_params: &Value, players: usize, stake: i128) -> Result<Self, String> {
        if players != 2 {
            return Err("rock paper scissors is for two".into());
        }
        Ok(Rps { hands: [None; 2], stake })
    }

    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        let hand = HANDS.iter().position(|h| msg["hand"] == *h).ok_or("play rock, paper or scissors")?;
        if self.hands[from].is_some() {
            return Err("one hand each".into());
        }
        self.hands[from] = Some(hand);
        let say = Say::all(json!({ "type": "played", "seat": from }));
        Ok(if self.hands.iter().all(Option::is_some) { say.done() } else { say })
    }

    fn finish(&mut self, _randomness: [u8; 32]) -> (Vec<i128>, Say) {
        let winner = match self.hands {
            [Some(a), Some(b)] if a != b => Some(if (a + 3 - b) % 3 == 1 { 0 } else { 1 }),
            [Some(_), None] => Some(0),
            [None, Some(_)] => Some(1),
            _ => None,
        };
        let pay = [0, 1].map(|seat| winner.map_or(self.stake, |w| if w == seat { 2 * self.stake } else { 0 }));
        let hands = self.hands.map(|h| h.map(|h| HANDS[h]));
        (pay.to_vec(), Say::all(json!({ "type": "shown", "hands": hands, "winner": winner })))
    }
}
