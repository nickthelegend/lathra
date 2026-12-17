//! lathra-verifier: off-chain TDX checks (TCB, CRLs, event log) with dcap-qvl.
//!
//!   lathra-verifier <quote file | hex> [--collateral file.json] [--now unix]
//!                   [--pccs url] [--attestation att.json] [--event-log file.json]
//!
//! --attestation takes the JSON from the sequencer's GET /attestation and
//! checks that report_data binds its sessionKey (ed25519), pqKey (ML-DSA-65)
//! and orderKey (X25519).
//!
//! Without --collateral it fetches fresh collateral from a PCCS (default:
//! Phala's, which mirrors Intel PCS). Exits non-zero if any check fails.
use anyhow::{bail, Context, Result};
use lathra_verifier::*;

#[tokio::main]
async fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let get = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    let Some(src) = args.first().filter(|a| !a.starts_with("--")) else {
        bail!("usage: lathra-verifier <quote file | hex> [--collateral f] [--now unix] [--pccs url] [--attestation att.json] [--event-log f]");
    };
    let quote = match std::fs::read(src) {
        Ok(b) => b,
        Err(_) => hex::decode(src.trim_start_matches("0x")).context("not a file and not hex")?,
    };
    let collateral = match get("--collateral") {
        Some(f) => parse_collateral(&std::fs::read_to_string(&f)?)?,
        None => {
            let url = get("--pccs").unwrap_or_else(|| dcap_qvl::collateral::PHALA_PCCS_URL.to_string());
            eprintln!("fetching collateral from {url}");
            dcap_qvl::collateral::CollateralClient::with_default_http(&url)?
                .fetch(&quote)
                .await
                .context("collateral fetch failed")?
        }
    };
    let now = match get("--now") {
        Some(n) => n.parse()?,
        None => std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_secs(),
    };
    let keys = match get("--attestation") {
        Some(f) => {
            let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&f)?)?;
            let field = |k: &str| -> Result<Vec<u8>> {
                let h = v.get(k).and_then(|x| x.as_str()).with_context(|| format!("attestation JSON has no {k}"))?;
                Ok(hex::decode(h)?)
            };
            let k32 = |k: &str| -> Result<[u8; 32]> {
                <[u8; 32]>::try_from(field(k)?.as_slice()).with_context(|| format!("{k} must be 32 bytes"))
            };
            let pq_key = field("pqKey")?;
            if pq_key.len() != 1952 {
                bail!("pqKey must be a 1952-byte ML-DSA-65 public key, got {}", pq_key.len());
            }
            Some(EnclaveKeys { session_key: k32("sessionKey")?, pq_key, order_key: k32("orderKey")? })
        }
        None => None,
    };
    let report = verify_offchain(&quote, &collateral, now, keys.as_ref())?;
    println!("{}", serde_json::to_string_pretty(&report)?);
    if let Some(f) = get("--event-log") {
        let raw = std::fs::read_to_string(&f)?;
        let events: Vec<Event> = serde_json::from_str(&raw).or_else(|_| {
            // dstack returns the event log as a JSON string inside JSON
            let s: String = serde_json::from_str(&raw)?;
            serde_json::from_str(&s)
        })?;
        let t = td_fields(&quote)?;
        let compose = compose_hash_from_event_log(&events, &t.rtmrs[3])?;
        println!("RTMR3 replays from the event log; compose-hash = {}", compose.unwrap_or_else(|| "<none logged>".into()));
    }
    if report.keys_bound == Some(false) {
        bail!("report_data does not commit to the attestation's ed25519, ML-DSA-65 and order keys");
    }
    if report.tcb_status != "UpToDate" {
        eprintln!("WARNING: TCB status is {} (advisories: {:?})", report.tcb_status, report.advisory_ids);
    }
    Ok(())
}
