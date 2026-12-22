//! The TEE gate. The sequencer starts sessions only after it holds a real
//! Intel TDX quote, fetched from the dstack guest agent, whose report_data
//! commits to its freshly generated ed25519 session key.
//!
//! The guest agent is asked through its v1 API (`/v1/Attest`, dstack OS 0.6 and
//! later) and, where that does not exist, through the frozen v0 (`/GetQuote`).
//!
//! There is no simulator path: without a dstack socket the attested sequencer
//! reports `SETUP_REQUIRED` and refuses every session, and a quote whose
//! certificates do not end at Intel's root is refused before any contract is
//! asked. The practice venue (practice.rs, `--unattested-dev`) never comes
//! through here: it has no quote, uses another SessionHub, and is compiled out
//! of this build by default. So is `rehearsal`, the switch CI uses to walk this
//! path on a private network with a test root (deploy/phala/rehearsal).
use std::{path::Path, time::Duration};

use axum::{routing::get, Json, Router};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::server::{Proof, Readiness};

pub const SETUP_REQUIRED: &str = "Setup required: no TDX quote (run on Phala Cloud TDX)";

/// Where dstack mounts its guest agent (same order as the dstack SDK).
pub const SOCKET_PATHS: &[&str] = &[
    "/var/run/dstack.sock",
    "/run/dstack.sock",
    "/var/run/dstack/dstack.sock",
    "/run/dstack/dstack.sock",
];

/// SHA-256 of the Intel SGX Root CA certificate (DER), the one SessionHub pins.
pub const INTEL_ROOT_CERT_SHA256: &str = "44a0196b2b99f889b8e149e95b807a350e7424964399e885a7cbb8ccfab674d3";

/// How long the guest agent gets to answer. The hardware signs in well under a second.
const AGENT_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone)]
pub struct TdxQuote {
    pub quote: Vec<u8>,
    /// JSON list of dstack's boot events, in the shape v0 returns
    pub event_log: String,
    pub socket: String,
    /// which guest agent call answered
    pub api: &'static str,
    /// The guest agent's whole answer, in the shape dstack's own verifier takes
    /// (`dstack-verifier --verify`): it recomputes the operating system's measurements.
    pub evidence: Value,
}

#[derive(Debug, Deserialize)]
struct GetQuoteResponse {
    quote: String,
    #[serde(default)]
    event_log: String,
    #[serde(default)]
    vm_config: String,
}

#[derive(Debug, Deserialize)]
struct AttestResponse {
    /// hex of a MessagePack map
    attestation: String,
}

/// The parts we read of the MessagePack map `/v1/Attest` returns
/// (github.com/Dstack-TEE/dstack, docs/guest-api-v1.md).
#[derive(Debug, Deserialize)]
struct Attestation {
    platform: Platform,
}

#[derive(Debug, Deserialize)]
struct Platform {
    kind: String,
    data: Evidence,
}

#[derive(Debug, Deserialize)]
struct Evidence {
    quote: Option<Octets>,
    #[serde(default)]
    event_log: Vec<Event>,
}

#[derive(Debug, Deserialize, Serialize)]
struct Event {
    imr: u32,
    event_type: u32,
    digest: Octets,
    event: String,
    event_payload: Octets,
    /// digest format, only present when it is not the first one
    #[serde(default, skip_serializing_if = "Option::is_none")]
    version: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preimage: Option<String>,
}

/// Bytes that MessagePack may carry as a byte string or as a list of numbers
/// (dstack uses both). Written to JSON as hex, as v0 does.
#[derive(Debug)]
struct Octets(Vec<u8>);

impl Serialize for Octets {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&hex::encode(&self.0))
    }
}

impl<'de> Deserialize<'de> for Octets {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> serde::de::Visitor<'de> for V {
            type Value = Octets;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("bytes")
            }
            fn visit_bytes<E>(self, v: &[u8]) -> Result<Octets, E> {
                Ok(Octets(v.to_vec()))
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut a: A) -> Result<Octets, A::Error> {
                let mut out = Vec::new();
                while let Some(b) = a.next_element::<u8>()? {
                    out.push(b);
                }
                Ok(Octets(out))
            }
        }
        d.deserialize_any(V)
    }
}

