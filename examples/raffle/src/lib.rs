//! A raffle nobody runs. Everybody pays the same for a ticket, Lathra VRF picks
//! one, its owner gets the pot. If no number comes, every ticket is paid back.
//! Anybody may send every call but `buy`, which the buyer signs.
//!
//!   open -> buy, buy, ... -> closes_at -> draw -> (the VRF: prove, finish) -> pay
//!
//! `refund` opens in two cases only: an hour after closes_at if there is no proof
//! yet, or a day after the drand round if the winner has not been paid. While a
//! number can be known, a loser must not be able to call the raffle off.
#![no_std]
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, Address,
    BytesN, Env,
};

/// What a contract needs of Lathra VRF.
#[contractclient(name = "VrfClient")]
pub trait Vrf {
    fn draw(env: Env, caller: Address, seed: BytesN<32>) -> BytesN<32>;
    fn round_at(env: Env, id: BytesN<32>) -> Option<u64>;
    fn number(env: Env, id: BytesN<32>, min: u64, max: u64) -> u64;
}

pub const PROOF_WITHIN: u64 = 3_600;
pub const PAY_WITHIN: u64 = 86_400;
/// Sales end within 30 days, so nobody's money waits longer.
pub const LONGEST: u64 = 30 * 86_400;
const KEEP_LEDGERS: u32 = 35 * 17_280;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyOpen = 1,
    UnknownRaffle = 2,
    BadTerms = 3,
    SalesOver = 4,
    StillSelling = 5,
    NoTickets = 6,
    AlreadyDrawn = 7,
    NotDrawn = 8,
    /// Paid out, or being refunded.
    Over = 9,
    RefundNotOpen = 10,
    /// No such ticket, or it was paid back.
    UnknownTicket = 11,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    Open,
    Paid,
    /// For good: from the first refund on, no number can pay a winner any more.
    Refunding,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Raffle {
    pub price: i128,
    pub closes_at: u64,
    pub tickets: u64,
    pub draw: Option<BytesN<32>>,
    pub status: Status,
}

#[contracttype]
enum Key {
    Vrf,
    Token,
    Raffle(BytesN<32>),
    Ticket(BytesN<32>, u64),
}

#[contractevent]
pub struct Won {
    #[topic]
    pub raffle: BytesN<32>,
    pub winner: Address,
    pub ticket: u64,
    pub pot: i128,
}

#[contract]
pub struct Raffles;

fn save(env: &Env, id: &BytesN<32>, raffle: &Raffle) {
    let key = Key::Raffle(id.clone());
    env.storage().persistent().set(&key, raffle);
    env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS, KEEP_LEDGERS);
    env.storage().instance().extend_ttl(KEEP_LEDGERS / 2, KEEP_LEDGERS);
}

fn vrf(env: &Env) -> VrfClient<'_> {
    VrfClient::new(env, &env.storage().instance().get(&Key::Vrf).unwrap())
}

fn token(env: &Env) -> TokenClient<'_> {
    TokenClient::new(env, &env.storage().instance().get(&Key::Token).unwrap())
}

#[contractimpl]
impl Raffles {
    /// `token` is a Stellar asset contract, like XLM's: it takes no fee and calls nobody back.
    pub fn __constructor(env: Env, vrf: Address, token: Address) {
        env.storage().instance().set(&Key::Vrf, &vrf);
        env.storage().instance().set(&Key::Token, &token);
    }

    pub fn open(env: Env, id: BytesN<32>, price: i128, closes_at: u64) -> Result<(), Error> {
        let now = env.ledger().timestamp();
        if env.storage().persistent().has(&Key::Raffle(id.clone())) {
            return Err(Error::AlreadyOpen);
        }
        if price <= 0 || closes_at <= now || closes_at > now + LONGEST {
            return Err(Error::BadTerms);
        }
        save(&env, &id, &Raffle { price, closes_at, tickets: 0, draw: None, status: Status::Open });
        Ok(())
    }

