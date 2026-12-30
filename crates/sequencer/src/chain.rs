//! Read-only Soroban calls over JSON-RPC `simulateTransaction`: the sequencer
//! checks the on-chain session (players, deposits, enclave key, seed
//! commitment, drand round) before it deals. It sends nothing for a session:
//! players submit open, deposit and settle themselves. Only `vrf.rs` sends.
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use stellar_xdr::{
    ContractId, Hash, HostFunction, InvokeContractArgs, InvokeHostFunctionOp, Limits, Memo, MuxedAccount, Operation,
    OperationBody, Preconditions, PublicKey, ReadXdr, ScAddress, ScSymbol, ScVal, SequenceNumber, Transaction,
    TransactionEnvelope, TransactionExt, TransactionV1Envelope, Uint256, VecM, WriteXdr,
};

/// `UnknownSession` of the SessionHub, as a simulation says it.
pub(crate) const UNKNOWN_SESSION: &str = "Error(Contract, #28)";

pub struct Rpc {
    http: reqwest::Client,
    url: String,
    source: [u8; 32],
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct OnChainSession {
    pub id: u64,
    pub enclave: String,
    pub token: String,
    pub players: Vec<String>,
    pub deposited: Vec<bool>,
    pub stake: i128,
    pub beacon_round: u64,
    pub seed_commitment: String,
    pub timeout_at: u64,
    /// 0 open, 1 settled, 2 refunded
    pub status: u32,
    /// checkpoints/settle accepted so far
    pub nonce: u64,
    /// (feed contract, asset symbol) for oracle sessions
    pub oracle: Option<(String, String)>,
}

/// `payouts`: by seat, once the contract has settled.
#[cfg(feature = "fhe")]
pub(crate) struct Paid {
    pub players: Vec<String>,
    pub token: String,
    pub stake: i128,
    pub payouts: Option<Vec<i128>>,
}

/// SEP-40 asset argument `Other(symbol)`, as Reflector declares it.
fn other_asset(symbol: &str) -> Result<ScVal> {
    Ok(ScVal::Vec(Some(
        vec![ScVal::Symbol(ScSymbol("Other".try_into()?)), ScVal::Symbol(ScSymbol(symbol.try_into()?))].try_into()?,
    )))
}

pub(crate) fn as_i128(v: &ScVal) -> Result<i128> {
    match v {
        ScVal::I128(p) => Ok(((p.hi as i128) << 64) | p.lo as i128),
        _ => bail!("expected i128, got {v:?}"),
    }
}

fn account_key(strkey: &str) -> Result<[u8; 32]> {
    match stellar_strkey::Strkey::from_string(strkey)? {
        stellar_strkey::Strkey::PublicKeyEd25519(k) => Ok(k.0),
        _ => bail!("{strkey} is not a G... account"),
    }
}

pub(crate) fn address_string(a: &ScAddress) -> String {
    match a {
        ScAddress::Account(stellar_xdr::AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(k)))) => {
            stellar_strkey::ed25519::PublicKey(*k).to_string()
        }
        ScAddress::Contract(ContractId(Hash(h))) => stellar_strkey::Contract(*h).to_string(),
        other => format!("{other:?}"),
    }
}

pub(crate) fn field<'a>(m: &'a ScVal, name: &str) -> Result<&'a ScVal> {
    let ScVal::Map(Some(map)) = m else { bail!("expected a map") };
    map.iter()
        .find(|e| matches!(&e.key, ScVal::Symbol(s) if s.to_utf8_string_lossy() == name))
        .map(|e| &e.val)
        .ok_or_else(|| anyhow!("missing field {name}"))
}

pub(crate) fn as_u64(v: &ScVal) -> Result<u64> {
    match v {
        ScVal::U64(x) => Ok(*x),
        ScVal::U32(x) => Ok(*x as u64),
        _ => bail!("expected u64, got {v:?}"),
    }
}

pub(crate) fn as_bytes(v: &ScVal) -> Result<Vec<u8>> {
    match v {
        ScVal::Bytes(b) => Ok(b.to_vec()),
        _ => bail!("expected bytes"),
    }
}

