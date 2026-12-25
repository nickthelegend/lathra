//! Private perpetuals: XLM-PERP margined in USDC, run inside the TD.
//!
//! - Orders arrive sealed to the enclave's order key (keys::open_order) and
//!   are only ever plaintext inside the TD.
//! - Every BATCH the engine reads the oracle mark (Reflector XLM/USD), checks
//!   each resting order's margin on the encrypted account, clears all crossing
//!   orders at ONE uniform price (frequent batch auction), and rations the
//!   oversubscribed side in an order fixed by a verified drand round, so no
//!   one (the sequencer included) can pick who fills first.
//! - Funding moves cash from longs to shorts (or back) when the batch price is
//!   above (below) the oracle. Liquidations run against the oracle mark and
//!   are published with the oracle timestamp used.
//! - Accounts are FHE ciphertexts (fhe.rs, EXPERIMENTAL), or plain numbers in
//!   the practice venue (accounts.rs).
//!
//! Public per batch: oracle price and timestamp, drand round, whether it
//! cleared and at what price, which traders were liquidated. Never public
//! before settlement: sizes, sides, leverage, limit prices, positions.
//!
//! Zero-sum by construction: every fill has an equal and opposite fill at the
//! same price, funding is rate * position summed over positions that sum to
//! zero, liquidations close against opposite positions at the mark. So the sum
//! of equities always equals the sum of deposits, and settle pays it out.
use serde::{Deserialize, Serialize};

use crate::{
    accounts::{Account, AccountView, Engine},
    digest::{sha256, Mark},
    watch,
};

pub const MAX_LEVERAGE: u8 = 10;
pub const MAX_ORDER_XLM: u32 = 50_000;
/// 1,000 USD for one XLM: size times price stays far inside an i64.
pub const MAX_LIMIT: i64 = 1_000_000_000;
/// So many of a trader's orders wait at a time: with more, their account would not fit one answer (`keys::ANSWER`).
pub const MAX_WAITING: usize = 8;
/// Maintenance margin 1/20 = 5% of notional.
pub const MM_DIVISOR: i64 = 20;
/// Funding per batch is capped at mark / 2000 (0.05%) per XLM.
pub const FUNDING_CAP_DIVISOR: i64 = 2000;
/// Funding is 1/8 of the batch price's premium over the oracle.
pub const FUNDING_DAMPING: i64 = 8;
/// USDC (SAC, 7 decimals) stroops per micro-USD.
pub const STROOPS_PER_MICRO: i128 = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Long,
    Short,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Market,
    Limit,
}

/// What a trader seals to the enclave.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Order {
    pub side: Side,
    pub kind: Kind,
    /// whole XLM
    pub size: u32,
    /// micro-USD per XLM, limit orders only
    #[serde(default)]
    pub limit: Option<i64>,
    pub leverage: u8,
}

impl Order {
    pub fn validate(&self) -> Result<(), String> {
        if self.size == 0 || self.size > MAX_ORDER_XLM {
            return Err(format!("size must be 1..={MAX_ORDER_XLM} XLM"));
        }
        if self.leverage == 0 || self.leverage > MAX_LEVERAGE {
            return Err(format!("leverage must be 1..={MAX_LEVERAGE}"));
        }
        match (self.kind, self.limit) {
            (Kind::Limit, Some(p)) if (1..=MAX_LIMIT).contains(&p) => Ok(()),
            (Kind::Limit, _) => Err("a limit order needs a positive limit price (micro-USD), up to 1,000 USD".into()),
            (Kind::Market, None) => Ok(()),
            (Kind::Market, Some(_)) => Err("a market order has no limit price".into()),
        }
    }

    fn signed(&self, size: i64) -> i64 {
        match self.side {
            Side::Long => size,
            Side::Short => -size,
        }
    }