/// Finds the dstack guest-agent socket. Refuses the dstack simulator: its
/// quotes are not signed by Intel and the contract would reject them anyway.
pub fn find_socket(explicit: Option<&str>) -> Result<String, String> {
    if std::env::var_os("DSTACK_SIMULATOR_ENDPOINT").is_some() {
        return Err(format!(
            "{SETUP_REQUIRED}. DSTACK_SIMULATOR_ENDPOINT is set: simulator quotes are not Intel-signed and Lathra does not use them."
        ));
    }
    if let Some(p) = explicit {
        return if Path::new(p).exists() {
            Ok(p.to_string())
        } else {
            Err(format!("{SETUP_REQUIRED}. No dstack socket at {p}."))
        };
    }
    SOCKET_PATHS
        .iter()
        .find(|p| Path::new(p).exists())
        .map(|p| p.to_string())
        .ok_or_else(|| format!("{SETUP_REQUIRED}. No dstack guest agent socket ({}).", SOCKET_PATHS.join(", ")))
}

/// Splits a raw HTTP/1.1 response into (status, body), handling
/// Content-Length and chunked bodies.
pub fn parse_http_response(raw: &[u8]) -> anyhow::Result<(u16, Vec<u8>)> {
    let split = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| anyhow::anyhow!("no HTTP header terminator"))?;
    let head = std::str::from_utf8(&raw[..split])?;
    let mut lines = head.split("\r\n");
    let status_line = lines.next().unwrap_or_default();
    let status: u16 = status_line
        .split_whitespace()
        .nth(1)
        .ok_or_else(|| anyhow::anyhow!("bad status line: {status_line}"))?
        .parse()?;
    let mut chunked = false;
    let mut length: Option<usize> = None;
    for l in lines {
        let (k, v) = l.split_once(':').unwrap_or((l, ""));
        let k = k.trim().to_ascii_lowercase();
        let v = v.trim();
        if k == "transfer-encoding" && v.eq_ignore_ascii_case("chunked") {
            chunked = true;
        } else if k == "content-length" {
            length = Some(v.parse()?);
        }
    }
    let body = &raw[split + 4..];
    if chunked {
        let mut out = Vec::new();
        let mut rest = body;
        loop {
            let nl = rest
                .windows(2)
                .position(|w| w == b"\r\n")
                .ok_or_else(|| anyhow::anyhow!("bad chunk header"))?;
            let size = usize::from_str_radix(std::str::from_utf8(&rest[..nl])?.split(';').next().unwrap().trim(), 16)?;
            rest = &rest[nl + 2..];
            if size == 0 {
                break;
            }
            if rest.len() < size + 2 {
                anyhow::bail!("truncated chunk");
            }
            out.extend_from_slice(&rest[..size]);
            rest = &rest[size + 2..];
        }
        Ok((status, out))
    } else if let Some(n) = length {
        if body.len() < n {
            anyhow::bail!("truncated body: {} of {n} bytes", body.len());
        }
        Ok((status, body[..n].to_vec()))
    } else {
        Ok((status, body.to_vec()))
    }
}

/// One JSON POST to the guest agent.
async fn call(socket: &str, path: &str, body: &Value) -> anyhow::Result<(u16, Vec<u8>)> {
    let body = body.to_string();
    let req = format!(
        "POST {path} HTTP/1.1\r\nHost: dstack\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len(),
    );
    let exchange = async {
        let mut stream = tokio::net::UnixStream::connect(socket).await?;
        stream.write_all(req.as_bytes()).await?;
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).await?;
        parse_http_response(&raw)
    };
    tokio::time::timeout(AGENT_TIMEOUT, exchange)
        .await
        .map_err(|_| anyhow::anyhow!("the dstack guest agent did not answer {path} in {} s", AGENT_TIMEOUT.as_secs()))?
}

/// The TDX quote and the event log (as v0's JSON) inside a v1 attestation.
pub fn read_attestation(msgpack: &[u8]) -> anyhow::Result<(Vec<u8>, String)> {
    let a: Attestation = rmp_serde::from_slice(msgpack).map_err(|e| anyhow::anyhow!("unreadable attestation: {e}"))?;
    let Some(quote) = a.platform.data.quote else {
        anyhow::bail!("this machine is `{}`, not Intel TDX: its attestation has no TDX quote", a.platform.kind);
    };
    Ok((quote.0, serde_json::to_string(&a.platform.data.event_log)?))
}