/// What a session is in both contracts: its players, who has paid in, and 0 open, 1 settled, 2 refunded.
pub(crate) fn seats(v: &ScVal) -> Result<(Vec<String>, Vec<bool>, u32)> {
    let players = match field(v, "players")? {
        ScVal::Vec(Some(p)) => p
            .iter()
            .map(|a| match a {
                ScVal::Address(a) => Ok(address_string(a)),
                _ => bail!("player is not an address"),
            })
            .collect::<Result<Vec<_>>>()?,
        _ => bail!("players is not a vec"),
    };
    let deposited = match field(v, "deposited")? {
        ScVal::Vec(Some(d)) => d.iter().map(|b| matches!(b, ScVal::Bool(true))).collect(),
        _ => bail!("deposited is not a vec"),
    };
    let status = match field(v, "status")? {
        ScVal::U32(s) => *s,
        ScVal::Vec(Some(t)) => match t.first() {
            Some(ScVal::Symbol(s)) => match s.to_utf8_string_lossy().as_str() {
                "Open" => 0,
                "Settled" => 1,
                _ => 2,
            },
            _ => bail!("bad status"),
        },
        other => bail!("bad status {other:?}"),
    };
    Ok((players, deposited, status))
}

/// A call of a contract, as an operation.
pub(crate) fn invoke(contract: &[u8; 32], func: &str, args: Vec<ScVal>) -> Result<Operation> {
    Ok(Operation {
        source_account: None,
        body: OperationBody::InvokeHostFunction(InvokeHostFunctionOp {
            host_function: HostFunction::InvokeContract(InvokeContractArgs {
                contract_address: ScAddress::Contract(ContractId(Hash(*contract))),
                function_name: ScSymbol(func.try_into()?),
                args: args.try_into()?,
            }),
            auth: VecM::default(),
        }),
    })
}

impl Rpc {
    /// `read_account` must be an existing account (simulation source only; nothing is signed).
    pub fn new(url: &str, read_account: &str) -> Result<Self> {
        Ok(Rpc {
            http: reqwest::Client::new(),
            url: url.to_string(),
            source: account_key(read_account)?,
        })
    }