    /// Would this order trade at `price`?
    fn accepts(&self, price: i64) -> bool {
        match (self.kind, self.side, self.limit) {
            (Kind::Market, _, _) => true,
            (Kind::Limit, Side::Long, Some(l)) => l >= price,
            (Kind::Limit, Side::Short, Some(l)) => l <= price,
            _ => false,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Resting {
    pub id: u64,
    pub trader: usize,
    pub order: Order,
    pub remaining: u32,
}

/// Sent to one trader only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum Private {
    Fill { order: u64, batch: u64, side: Side, size: u32, price: i64 },
    Rejected { order: u64, batch: u64, reason: String },
    Expired { order: u64, batch: u64, unfilled: u32 },
    Liquidated { batch: u64, size: i64, mark: i64 },
    Deleveraged { batch: u64, size: i64, mark: i64 },
}

/// Published after every batch.
#[derive(Debug, Clone, Serialize)]
pub struct BatchRecord {
    pub batch: u64,
    pub mark: Mark,
    /// the oracle mark in micro-USD per XLM
    pub mark_micro: i64,
    pub drand_round: u64,
    pub cleared: bool,
    pub clearing_price: Option<i64>,
    /// micro-USD per XLM paid by longs to shorts this batch (negative: shorts pay)
    pub funding_rate: i64,
    /// indices of traders liquidated this batch
    pub liquidated: Vec<usize>,
    pub state_root: String,
}

#[derive(Clone)]
pub struct Market {
    pub id: String,
    pub session_id: u64,
    pub traders: Vec<String>,
    /// USDC stroops each trader deposited
    pub stake: i128,
    pub accounts: Vec<Account>,
    pub resting: Vec<Resting>,
    pub batches: Vec<BatchRecord>,
    pub private: Vec<Vec<Private>>,
    next_order: u64,
    transcript: [u8; 32],
}

/// Reflector stores prices with `decimals` decimals; the engine uses micro-USD.
pub fn price_to_micro(price: i128, decimals: u32) -> i64 {
    if decimals >= 6 {
        (price / 10i128.pow(decimals - 6)) as i64
    } else {
        (price * 10i128.pow(6 - decimals)) as i64
    }
}

/// The uniform clearing price and volume of a batch, or None if nothing crosses.
/// Candidate prices are every limit plus the oracle mark; the winner maximises
/// matched volume, then sits closest to the mark, then is the lower price.
pub fn clear(orders: &[(&Order, u32)], mark: i64) -> Option<(i64, u64)> {
    let mut candidates: Vec<i64> = orders.iter().filter_map(|(o, _)| o.limit).collect();
    candidates.push(mark);
    candidates.sort_unstable();
    candidates.dedup();
    let mut best: Option<(i64, u64)> = None;
    for &p in &candidates {
        let demand: u64 = orders
            .iter()
            .filter(|(o, _)| o.side == Side::Long && o.accepts(p))
            .map(|(_, r)| *r as u64)
            .sum();
        let supply: u64 = orders
            .iter()
            .filter(|(o, _)| o.side == Side::Short && o.accepts(p))
            .map(|(_, r)| *r as u64)
            .sum();
        let v = demand.min(supply);
        if v == 0 {
            continue;
        }
        let better = match best {
            None => true,
            Some((bp, bv)) => v > bv || (v == bv && (p - mark).abs() < (bp - mark).abs()),
        };
        if better {
            best = Some((p, v));
        }
    }
    best
}

/// The order a batch fills one side in: better limit first, then a key from
/// the verified drand randomness, so ties are broken by the beacon.
fn priority_key(randomness: &[u8; 32], order_id: u64) -> [u8; 32] {
    sha256(&[b"lathra/perps/priority/v1", randomness, &order_id.to_be_bytes()])
}

/// Fills `volume` on one side at `price`: better limit first (market orders
/// are best), then the drand-derived key. Returns (index into `book`, size).
pub fn allocate(book: &[Resting], side: Side, price: i64, volume: u64, randomness: &[u8; 32]) -> Vec<(usize, u32)> {
    let mut eligible: Vec<usize> = (0..book.len())
        .filter(|&i| book[i].order.side == side && book[i].remaining > 0 && book[i].order.accepts(price))
        .collect();
    let best = if side == Side::Long { i64::MAX } else { 0 };
    eligible.sort_by(|&a, &b| {
        let (ra, rb) = (&book[a], &book[b]);
        let la = ra.order.limit.unwrap_or(best);
        let lb = rb.order.limit.unwrap_or(best);
        let by_limit = if side == Side::Long { lb.cmp(&la) } else { la.cmp(&lb) };
        by_limit.then_with(|| priority_key(randomness, ra.id).cmp(&priority_key(randomness, rb.id)))
    });
    let mut left = volume;
    let mut out = Vec::new();
    for i in eligible {
        if left == 0 {
            break;
        }
        let take = (book[i].remaining as u64).min(left) as u32;
        left -= take as u64;
        out.push((i, take));
    }
    out
}

impl Market {
    pub fn new(fhe: &Engine, id: String, session_id: u64, traders: Vec<String>, stake: i128) -> Self {
        assert!(stake > 0 && stake % STROOPS_PER_MICRO == 0, "stake must be a positive multiple of 10 stroops");
        let cash = (stake / STROOPS_PER_MICRO) as i64;
        let n = traders.len();
        Market {
            id,
            session_id,
            accounts: (0..n).map(|_| Account::open(fhe, cash)).collect(),
            traders,
            stake,
            resting: Vec::new(),
            batches: Vec::new(),
            private: vec![Vec::new(); n],
            next_order: 1,
            transcript: [0u8; 32],
        }
    }

    pub fn trader_index(&self, address: &str) -> Option<usize> {
        self.traders.iter().position(|t| t == address)
    }

    /// Queues a decrypted order for the next batch.
    pub fn submit(&mut self, trader: usize, order: Order) -> Result<u64, String> {
        order.validate()?;
        if trader >= self.traders.len() {
            return Err("not a trader of this market".into());
        }
        if self.open_orders(trader).len() >= MAX_WAITING {
            return Err(format!("{MAX_WAITING} of your orders wait already: cancel one first"));
        }
        let id = self.next_order;
        self.next_order += 1;
        self.resting.push(Resting {
            id,
            trader,
            remaining: order.size,
            order,
        });
        Ok(id)
    }

    pub fn cancel(&mut self, trader: usize, order: u64) -> bool {
        let before = self.resting.len();
        self.resting.retain(|r| !(r.id == order && r.trader == trader));
        self.resting.len() != before
    }

    pub fn open_orders(&self, trader: usize) -> Vec<&Resting> {
        self.resting.iter().filter(|r| r.trader == trader).collect()
    }

    pub fn view(&self, fhe: &Engine, trader: usize) -> AccountView {
        self.accounts[trader].view(fhe)
    }

    /// Runs one batch. `fhe.activate()` must have run on this thread.
    pub fn run_batch(&mut self, fhe: &Engine, mark: Mark, mark_micro: i64, drand_round: u64, randomness: [u8; 32]) -> BatchRecord {
        let batch = self.batches.len() as u64 + 1;

        // 1. margin: each resting order must fit the account at the oracle mark
        let mut kept = Vec::with_capacity(self.resting.len());
        for r in std::mem::take(&mut self.resting) {
            let delta = r.order.signed(r.remaining as i64);
            let ok = watch::ask(r.trader, "margin", || {
                fhe.decrypt_bool(&self.accounts[r.trader].can_hold(delta, mark_micro, r.order.leverage as i64))
            });
            if ok {
                kept.push(r);
            } else {
                self.private[r.trader].push(Private::Rejected {
                    order: r.id,
                    batch,
                    reason: format!("insufficient margin for {} XLM at {}x", r.remaining, r.order.leverage),
                });
            }
        }
        self.resting = kept;

        // 2. uniform-price clearing
        let book: Vec<(&Order, u32)> = self.resting.iter().map(|r| (&r.order, r.remaining)).collect();
        let cleared = clear(&book, mark_micro);
        if let Some((price, volume)) = cleared {
            for side in [Side::Long, Side::Short] {
                for (i, take) in allocate(&self.resting, side, price, volume, &randomness) {
                    let r = &mut self.resting[i];
                    r.remaining -= take;
                    watch::step(r.trader, "fill", || self.accounts[r.trader].fill(r.order.signed(take as i64), price));
                    self.private[r.trader].push(Private::Fill {
                        order: r.id,
                        batch,
                        side,
                        size: take,
                        price,
                    });
                }
            }
        }
        // market orders are immediate-or-cancel; filled orders leave the book
        let mut kept = Vec::with_capacity(self.resting.len());
        for r in std::mem::take(&mut self.resting) {
            if r.remaining == 0 {
                continue;
            }
            if r.order.kind == Kind::Market {
                self.private[r.trader].push(Private::Expired {
                    order: r.id,
                    batch,
                    unfilled: r.remaining,
                });
                continue;
            }
            kept.push(r);
        }
        self.resting = kept;

        // 3. funding toward the oracle
        let funding_rate = match cleared {
            Some((price, _)) => {
                let cap = (mark_micro / FUNDING_CAP_DIVISOR).max(1);
                ((price - mark_micro) / FUNDING_DAMPING).clamp(-cap, cap)
            }
            None => 0,
        };
        if funding_rate != 0 {
            for (t, a) in self.accounts.iter_mut().enumerate() {
                watch::step(t, "funding", || a.fund(funding_rate));
            }
        }

        // 4. liquidations against the oracle mark
        let mut liquidated = Vec::new();
        for t in 0..self.accounts.len() {
            if !watch::ask(t, "closing", || fhe.decrypt_bool(&self.accounts[t].below_maintenance(mark_micro, MM_DIVISOR))) {
                continue;
            }
            let size = fhe.decrypt(&self.accounts[t].pos);
            watch::opened(t, "position");
            if size == 0 {
                continue;
            }
            self.accounts[t].fill(-size, mark_micro);
            self.private[t].push(Private::Liquidated {
                batch,
                size,
                mark: mark_micro,
            });
            liquidated.push(t);
            // auto-deleverage the opposite side at the mark, in beacon order
            (0..self.accounts.len()).filter(|&o| o != t).for_each(|o| watch::opened(o, "position"));
            let mut others: Vec<(usize, i64)> = (0..self.accounts.len())
                .filter(|&o| o != t)
                .map(|o| (o, fhe.decrypt(&self.accounts[o].pos)))
                .filter(|&(_, p)| p.signum() == -size.signum())
                .collect();
            others.sort_by_key(|&(o, _)| priority_key(&randomness, u64::MAX - o as u64));
            let mut left = size.abs();
            for (o, p) in others {
                if left == 0 {
                    break;
                }
                let k = p.abs().min(left);
                left -= k;
                let signed = if p > 0 { -k } else { k };
                self.accounts[o].fill(signed, mark_micro);
                self.private[o].push(Private::Deleveraged {
                    batch,
                    size: signed,
                    mark: mark_micro,
                });
            }
            debug_assert_eq!(left, 0, "positions sum to zero, so the opposite side covers it");
            // the liquidated trader's resting orders are cancelled
            self.resting.retain(|r| r.trader != t);
        }

        let mut rec = BatchRecord {
            batch,
            mark,
            mark_micro,
            drand_round,
            cleared: cleared.is_some(),
            clearing_price: cleared.map(|c| c.0),
            funding_rate,
            liquidated,
            state_root: String::new(),
        };
        let rec_bytes = serde_json::to_vec(&rec).expect("serialises");
        self.transcript = sha256(&[&self.transcript, &rec_bytes]);
        rec.state_root = hex::encode(self.state_root());
        self.batches.push(rec.clone());
        rec
    }

    /// sha256("lathra/perps/state/v1" || session || batches || transcript || each account's ciphertext digest).
    pub fn state_root(&self) -> [u8; 32] {
        let mut parts: Vec<Vec<u8>> = vec![
            b"lathra/perps/state/v1".to_vec(),
            self.session_id.to_be_bytes().to_vec(),
            (self.batches.len() as u64).to_be_bytes().to_vec(),
            self.transcript.to_vec(),
        ];
        for a in &self.accounts {
            parts.push(a.digest().to_vec());
        }
        let refs: Vec<&[u8]> = parts.iter().map(|p| p.as_slice()).collect();
        sha256(&refs)
    }

    /// Final equities at `mark_micro` (decrypted inside the TD) turned into
    /// USDC payouts that sum to exactly traders * stake.
    pub fn payouts(&self, fhe: &Engine, mark_micro: i64) -> Vec<i128> {
        let equities: Vec<i64> = self.accounts.iter().enumerate().map(|(t, a)| watch::step(t, "equity", || fhe.decrypt(&a.equity(mark_micro)))).collect();
        (0..equities.len()).for_each(|t| watch::opened(t, "payout"));
        payouts_from_equities(&equities, self.stake)
    }
}

/// Clamps negative equity to zero and takes the shortfall from the gains of
/// accounts above their stake (pro rata, remainder from the largest gain), so
/// payouts sum to exactly n * stake.
pub fn payouts_from_equities(equities: &[i64], stake: i128) -> Vec<i128> {
    let stake_micro = (stake / STROOPS_PER_MICRO) as i64;
    let total: i64 = equities.iter().sum();
    assert_eq!(total, stake_micro * equities.len() as i64, "equities are zero-sum");
    let mut pay: Vec<i64> = equities.iter().map(|&e| e.max(0)).collect();
    let deficit: i64 = equities.iter().filter(|&&e| e < 0).map(|e| -e).sum();
    if deficit > 0 {
        let gains: Vec<i64> = pay.iter().map(|&p| (p - stake_micro).max(0)).collect();
        let total_gain: i64 = gains.iter().sum();
        let mut taken = 0i64;
        for (p, g) in pay.iter_mut().zip(&gains) {
            let cut = (*g as i128 * deficit as i128 / total_gain as i128) as i64;
            *p -= cut;
            taken += cut;
        }
        let largest = (0..gains.len()).max_by_key(|&i| (gains[i], std::cmp::Reverse(i))).unwrap();
        pay[largest] -= deficit - taken;
    }
    pay.iter().map(|&p| p as i128 * STROOPS_PER_MICRO).collect()
}