    /// Returns the ticket's number.
    pub fn buy(env: Env, id: BytesN<32>, buyer: Address) -> Result<u64, Error> {
        buyer.require_auth();
        let mut raffle = Self::raffle(env.clone(), id.clone())?;
        if env.ledger().timestamp() >= raffle.closes_at {
            return Err(Error::SalesOver);
        }
        let (ticket, key) = (raffle.tickets, Key::Ticket(id.clone(), raffle.tickets));
        env.storage().persistent().set(&key, &buyer);
        env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS, KEEP_LEDGERS);
        raffle.tickets += 1;
        save(&env, &id, &raffle);
        token(&env).transfer(&buyer, &env.current_contract_address(), &raffle.price);
        Ok(ticket)
    }

    /// Sales are over, so the bets are fixed. The seed is the raffle's own id: one raffle, one draw.
    pub fn draw(env: Env, id: BytesN<32>) -> Result<BytesN<32>, Error> {
        let mut raffle = Self::playing(&env, &id)?;
        if env.ledger().timestamp() < raffle.closes_at {
            return Err(Error::StillSelling);
        }
        if raffle.tickets == 0 {
            return Err(Error::NoTickets);
        }
        if raffle.draw.is_some() {
            return Err(Error::AlreadyDrawn);
        }
        let draw = vrf(&env).draw(&env.current_contract_address(), &id);
        raffle.draw = Some(draw.clone());
        save(&env, &id, &raffle);
        Ok(draw)
    }

    /// Pays the pot to the owner of the ticket the finished number names.
    pub fn pay(env: Env, id: BytesN<32>) -> Result<Address, Error> {
        let mut raffle = Self::playing(&env, &id)?;
        let draw = raffle.draw.clone().ok_or(Error::NotDrawn)?;
        let ticket = vrf(&env).number(&draw, &0, &(raffle.tickets - 1));
        let winner: Address = env.storage().persistent().get(&Key::Ticket(id.clone(), ticket)).unwrap();
        let pot = raffle.price * raffle.tickets as i128;
        raffle.status = Status::Paid;
        save(&env, &id, &raffle);
        token(&env).transfer(&env.current_contract_address(), &winner, &pot);
        Won { raffle: id, winner: winner.clone(), ticket, pot }.publish(&env);
        Ok(winner)
    }

    /// Pays one ticket back to its owner. The first refund ends the raffle.
    pub fn refund(env: Env, id: BytesN<32>, ticket: u64) -> Result<(), Error> {
        let mut raffle = Self::raffle(env.clone(), id.clone())?;
        match raffle.status {
            Status::Paid => return Err(Error::Over),
            Status::Refunding => {}
            Status::Open => {
                let deadline = match raffle.draw.as_ref().and_then(|draw| vrf(&env).round_at(draw)) {
                    Some(round_at) => round_at + PAY_WITHIN,
                    None => raffle.closes_at + PROOF_WITHIN,
                };
                if env.ledger().timestamp() <= deadline {
                    return Err(Error::RefundNotOpen);
                }
            }
        }
        let key = Key::Ticket(id.clone(), ticket);
        let owner: Address = env.storage().persistent().get(&key).ok_or(Error::UnknownTicket)?;
        env.storage().persistent().remove(&key);
        raffle.status = Status::Refunding;
        save(&env, &id, &raffle);
        token(&env).transfer(&env.current_contract_address(), &owner, &raffle.price);
        Ok(())
    }

    pub fn raffle(env: Env, id: BytesN<32>) -> Result<Raffle, Error> {
        env.storage().persistent().get(&Key::Raffle(id)).ok_or(Error::UnknownRaffle)
    }

    pub fn owner(env: Env, id: BytesN<32>, ticket: u64) -> Option<Address> {
        env.storage().persistent().get(&Key::Ticket(id, ticket))
    }
}

impl Raffles {
    fn playing(env: &Env, id: &BytesN<32>) -> Result<Raffle, Error> {
        let raffle = Self::raffle(env.clone(), id.clone())?;
        if raffle.status == Status::Open { Ok(raffle) } else { Err(Error::Over) }
    }
}

#[cfg(test)]
mod test;
