//! lathra-verifier: off-chain TDX checks (TCB, CRLs, event log) with dcap-qvl.
//!
//!   lathra-verifier <quote file | hex> [--collateral file.json] [--now unix]
//!                   [--pccs url] [--session-key hex] [--event-log file.json]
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
        bail!("usage: lathra-verifier <quote file | hex> [--collateral f] [--now unix] [--pccs url] [--session-key hex] [--event-log f]");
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
    let key = match get("--session-key") {
        Some(k) => Some(<[u8; 32]>::try_from(hex::decode(k)?.as_slice()).context("session key must be 32 bytes")?),
        None => None,
    };
    let report = verify_offchain(&quote, &collateral, now, key)?;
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
    if report.session_key_bound == Some(false) {
        bail!("report_data does not commit to the given session key");
    }
    if report.tcb_status != "UpToDate" {
        eprintln!("WARNING: TCB status is {} (advisories: {:?})", report.tcb_status, report.advisory_ids);
    }
    Ok(())
}
