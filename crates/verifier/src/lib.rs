//! Lathra off-chain attestation verifier: the checks the SessionHub contract
//! does NOT run on chain, using Phala's dcap-qvl with Intel's collateral.
//!
//! On chain (contracts/session-hub): quote signature, QE report binding, QE
//! report signature, PCK chain to the pinned Intel root, certificate validity,
//! QE identity (MRSIGNER/ISVPRODID/attributes), debug bit, measurement
//! allowlist, report_data binding.
//!
//! Here, off chain: TCB Info signature and TCB level matching (is the
//! platform's microcode/TDX module up to date?), QE Identity TCB levels, PCK
//! and root CRLs, and the dstack event-log replay that ties RTMR3 to the
//! app's compose hash.
use anyhow::{bail, Context, Result};
use dcap_qvl::QuoteCollateralV3;
use serde::Serialize;
use sha2_full::{Digest, Sha256, Sha384};

#[derive(Debug, Serialize)]
pub struct OffChainReport {
    /// Intel's TCB status after TCB Info, QE Identity and CRL checks.
    pub tcb_status: String,
    pub advisory_ids: Vec<String>,
    /// sha256(MRTD || RTMR0..3): the key to allowlist on chain.
    pub measurement: String,
    pub mrtd: String,
    pub rtmr3: String,
    pub report_data: String,
    /// report_data == binding(ed25519, ML-DSA-65, order key), when the keys are given.
    pub keys_bound: Option<bool>,
}

/// The enclave's public keys as served by the sequencer's /attestation.
#[derive(Debug, Clone)]
pub struct EnclaveKeys {
    pub session_key: [u8; 32],
    /// ML-DSA-65 public key, 1952 bytes
    pub pq_key: Vec<u8>,
    /// X25519 key traders seal orders to
    pub order_key: [u8; 32],
}

pub struct TdFields {
    pub mrtd: [u8; 48],
    pub rtmrs: [[u8; 48]; 4],
    pub report_data: [u8; 64],
}

pub fn td_fields(q: &[u8]) -> Result<TdFields> {
    if q.len() < 54 + 584 {
        bail!("quote too short");
    }
    let at = match u16::from_le_bytes([q[0], q[1]]) {
        4 => 48,
        5 => 54,
        v => bail!("unsupported quote version {v}"),
    };
    let f = |a: usize, b: usize| q[at + a..at + b].to_vec();
    Ok(TdFields {
        mrtd: f(136, 184).try_into().unwrap(),
        rtmrs: [
            f(328, 376).try_into().unwrap(),
            f(376, 424).try_into().unwrap(),
            f(424, 472).try_into().unwrap(),
            f(472, 520).try_into().unwrap(),
        ],
        report_data: f(520, 584).try_into().unwrap(),
    })
}

pub fn measurement(t: &TdFields) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(t.mrtd);
    for r in &t.rtmrs {
        h.update(r);
    }
    h.finalize().into()
}

/// report_data[0..32]: sha256("lathra/enclave/v2" || ed25519 || sha256(ML-DSA-65 pk)).
/// SessionHub checks this half on chain in register_enclave.
pub fn enclave_binding(session_key: &[u8; 32], pq_key: &[u8]) -> [u8; 32] {
    let pq_hash: [u8; 32] = Sha256::digest(pq_key).into();
    let mut h = Sha256::new();
    h.update(b"lathra/enclave/v2");
    h.update(session_key);
    h.update(pq_hash);
    h.finalize().into()
}

/// report_data[32..64]: sha256("lathra/orders/v1" || X25519 order key).
/// Not read by the contract; traders check it before sealing orders.
pub fn order_key_binding(order_key: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"lathra/orders/v1");
    h.update(order_key);
    h.finalize().into()
}

pub fn report_data(keys: &EnclaveKeys) -> [u8; 64] {
    let mut rd = [0u8; 64];
    rd[..32].copy_from_slice(&enclave_binding(&keys.session_key, &keys.pq_key));
    rd[32..].copy_from_slice(&order_key_binding(&keys.order_key));
    rd
}

pub fn parse_collateral(json: &str) -> Result<QuoteCollateralV3> {
    serde_json::from_str(json).context("collateral JSON does not match dcap-qvl's QuoteCollateralV3")
}

