//! Private perps as an app: the rules are in `crate::perps`, this file lets a session drive them. The one app here that uses the clock
//! and the price: every batch matches the orders that wait at one price (`on_tick`), and the last price settles the round.
use std::{sync::Arc, time::Duration};

use crate::{
    accounts::{shared, Engine},
    app::{json, App, Say, Tick, Value},
    perps::{clear, Kind, Market, Order, STROOPS_PER_MICRO},
    watch,
};

#[derive(Clone)]
pub struct Perps {
    accounts: Arc<Engine>,
    players: usize,
    stake: i128,
    market: Option<Market>,
    /// private events already told, per trader
    told: Vec<usize>,
    last_price: Option<i64>,
    /// the id of the last order taken
    pub(crate) last_order: u64,
}

impl Perps {
    pub(crate) fn market(&self) -> Option<&Market> {
        self.market.as_ref()
    }

    /// Would a match now change nothing? No two orders meet, none waits for an answer, and the price is the last match's. On encrypted
    /// accounts even such a match takes its time, and whoever orders meanwhile waits for it.
    pub(crate) fn idle(&self, price: i64) -> bool {
        self.market.as_ref().is_some_and(|m| {
            let book: Vec<(&Order, u32)> = m.resting.iter().map(|r| (&r.order, r.remaining)).collect();
            book.iter().all(|(o, _)| o.kind == Kind::Limit) && clear(&book, price).is_none() && m.batches.last().is_none_or(|b| b.mark_micro == price)
        })
    }

    /// A trader's own account, for them alone, plus their new private events.
    fn account(&mut self, t: usize) -> Say {
        let Some(m) = self.market.as_ref() else { return Say::nothing() };
        self.accounts.activate();
        let v = m.view(&self.accounts, t);
        watch::opened(t, "account");
        // one batch makes at most 22 events for a trader; who comes back is told the last ones, and how many there were before
        let from = self.told[t].max(m.private[t].len().saturating_sub(24));
        let msg = json!({
            "type": "account",
            "position": v.position,
            "cost": v.cost,
            "cash": v.cash,
            "equity": self.last_price.map(|p| v.equity(p)),
            "markMicro": self.last_price,
            "openOrders": m.open_orders(t),
            "events": m.private[t][from..],
            "earlier": from,
        });
        self.told[t] = m.private[t].len();
        Say::to(t, msg)
    }

    fn every_account(&mut self, mut say: Say) -> Say {
        for t in 0..self.players {
            say.messages.extend(self.account(t).messages);
        }
        say
    }
}

impl App for Perps {
    fn open(_params: &Value, players: usize, stake: i128) -> Result<Self, String> {
        if stake % STROOPS_PER_MICRO != 0 {
            return Err("stake must be a positive multiple of 10 stroops".into());
        }
        Ok(Perps {
            accounts: shared(),
            players,
            stake,
            market: None,
            told: vec![0; players],
            last_price: None,
            last_order: 0,
        })
    }

    fn on_start(&mut self, session: u64) -> Say {
        self.accounts.activate();
        self.market = Some(Market::new(&self.accounts, String::new(), session, (0..self.players).map(|i| format!("seat {i}")).collect(), self.stake));
        watch::accounts("start", &self.market.as_ref().unwrap().accounts);
        self.every_account(Say::nothing())
    }

    /// `{ "order": { side, kind, size, limit, leverage } }` or `{ "cancel": id }`.
    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
        let m = self.market.as_mut().ok_or("not yet")?;
        if let Some(id) = msg["cancel"].as_u64() {
            let ok = m.cancel(from, id);
            return Ok(Say::to(from, json!({ "type": "cancelled", "order": id, "ok": ok })));
        }
        let order: Order = serde_json::from_value(msg["order"].clone()).map_err(|x| format!("not an order: {x}"))?;
        self.last_order = m.submit(from, order)?;
        // the id only: the order's terms stay in here
        Ok(Say::to(from, json!({ "type": "accepted", "order": self.last_order })))
    }

    fn every(&self) -> Option<Duration> {
        Some(Duration::from_secs(6))
    }

    fn on_tick(&mut self, t: &Tick) -> Say {
        self.accounts.activate();
        self.last_price = Some(t.price);
        let Some(m) = self.market.as_mut().filter(|_| !t.last) else { return Say::nothing() };
        watch::accounts("before", &m.accounts);
        let batch = m.run_batch(&self.accounts, t.mark, t.price, t.drand_round, t.randomness);
        watch::accounts("after", &m.accounts);
        self.every_account(Say::all(json!({ "type": "batch", "batch": batch })))
    }

    fn on_join(&mut self, player: usize) -> Option<Say> {
        self.told[player] = 0;
        Some(self.account(player))
    }

    fn finish(&mut self, _randomness: [u8; 32]) -> (Vec<i128>, Say) {
        self.accounts.activate();
        let pay = match (&self.market, self.last_price) {
            (Some(m), Some(price)) => m.payouts(&self.accounts, price),
            _ => vec![self.stake; self.players],
        };
        (pay, Say::nothing())
    }

    fn state_root(&self) -> Option<[u8; 32]> {
        self.market.as_ref().map(Market::state_root)
    }
    fn as_perps(&self) -> Option<&Perps> {
        Some(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_match_that_changes_nothing_is_idle() {
        let mut p = Perps::open(&Value::Null, 2, 1_000_000_000).unwrap();
        p.on_start(7);
        let say = |p: &mut Perps, seat, order| p.on_message(seat, &json!({ "order": order })).map(|_| ()).unwrap();
        assert!(p.idle(120_000), "nobody ordered");
        say(&mut p, 1, json!({ "side": "short", "kind": "limit", "size": 100, "limit": 121_000, "leverage": 5 }));
        assert!(p.idle(120_000), "one side only");
        say(&mut p, 0, json!({ "side": "long", "kind": "limit", "size": 100, "limit": 119_000, "leverage": 5 }));
        assert!(p.idle(120_000), "they don't meet");
        say(&mut p, 0, json!({ "side": "long", "kind": "limit", "size": 50, "limit": 121_000, "leverage": 5 }));
        assert!(!p.idle(120_000), "now they do");
        let tick = |price| Tick { mark: Default::default(), price, drand_round: 1, randomness: [0; 32], last: false };
        p.on_tick(&tick(120_000));
        assert!(p.market().unwrap().batches[0].cleared);
        assert!(p.idle(120_000), "the rest waits as it did");
        assert!(!p.idle(120_500), "a new price may close somebody's position");
        say(&mut p, 0, json!({ "side": "long", "kind": "market", "size": 5, "leverage": 5 }));
        assert!(!p.idle(120_000), "a market order is answered by the next match");
    }
}
