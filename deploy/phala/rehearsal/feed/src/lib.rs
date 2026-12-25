//! A SEP-40 price feed for the rehearsal's private network, where Reflector does
//! not exist. run.ts copies Reflector's real testnet price into it. Never deployed
//! to a public network: hub.ts adds this crate to a temporary copy of contracts/.
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, vec, Address, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contract]
pub struct Feed;

#[contractimpl]
impl Feed {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&symbol_short!("admin"), &admin);
    }
    pub fn set(env: Env, asset: Asset, price: i128, timestamp: u64) {
        let admin: Address = env.storage().instance().get(&symbol_short!("admin")).unwrap();
        admin.require_auth();
        let p = PriceData { price, timestamp };
        env.storage().persistent().set(&(asset.clone(), timestamp), &p);
        env.storage().persistent().set(&asset, &p);
    }
    pub fn decimals(_env: Env) -> u32 {
        14
    }
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        env.storage().persistent().get(&asset)
    }
    /// It only knows the price it was given last.
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let _ = records;
        Self::lastprice(env.clone(), asset).map(|p| vec![&env, p])
    }
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        env.storage().persistent().get(&(asset, timestamp))
    }
}