pub fn verify_offchain(
    quote: &[u8],
    collateral: &QuoteCollateralV3,
    now: u64,
    keys: Option<&EnclaveKeys>,
) -> Result<OffChainReport> {
    let report = dcap_qvl::verify::verify(quote, collateral, now).context("dcap-qvl verification failed")?;
    let t = td_fields(quote)?;
    Ok(OffChainReport {
        tcb_status: report.status,
        advisory_ids: report.advisory_ids,
        measurement: hex::encode(measurement(&t)),
        mrtd: hex::encode(t.mrtd),
        rtmr3: hex::encode(t.rtmrs[3]),
        report_data: hex::encode(t.report_data),
        keys_bound: keys.map(|k| t.report_data == report_data(k)),
    })
}

/// The type dstack gives its own events. Only those have a digest made from a name and a payload.
pub const DSTACK_EVENT: u32 = 0x0800_0001;

/// One dstack event-log entry.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Event {
    pub imr: u32,
    #[serde(default)]
    pub event_type: u32,
    pub digest: String,
    #[serde(default)]
    pub event: String,
    #[serde(default)]
    pub event_payload: String,
}

/// Replays an RTMR from the event log: rtmr = sha384(rtmr || digest) per event.
pub fn replay_rtmr(events: &[Event], index: u32) -> Result<[u8; 48]> {
    let mut rtmr = [0u8; 48];
    for e in events.iter().filter(|e| e.imr == index) {
        let d = hex::decode(&e.digest)?;
        if d.len() != 48 {
            bail!("event {} digest is not 48 bytes", e.event);
        }
        let mut h = Sha384::new();
        h.update(rtmr);
        h.update(&d);
        rtmr = h.finalize().into();
    }
    Ok(rtmr)
}

/// The payload, if the event's digest was made from exactly this name and payload.
///
/// The quote signs the digests only: names and payloads come from whoever hands over the log.
/// dstack has two formats (cc-eventlog, v0.6.8): `sha384(type || ":" || name || ":" || payload)`
/// and `sha384` of a small canonical JSON object.
fn signed_payload(e: &Event) -> Result<Vec<u8>> {
    if e.event_type != DSTACK_EVENT {
        bail!("the event log has an unknown kind of event in RTMR3 (type {:#x})", e.event_type);
    }
    // the first format can be split in more than one way if the name holds its separator
    if e.event.contains(':') {
        bail!("the event name {:?} holds a ':', so its digest does not say where the payload starts", e.event);
    }
    let payload = hex::decode(&e.event_payload).with_context(|| format!("the payload of the event \"{}\" is not hex", e.event))?;
    let mut binary = Sha384::new();
    binary.update(e.event_type.to_le_bytes());
    binary.update(b":");
    binary.update(e.event.as_bytes());
    binary.update(b":");
    binary.update(&payload);
    let name = serde_json::to_string(&e.event)?;
    let json = Sha384::digest(format!(r#"{{"name":{name},"payload":"{}","type":{}}}"#, hex::encode(&payload), e.event_type));
    let digest = hex::decode(&e.digest)?;
    if digest != binary.finalize().as_slice() && digest != json.as_slice() {
        bail!("the event \"{}\" shows a value its digest was not made from", e.event);
    }
    Ok(payload)
}

/// Checks RTMR3 against the event log and returns the compose hash dstack logged.
///
/// Every event in RTMR3 has to show the name and payload its digest was made from,
/// and the compose hash may be logged once: a program in the machine can add events later.
pub fn compose_hash_from_event_log(events: &[Event], quote_rtmr3: &[u8; 48]) -> Result<Option<String>> {
    let replayed = replay_rtmr(events, 3)?;
    if &replayed != quote_rtmr3 {
        bail!("event log does not replay to the quote's RTMR3");
    }
    let mut compose = None;
    for e in events.iter().filter(|e| e.imr == 3) {
        let payload = signed_payload(e)?;
        if e.event == "compose-hash" && compose.replace(hex::encode(payload)).is_some() {
            bail!("the event log has more than one compose-hash");
        }
    }
    Ok(compose)
}
