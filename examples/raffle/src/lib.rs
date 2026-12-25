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
    BytesN, Env, Vec,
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
/// Sales end within 30 days. Money can wait a day longer: a winner has that long to be paid.
pub const LONGEST: u64 = 30 * 86_400;
/// Tickets of one raffle. Their owners are one entry of 44 bytes each, which every `buy` writes anew.
pub const MOST: u32 = 100;
const DAY_LEDGERS: u32 = 17_280;
/// Whose name is on a ticket that isn't sold. As long as any owner's.
const NOBODY: &str = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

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
    SoldOut = 12,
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
    /// so many tickets are for sale
    pub most: u32,
    pub closes_at: u64,
    /// sold so far
    pub tickets: u32,
    pub draw: Option<BytesN<32>>,
    pub status: Status,
}

#[contracttype]
enum Key {
    Vrf,
    Token,
    Raffle(BytesN<32>),
    /// By ticket, the owners. One entry, and always as long as on the first day: two people who buy in the same ledger name the same
    /// entries and the same number of bytes, whoever comes first. A paid back ticket has this contract's own name.
    Owners(BytesN<32>),
}

#[contractevent]
pub struct Won {
    #[topic]
    pub raffle: BytesN<32>,
    pub winner: Address,
    pub ticket: u32,
    pub pot: i128,
}

#[contract]
pub struct Raffles;

fn save(env: &Env, id: &BytesN<32>, raffle: &Raffle) {
    env.storage().persistent().set(&Key::Raffle(id.clone()), raffle);
}

/// The entries live until everything can be over, and five days longer. `open` pays for that. `buy` looks again, and pays only if the
/// ledgers came faster than one in five seconds. Whatever is left behind longer is archived, not lost: Stellar brings it back when it is used.
fn keep(env: &Env, id: &BytesN<32>, raffle: &Raffle) {
    let ledgers = ((raffle.closes_at - env.ledger().timestamp() + PAY_WITHIN) / 5) as u32 + 5 * DAY_LEDGERS;
    for key in [Key::Raffle(id.clone()), Key::Owners(id.clone())] {
        env.storage().persistent().extend_ttl(&key, ledgers - DAY_LEDGERS, ledgers);
    }
    env.storage().instance().extend_ttl(ledgers - DAY_LEDGERS, ledgers);
}

fn owners(env: &Env, id: &BytesN<32>) -> Vec<Address> {
    env.storage().persistent().get(&Key::Owners(id.clone())).unwrap()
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

    /// `most` tickets, 100 at most. Whoever opens an id first sets its terms, and pays the rent of everything that is stored until five days
    /// after the end: the longer the sale and the more tickets, the more (44 bytes each). A buyer pays none, unless Stellar's ledgers come faster.
    pub fn open(env: Env, id: BytesN<32>, price: i128, most: u32, closes_at: u64) -> Result<(), Error> {
        let now = env.ledger().timestamp();
        if env.storage().persistent().has(&Key::Raffle(id.clone())) {
            return Err(Error::AlreadyOpen);
        }
        if price <= 0 || most == 0 || most > MOST || closes_at <= now || closes_at > now + LONGEST {
            return Err(Error::BadTerms);
        }
        let raffle = Raffle { price, most, closes_at, tickets: 0, draw: None, status: Status::Open };
        save(&env, &id, &raffle);
        let (nobody, mut unsold) = (Address::from_str(&env, NOBODY), Vec::new(&env));
        for _ in 0..most {
            unsold.push_back(nobody.clone());
        }
        env.storage().persistent().set(&Key::Owners(id.clone()), &unsold);
        keep(&env, &id, &raffle);
        Ok(())
    }

    /// Returns the ticket's number.
    pub fn buy(env: Env, id: BytesN<32>, buyer: Address) -> Result<u32, Error> {
        buyer.require_auth();
        let mut raffle = Self::raffle(env.clone(), id.clone())?;
        if env.ledger().timestamp() >= raffle.closes_at {
            return Err(Error::SalesOver);
        }
        let (ticket, mut owners) = (raffle.tickets, owners(&env, &id));
        if ticket == raffle.most {
            return Err(Error::SoldOut);
        }
        owners.set(ticket, buyer.clone());
        env.storage().persistent().set(&Key::Owners(id.clone()), &owners);
        raffle.tickets += 1;
        save(&env, &id, &raffle);
        keep(&env, &id, &raffle);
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
        let ticket = vrf(&env).number(&draw, &0, &(raffle.tickets as u64 - 1)) as u32;
        let winner = Self::owner(env.clone(), id.clone(), ticket).unwrap();
        let pot = raffle.price * raffle.tickets as i128;
        raffle.status = Status::Paid;
        save(&env, &id, &raffle);
        token(&env).transfer(&env.current_contract_address(), &winner, &pot);
        Won { raffle: id, winner: winner.clone(), ticket, pot }.publish(&env);
        Ok(winner)
    }

    /// Pays one ticket back to its owner. The first refund ends the raffle.
    pub fn refund(env: Env, id: BytesN<32>, ticket: u32) -> Result<(), Error> {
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
        let owner = Self::owner(env.clone(), id.clone(), ticket).ok_or(Error::UnknownTicket)?;
        let mut owners = owners(&env, &id);
        owners.set(ticket, env.current_contract_address());
        env.storage().persistent().set(&Key::Owners(id.clone()), &owners);
        raffle.status = Status::Refunding;
        save(&env, &id, &raffle);
        token(&env).transfer(&env.current_contract_address(), &owner, &raffle.price);
        Ok(())
    }

    /// What decides here, and what is paid with. Both were chosen by whoever deployed this contract: look before you buy.
    pub fn vrf_and_token(env: Env) -> (Address, Address) {
        (vrf(&env).address, token(&env).address)
    }

    pub fn raffle(env: Env, id: BytesN<32>) -> Result<Raffle, Error> {
        env.storage().persistent().get(&Key::Raffle(id)).ok_or(Error::UnknownRaffle)
    }

    /// Nobody, if the ticket isn't sold or was paid back.
    pub fn owner(env: Env, id: BytesN<32>, ticket: u32) -> Option<Address> {
        let sold = Self::raffle(env.clone(), id.clone()).ok()?.tickets;
        let owner = owners(&env, &id).get(ticket)?;
        (ticket < sold && owner != env.current_contract_address()).then_some(owner)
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
