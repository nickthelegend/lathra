//! Accounts in the clear (see `accounts.rs`). Same interface and same
//! arithmetic as `fhe.rs`. Private only as far as the process's memory is: in
//! the TDX image yes, on an ordinary computer not from whoever runs it.
use std::time::Duration;

use crate::{accounts::AccountView, digest::sha256};

pub struct PlainEngine {
    pub keygen_time: Duration,
}

impl PlainEngine {
    pub const SCHEME: &str = "none: accounts are plain numbers in this process";

    pub fn generate() -> Self {
        PlainEngine { keygen_time: Duration::ZERO }
    }
    pub fn activate(&self) {}
    pub fn decrypt(&self, v: &i64) -> i64 {
        *v
    }
    pub fn decrypt_bool(&self, v: &bool) -> bool {
        *v
    }
}

#[derive(Clone)]
pub struct Account {
    pub pos: i64,
    pub cost: i64,
    pub cash: i64,
    /// Mixed into `digest`: the state root is public, and an unblinded hash of
    /// three small numbers could be searched back to the position.
    blind: [u8; 32],
}

impl Account {
    pub fn open(_: &PlainEngine, cash: i64) -> Self {
        Account { pos: 0, cost: 0, cash, blind: rand::random() }
    }
    pub fn fill(&mut self, size: i64, price: i64) {
        self.pos += size;
        self.cost += size * price;
        self.blind = rand::random();
    }
    pub fn fund(&mut self, rate: i64) {
        if rate != 0 {
            self.cash -= self.pos * rate;
            self.blind = rand::random();
        }
    }
    pub fn equity(&self, mark: i64) -> i64 {
        self.cash + self.pos * mark - self.cost
    }
    pub fn can_hold(&self, delta: i64, mark: i64, leverage: i64) -> bool {
        self.equity(mark) * leverage >= (self.pos + delta).abs() * mark
    }
    pub fn below_maintenance(&self, mark: i64, mm_divisor: i64) -> bool {
        self.equity(mark) * mm_divisor < self.pos.abs() * mark
    }
    pub fn digest(&self) -> [u8; 32] {
        sha256(&[&self.blind, &self.pos.to_be_bytes(), &self.cost.to_be_bytes(), &self.cash.to_be_bytes()])
    }
    pub fn view(&self, _: &PlainEngine) -> AccountView {
        AccountView { position: self.pos, cost: self.cost, cash: self.cash }
    }
}