/// Asks the dstack guest agent for a TDX quote over `report_data`: v1 first,
/// v0 if this agent is older than v1. No other failure falls back.
pub async fn get_quote(socket: &str, report_data: &[u8; 64]) -> anyhow::Result<TdxQuote> {
    let ask = json!({ "report_data": hex::encode(report_data) });
    let (status, body) = call(socket, "/v1/Attest", &ask).await?;
    let text = String::from_utf8_lossy(&body);
    // an agent without v1 has nothing at that path; one with v1 answers in JSON even when it refuses
    let (quote, event_log, api, evidence) = if status == 404 && !text.contains("Service not found") {
        let (status, body) = call(socket, "/GetQuote", &ask).await?;
        if status != 200 {
            anyhow::bail!("dstack GetQuote returned HTTP {status}: {}", String::from_utf8_lossy(&body));
        }
        let r: GetQuoteResponse = serde_json::from_slice(&body)?;
        let evidence = json!({ "quote": r.quote, "event_log": r.event_log, "vm_config": r.vm_config });
        (hex::decode(r.quote.trim_start_matches("0x"))?, r.event_log, "v0 GetQuote", evidence)
    } else if status != 200 {
        anyhow::bail!("dstack v1 Attest returned HTTP {status}: {text}");
    } else {
        let r: AttestResponse = serde_json::from_slice(&body)?;
        let (quote, event_log) = read_attestation(&hex::decode(r.attestation.trim_start_matches("0x"))?)?;
        (quote, event_log, "v1 Attest", json!({ "attestation": r.attestation }))
    };
    check_quote_shape(&quote, report_data)?;
    Ok(TdxQuote { quote, event_log, socket: socket.to_string(), api, evidence })
}

/// `GET /attestation/dstack`: the guest agent's answer as it came. 404 while there is none.
pub fn evidence_route(readiness: &Readiness) -> Router {
    match readiness {
        Readiness::Ready(e) => match &e.proof {
            Proof::Tdx { quote, .. } => {
                let evidence = quote.evidence.clone();
                Router::new().route("/attestation/dstack", get(move || async move { Json(evidence) }))
            }
            #[cfg(feature = "practice")]
            Proof::Practice(_) => Router::new(),
        },
        Readiness::Setup(_) => Router::new(),
    }
}

/// SHA-256 of the last certificate of the PCK chain inside a quote: whoever vouches for the machine.
pub fn root_cert_sha256(q: &[u8]) -> anyhow::Result<String> {
    let short = || anyhow::anyhow!("the quote ends before its certificates");
    let u16_at = |at: usize| q.get(at..at + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).ok_or_else(short);
    let u32_at = |at: usize| q.get(at..at + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize).ok_or_else(short);
    // header and TD report, then the length of the signature section
    let signed = match u16_at(0)? {
        4 => 48 + 584,
        5 => 54 + u32_at(50)?,
        v => anyhow::bail!("unsupported quote version {v}"),
    };
    // signature (64) and attestation key (64), then the QE report with its own certification data
    let qe = signed + 4 + 128;
    if u16_at(qe)? != 6 {
        anyhow::bail!("the quote carries no QE report");
    }
    let auth = qe + 6 + 384 + 64;
    let chain = auth + 2 + u16_at(auth)?;
    if u16_at(chain)? != 5 {
        anyhow::bail!("the quote carries no PCK certificate chain");
    }
    let pem = q.get(chain + 6..chain + 6 + u32_at(chain + 2)?).ok_or_else(short)?;
    let pem = std::str::from_utf8(pem)?;
    let last = pem.rsplit("-----BEGIN CERTIFICATE-----").next().unwrap_or_default();
    let b64: String = last.split("-----END CERTIFICATE-----").next().unwrap_or_default().split_whitespace().collect();
    Ok(hex::encode(Sha256::digest(base64::engine::general_purpose::STANDARD.decode(b64)?)))
}

