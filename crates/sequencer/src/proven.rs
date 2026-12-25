//! A sealed auction that ends with a proof. Its contract (`contracts/proven-auction`) has every bid's commitment before a bid comes here,
//! and it pays only on a proof that winner and price follow from those bids by the rules. So this server can't name a wrong winner. It still
//! reads the bids, and it can still fail to prove anything: then the stakes go back when the time is over.
//!
//! seats -> opening -> deposits -> running -> drawing (it proves) -> signed (the proof is there), or failed. Seats, sealed messages and
//! who is told what are the same as in every session (`session.rs`).
use std::{
    sync::{Arc, Mutex},
    time::Instant,
};

use anyhow::{bail, Result};
use serde_json::json;
use stellar_xdr::ScVal;

use crate::{
    app::text,
    chain::{address_string, as_bytes, as_i128, as_u64, field, seats, Rpc},
    digest,
    server::{now, AppState},
    session::{blocking, guard, pause, Cell, Phase},
};

/// deployments/testnet.json
const TESTNET: &str = "CBEHWZVU7BSXJNRR6FVXA23FY76DQPQRJLZGYFIKZBSOL7J4F67CMFEC";
/// How long it looks for a session on Stellar after the opener said they would open it.
const OPENING_SECS: u64 = 600;

/// The contract this server proves for.
pub fn contract() -> String {
    std::env::var("LATHRA_PROVEN_AUCTION").unwrap_or_else(|_| TESTNET.into())
}

/// What makes a session one that ends with a proof.
pub struct Deal {
    pub contract: String,
    /// it is being looked for on Stellar, or was found there
    pub watching: bool,
}

/// What a session is called inside a proof (`proof_session` in the contract).
pub fn proof_session(network_id: &[u8; 32], contract: &[u8; 32], id: u64) -> [u8; 32] {
    let mut h = digest::sha256(&[b"lathra/proven-auction/v1", network_id, contract, &id.to_be_bytes()]);
    h[0] = 0;
    h
}

/// A session as the contract has it.
struct OnStellar {
    players: Vec<String>,
    deposited: Vec<bool>,
    status: u32,
    item: String,
    token: String,
    stake: i128,
    reserve: i128,
    commitments: Vec<[u8; 32]>,
    timeout_at: u64,
}

async fn on_stellar(rpc: &Rpc, contract: &[u8; 32], id: u64) -> Result<OnStellar> {
    let v = rpc.simulate(contract, "get_session", vec![ScVal::U64(id)]).await?;
    let (players, deposited, status) = seats(&v)?;
    let ScVal::Vec(Some(c)) = field(&v, "commitments")? else { bail!("commitments is not a vec") };
    let commitments = c.iter().map(|c| as_bytes(c)?.try_into().map_err(|_| anyhow::anyhow!("a commitment has 32 bytes"))).collect::<Result<_>>()?;
    Ok(OnStellar {
        players,
        deposited,
        status,
        item: match field(&v, "item")? {
            ScVal::String(s) => s.to_utf8_string_lossy(),
            _ => bail!("item is not a string"),
        },
        token: match field(&v, "token")? {
            ScVal::Address(a) => address_string(a),
            _ => bail!("token is not an address"),
        },
        stake: as_i128(field(&v, "stake")?)?,
        reserve: as_i128(field(&v, "reserve")?)?,
        commitments,
        timeout_at: as_u64(field(&v, "timeout_at")?)?,
    })
}

/// Is the session on Stellar the one agreed on here?
fn agrees(c: &mut Cell, on: &OnStellar) -> Result<(), &'static str> {
    let reserve = c.app.as_sealed().expect("a sealed auction").reserve();
    let checks = [
        (on.players.iter().map(Some).eq(c.players.iter().map(Option::as_ref)), "has different players"),
        (on.stake == c.stake, "has a different stake"),
        (on.reserve == reserve, "has a different reserve"),
        (on.token == c.token, "uses a different token"),
        (c.params["item"] == on.item.as_str(), "sells something else"),
        (on.status == 0, "is not open"),
    ];
    checks.iter().find(|(ok, _)| !ok).map_or(Ok(()), |(_, why)| Err(why))
}