    /// One question to the RPC node.
    pub(crate) async fn call(&self, method: &str, params: serde_json::Value) -> Result<serde_json::Value> {
        let mut res: serde_json::Value = self
            .http
            .post(&self.url)
            .json(&serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }))
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .context("Soroban RPC unreachable")?
            .json()
            .await?;
        if let Some(e) = res.get("error") {
            bail!("RPC error: {e}");
        }
        Ok(res["result"].take())
    }

    pub async fn simulate(&self, contract: &[u8; 32], func: &str, args: Vec<ScVal>) -> Result<ScVal> {
        let tx = Transaction {
            source_account: MuxedAccount::Ed25519(Uint256(self.source)),
            fee: 100,
            seq_num: SequenceNumber(0),
            cond: Preconditions::None,
            memo: Memo::None,
            operations: vec![invoke(contract, func, args)?].try_into()?,
            ext: TransactionExt::V0,
        };
        let env = TransactionEnvelope::Tx(TransactionV1Envelope {
            tx,
            signatures: VecM::default(),
        });
        let r = self.call("simulateTransaction", serde_json::json!({ "transaction": env.to_xdr_base64(Limits::none())? })).await?;
        if let Some(e) = r.get("error").and_then(|e| e.as_str()) {
            let short = e.lines().next().unwrap_or(e);
            bail!("simulation failed: {short}");
        }
        let xdr = r["results"][0]["xdr"]
            .as_str()
            .ok_or_else(|| anyhow!("simulation returned no result"))?;
        Ok(ScVal::from_xdr_base64(xdr, Limits::none())?)
    }

    /// Which SessionHub this is: `attested` or `practice` (hub v3 and later).
    pub async fn venue(&self, hub: &[u8; 32]) -> Result<String> {
        match self.simulate(hub, "venue", vec![]).await? {
            ScVal::Symbol(s) => Ok(s.to_utf8_string_lossy()),
            other => bail!("unexpected venue value {other:?}"),
        }
    }

    /// A session that was opened a moment ago. The nodes behind one RPC address learn of a new ledger up to a second apart, and whoever
    /// opened the session may have talked to a faster one. So "unknown session" is asked again, for less time than the gate waits.
    pub async fn new_session(&self, hub: &[u8; 32], id: u64) -> Result<OnChainSession> {
        let since = Instant::now();
        loop {
            match self.get_session(hub, id).await {
                Err(x) if x.to_string().contains(UNKNOWN_SESSION) && since.elapsed() < Duration::from_secs(8) => {
                    tokio::time::sleep(Duration::from_secs(1)).await
                }
                answer => return answer,
            }
        }
    }

    pub async fn get_session(&self, hub: &[u8; 32], id: u64) -> Result<OnChainSession> {
        let v = self.simulate(hub, "get_session", vec![ScVal::U64(id)]).await?;
        let (players, deposited, status) = seats(&v)?;
        let stake = as_i128(field(&v, "stake")?)?;
        let oracle = match field(&v, "oracle")? {
            ScVal::Vec(Some(t)) => match (t.first(), t.get(1)) {
                (Some(ScVal::Symbol(tag)), Some(r)) if tag.to_utf8_string_lossy() == "Sep40" => {
                    let contract = match field(r, "contract")? {
                        ScVal::Address(a) => address_string(a),
                        _ => bail!("oracle contract is not an address"),
                    };
                    let asset = match field(r, "asset")? {
                        ScVal::Symbol(s) => s.to_utf8_string_lossy(),
                        _ => bail!("oracle asset is not a symbol"),
                    };
                    Some((contract, asset))
                }
                _ => None,
            },
            _ => None,
        };
        let token = match field(&v, "token")? {
            ScVal::Address(a) => address_string(a),
            _ => bail!("token is not an address"),
        };
        Ok(OnChainSession {
            id,
            enclave: hex::encode(as_bytes(field(&v, "enclave")?)?),
            token,
            players,
            deposited,
            stake,
            beacon_round: as_u64(field(&v, "beacon_round")?)?,
            seed_commitment: hex::encode(as_bytes(field(&v, "seed_commitment")?)?),
            timeout_at: as_u64(field(&v, "timeout_at")?)?,
            status,
            nonce: as_u64(field(&v, "nonce")?)?,
            oracle,
        })
    }

    /// How a session was paid out, as the contract has it.
    #[cfg(feature = "fhe")]
    pub(crate) async fn paid(&self, hub: &[u8; 32], id: u64) -> Result<Paid> {
        let v = self.simulate(hub, "get_session", vec![ScVal::U64(id)]).await?;
        let (players, _, status) = seats(&v)?;
        let ScVal::Address(token) = field(&v, "token")? else { bail!("token is not an address") };
        let payouts = match field(&v, "payouts")? {
            ScVal::Vec(Some(p)) if status == 1 => Some(p.iter().map(as_i128).collect::<Result<_>>()?),
            _ => None,
        };
        Ok(Paid { players, token: address_string(token), stake: as_i128(field(&v, "stake")?)?, payouts })
    }

    /// The feed's newest price for `Other(symbol)` (SEP-40 `lastprice`), as stored.
    pub async fn oracle_last(&self, feed: &[u8; 32], symbol: &str) -> Result<crate::digest::Mark> {
        match self.simulate(feed, "lastprice", vec![other_asset(symbol)?]).await? {
            ScVal::Void => bail!("the oracle has no price for {symbol}"),
            m => Ok(crate::digest::Mark {
                price: as_i128(field(&m, "price")?)?,
                timestamp: as_u64(field(&m, "timestamp")?)?,
            }),
        }
    }

    /// The feed's decimals (Reflector: 14).
    pub async fn oracle_decimals(&self, feed: &[u8; 32]) -> Result<u32> {
        match self.simulate(feed, "decimals", vec![]).await? {
            ScVal::U32(d) => Ok(d),
            other => bail!("unexpected decimals value {other:?}"),
        }
    }

    /// The randomness the beacon contract stored for `round`, if it was posted.
    pub async fn beacon_randomness(&self, beacon: &[u8; 32], round: u64) -> Result<Option<[u8; 32]>> {
        match self.simulate(beacon, "randomness", vec![ScVal::U64(round)]).await? {
            ScVal::Void => Ok(None),
            ScVal::Bytes(b) => Ok(Some(b.to_vec().try_into().map_err(|_| anyhow!("randomness is not 32 bytes"))?)),
            other => bail!("unexpected randomness value {other:?}"),
        }
    }

    /// Runs the hub's on-chain quote verifier on `quote` (simulation, no fee).
    pub async fn check_quote(&self, hub: &[u8; 32], quote: &[u8]) -> Result<()> {
        self.simulate(hub, "verify_quote", vec![ScVal::Bytes(quote.to_vec().try_into()?)])
            .await
            .map(|_| ())
    }
}

/// Decodes a G... address to its raw ed25519 key (players sign the WebSocket challenge with it).
pub fn player_key(address: &str) -> Result<[u8; 32]> {
    account_key(address)
}
