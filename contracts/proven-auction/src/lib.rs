//! Gate 1 of the proven auction: only the check of the proof, to measure it on testnet. It holds no money.
#![no_std]

mod groth16;
mod vk;

use soroban_sdk::{contract, contracterror, contractimpl, BytesN, Env, Vec};

pub const BIDDERS: usize = 5;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The proof does not show that this winner and this price follow from these commitments.
    ProofRefused = 1,
    BadInput = 2,
}

fn number(x: i128) -> [u8; 32] {
    let mut b = [0; 32];
    b[16..].copy_from_slice(&x.to_be_bytes());
    b
}

#[contract]
pub struct ProvenAuction;

#[contractimpl]
impl ProvenAuction {
    #[allow(clippy::too_many_arguments)]
    pub fn check(
        env: Env,
        session: BytesN<32>,
        commitments: Vec<BytesN<32>>,
        stake: i128,
        reserve: i128,
        winner: u32,
        price: i128,
        proof: BytesN<256>,
    ) -> Result<(), Error> {
        let bidders = commitments.len() as usize;
        if bidders == 0 || bidders > BIDDERS || stake < 0 || reserve < 0 || price < 0 {
            return Err(Error::BadInput);
        }
        let mut public = [[0u8; 32]; vk::PUBLIC];
        public[0] = session.to_array();
        public[1] = number(bidders as i128 + 1);
        for (i, c) in commitments.iter().enumerate() {
            public[2 + i] = c.to_array();
        }
        public[2 + BIDDERS] = number(stake);
        public[3 + BIDDERS] = number(reserve);
        public[4 + BIDDERS] = number(winner as i128);
        public[5 + BIDDERS] = number(price);
        if !groth16::holds(&env, &public, &proof) {
            return Err(Error::ProofRefused);
        }
        Ok(())
    }
}
