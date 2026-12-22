//! The TEE gate. The sequencer starts sessions only after it holds a real
//! Intel TDX quote, fetched from the dstack guest agent, whose report_data
//! commits to its freshly generated ed25519 session key.
//!
//! There is no simulator path: without a dstack socket the attested sequencer
//! reports `SETUP_REQUIRED` and refuses every session. The practice venue
//! (practice.rs, `--unattested-dev`) never comes through here: it has no quote,
//! uses another SessionHub, and is compiled out of this build by default.
use std::path::Path;

use serde::Deserialize;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub const SETUP_REQUIRED: &str = "Setup required: no TDX quote (run on Phala Cloud TDX)";

/// Where dstack mounts its guest agent (same order as the dstack SDK).
pub const SOCKET_PATHS: &[&str] = &[
    "/var/run/dstack.sock",
    "/run/dstack.sock",
    "/var/run/dstack/dstack.sock",
    "/run/dstack/dstack.sock",
];

#[derive(Debug, Clone)]
pub struct TdxQuote {
    pub quote: Vec<u8>,
    pub event_log: String,
    pub socket: String,
}

#[derive(Debug, Deserialize)]
struct GetQuoteResponse {
    quote: String,
    #[serde(default)]
    event_log: String,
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

/// Asks the dstack guest agent for a TDX quote over `report_data`.
pub async fn get_quote(socket: &str, report_data: &[u8; 64]) -> anyhow::Result<TdxQuote> {
    let body = serde_json::json!({ "report_data": hex::encode(report_data) }).to_string();
    let req = format!(
        "POST /GetQuote HTTP/1.1\r\nHost: dstack\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let mut stream = tokio::net::UnixStream::connect(socket).await?;
    stream.write_all(req.as_bytes()).await?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await?;
    let (status, body) = parse_http_response(&raw)?;
    if status != 200 {
        anyhow::bail!("dstack GetQuote returned HTTP {status}: {}", String::from_utf8_lossy(&body));
    }
    let r: GetQuoteResponse = serde_json::from_slice(&body)?;
    let quote = hex::decode(r.quote.trim_start_matches("0x"))?;
    check_quote_shape(&quote, report_data)?;
    Ok(TdxQuote {
        quote,
        event_log: r.event_log,
        socket: socket.to_string(),
    })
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