/// Whose signature a quote must carry before a hub is asked about it. The
/// signatures themselves are checked by SessionHub (`verify_quote`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trust {
    /// Intel's, and nothing else. The only value in the shipped build.
    Intel,
    /// CI only: a throwaway test root, on a private network, against a hub built for it.
    #[cfg(feature = "rehearsal")]
    TestRoot,
}

impl Trust {
    /// Takes `--rehearsal` out of the arguments, in builds that know it.
    pub fn from_args(args: &mut Vec<String>) -> Trust {
        #[cfg(feature = "rehearsal")]
        if let Some(i) = args.iter().position(|a| a == rehearsal::FLAG) {
            args.remove(i);
            return Trust::TestRoot;
        }
        let _ = args;
        Trust::Intel
    }

    pub fn check_signer(self, quote: &[u8]) -> anyhow::Result<()> {
        let root = root_cert_sha256(quote)?;
        match self {
            Trust::Intel if root == INTEL_ROOT_CERT_SHA256 => Ok(()),
            Trust::Intel => anyhow::bail!("the quote's certificates end at {root}, which is not Intel's root: it comes from a simulator or a test key"),
            #[cfg(feature = "rehearsal")]
            Trust::TestRoot if root != INTEL_ROOT_CERT_SHA256 => Ok(()),
            #[cfg(feature = "rehearsal")]
            Trust::TestRoot => anyhow::bail!("the quote's certificates end at Intel's root: a rehearsal only takes its own test root"),
        }
    }
}

/// The rehearsal: the same steps as on a real machine, on a network of its own,
/// with quotes signed by a test key. Nothing here is attested, and every answer says so.
#[cfg(feature = "rehearsal")]
pub mod rehearsal {
    use axum::{body::Body, http::header, response::Response, Router};
    use serde_json::{json, Value};

    pub const FLAG: &str = "--rehearsal";
    pub const WARNING: &str = "REHEARSAL, NOT ATTESTED: the quote is signed by a throwaway test key, not by Intel. Private test network, no real machine.";

    /// Public Stellar networks. A rehearsal never touches them.
    const PUBLIC: [&str; 3] = [
        "Test SDF Network ; September 2015",
        "Test SDF Future Network ; October 2022",
        "Public Global Stellar Network ; September 2015",
    ];

    pub fn check_network(passphrase: &str) -> anyhow::Result<()> {
        if PUBLIC.contains(&passphrase) {
            anyhow::bail!("a rehearsal runs on a private network only, not on \"{passphrase}\"");
        }
        Ok(())
    }

    /// Puts the warning into every JSON answer, and `rehearsal` where the venue is named.
    pub fn label(app: Router) -> Router {
        app.layer(axum::middleware::map_response(mark))
    }

    async fn mark(res: Response) -> Response {
        let json = res.headers().get(header::CONTENT_TYPE).is_some_and(|t| t.as_bytes().starts_with(b"application/json"));
        if !json {
            return res;
        }
        let (mut head, body) = res.into_parts();
        let bytes = axum::body::to_bytes(body, 1 << 22).await.unwrap_or_default();
        let mut v: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        if let Some(o) = v.as_object_mut() {
            o.insert("warning".into(), json!(WARNING));
            if o.contains_key("venue") {
                o.insert("venue".into(), json!("rehearsal"));
            }
        }
        head.headers.remove(header::CONTENT_LENGTH);
        Response::from_parts(head, Body::from(v.to_string()))
    }
}

/// Local sanity check before going on chain: a TDX v4/v5 quote whose
/// report_data is exactly what we asked for.
pub fn check_quote_shape(q: &[u8], report_data: &[u8; 64]) -> anyhow::Result<()> {
    if q.len() < 48 + 584 {
        anyhow::bail!("quote too short ({} bytes)", q.len());
    }
    let version = u16::from_le_bytes([q[0], q[1]]);
    let tee = u32::from_le_bytes([q[4], q[5], q[6], q[7]]);
    if tee != 0x81 {
        anyhow::bail!("not a TDX quote (tee type {tee:#x})");
    }
    let at = match version {
        4 => 48,
        5 => 54,
        v => anyhow::bail!("unsupported quote version {v}"),
    };
    if &q[at + 520..at + 584] != report_data {
        anyhow::bail!("quote report_data does not match the session key binding");
    }
    Ok(())
}