/// Takes an auction from its opening on Stellar to its proof.
pub async fn run(s: Arc<AppState>, cell: Arc<Mutex<Cell>>) {
    let (contract, number) = {
        let c = cell.lock().unwrap();
        (digest::contract_id_bytes(&c.proven.as_ref().unwrap().contract), c.number.unwrap())
    };
    let contract = match contract {
        Ok(id) => id,
        Err(x) => return cell.lock().unwrap().fail(format!("LATHRA_PROVEN_AUCTION: {x}")),
    };

    // 1. on Stellar, with every stake and every commitment
    let began = now();
    let commitments = loop {
        pause(2).await;
        let on = match on_stellar(&s.rpc, &contract, number).await {
            Ok(on) => on,
            Err(x) => {
                let mut c = cell.lock().unwrap();
                if !c.on_chain && now() > began + OPENING_SECS {
                    c.proven.as_mut().unwrap().watching = false; // the opener may ask again
                    return;
                }
                tracing::debug!("auction {number}: {x}");
                continue;
            }
        };
        let mut c = cell.lock().unwrap();
        if !c.on_chain {
            if let Err(why) = agrees(&mut c, &on) {
                return c.fail(format!("the session on Stellar {why}"));
            }
            c.on_chain = true;
            c.phase = Phase::Deposits;
        }
        c.timeout_at = on.timeout_at;
        let news = c.deposited != on.deposited;
        c.deposited = on.deposited;
        if on.status != 0 || now() >= c.ends_at() {
            return c.fail("the session closed or ran out of time before every stake was in");
        }
        if c.deposited.iter().all(|d| *d) {
            break on.commitments;
        }
        if news {
            c.tell_state();
        }
    };

    // 2. the bids
    let session = proof_session(&digest::network_id(&s.cfg.passphrase), &contract, number);
    {
        let mut c = cell.lock().unwrap();
        c.app.as_sealed().expect("a sealed auction").begin(session, commitments);
        c.phase = Phase::Running;
        c.tell_state();
    }
    loop {
        let (wake, ends, over) = {
            let c = cell.lock().unwrap();
            (c.wake.clone(), c.ends_at(), c.finished())
        };
        if over || now() >= ends {
            break;
        }
        tokio::select! {
            _ = pause(ends - now()) => {}
            _ = wake.notified() => {}
        }
    }

    // 3. the proof
    {
        let mut c = cell.lock().unwrap();
        if let Some(seat) = c.app.as_sealed().expect("a sealed auction").missing() {
            return c.fail(format!("seat {seat} never sent the bid it committed to, so nothing can be proven: the stakes go back when the time is over"));
        }
        c.phase = Phase::Drawing;
        c.tell_state();
    }
    blocking(&cell, move |c| {
        let app = &mut c.app;
        let made = guard(|| {
            let began = Instant::now();
            let (claim, proof) = app.as_sealed().expect("a sealed auction").prove()?;
            Ok::<_, String>((claim, proof, began.elapsed(), app.finish([0; 32])))
        });
        let (claim, proof, took, (payouts, say)) = match made.and_then(|x| x) {
            Ok(x) => x,
            Err(why) => return c.fail(format!("{why}: the stakes go back when the time is over")),
        };
        c.settlement = Some(json!({
            "winner": claim.winner, "price": text(claim.price as i128), "proof": hex::encode(proof), "ms": took.as_millis() as u64,
            "payouts": payouts.into_iter().map(text).collect::<Vec<_>>(),
        }));
        c.deliver(say);
        c.phase = Phase::Signed;
        c.tell_state();
    })
    .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same number as in `packages/sdk/test/unit/proven.test.ts`; the contract's own is compared on testnet.
    #[test]
    fn a_session_in_a_proof() {
        let network = digest::network_id("Test SDF Network ; September 2015");
        let contract = digest::contract_id_bytes("CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P").unwrap();
        assert_eq!(hex::encode(proof_session(&network, &contract, 0x0123_4567_89ab_cdef)), "00fc41959dce4f9cd5c5e7bad2209a82431b67bc50b6dc8599b2f563d16c387e");
    }
}
