//! Lathra SessionHub: private sessions whose sequencer is an Intel TDX enclave
//! that this contract attests ON CHAIN before it may move any funds.
//!
//! What runs here, on chain, for every quote (`verify_quote`, `register_enclave`):
//! 1. TDX quote v4/v5 header checks (TDX, ECDSA-P256 key, Intel QE vendor id).
//! 2. The quote signature over header+TD report, with the quote's attestation
//!    key (P-256, normalised to low-S on chain).
//! 3. The QE report binds that attestation key:
//!    `qe_report.report_data == sha256(attestation_key || qe_auth_data) || 0^32`.
//! 4. The QE report signature, with the PCK leaf certificate's key.
//! 5. The PCK chain: leaf <- Intel SGX PCK Platform/Processor CA <- Intel SGX
//!    Root CA, whose key and certificate hash are pinned in this contract.
//!    Issuer/subject names must chain, both certificates must be valid at the
//!    ledger's close time, and every signature is ecdsa-with-SHA256.
//! 6. The QE is Intel's TD quoting enclave (pinned MRSIGNER, ISVPRODID and
//!    masked attributes from Intel's TD_QE identity).
//! 7. `register_enclave` also needs: TD not in debug mode, the measurement
//!    sha256(MRTD||RTMR0..3) on the operator allowlist, and
//!    `report_data[0..32] == sha256("lathra/enclave/v2" || ed25519_key || sha256(ml_dsa_65_key))`.
//!
//! Post-quantum: every checkpoint and settlement carries a hybrid signature,
//! ed25519 AND ML-DSA-65 (FIPS 204, CAP-87 host function), both by keys the
//! quote bound. Both are verified here; either one failing rejects the call.
//!
//! Oracle: a session may name a SEP-40 price feed (Reflector). Then every
//! signed result names the mark price and its timestamp, and the contract
//! reads the feed at that timestamp and requires the same price.
//!
//! Two builds of this file exist, and they are two different contracts:
//! - the default build is the ATTESTED venue. The only way in for a signing key
//!   is `register_enclave`, which needs an Intel-signed quote;
//! - `--features practice` is the UNATTESTED practice venue. It has no
//!   `register_enclave` and no allowlist; `register_practice_key` lets anyone
//!   register a key they hold, so nothing about its operator is proven.
//! `venue()` says which one you are talking to. The practice entry point is
//! compiled out of the attested build, so no flag or admin call can turn it on.
//!
//! Session ids are derived from the creator and a caller-chosen salt, never
//! from a counter: a counter made two sessions opened in the same ledger fight
//! for one storage key, and the second one trapped on its own footprint. For the
//! same reason nothing that every `open_session` writes changes its size.
//!
//! What does NOT run here: CRL revocation, TCB level matching (TCB Info) and
//! QE TCB levels. `crates/verifier` checks those off chain with Intel's
//! collateral; docs/SECURITY.md lists exactly which check runs where.
#![no_std]

pub mod dcap;

use dcap::{Cert, ParseError, Quote};
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, symbol_short, token, xdr::ToXdr,
    Address, Bytes, BytesN, Env, Symbol, Vec,
};
#[cfg(not(feature = "practice"))]
use soroban_sdk::String;

// ------------------------------------------------------------ pinned Intel values

/// Intel SGX Root CA public key (SEC-1 uncompressed). Certificate SHA-256 below.
pub const INTEL_ROOT_PUBKEY: [u8; 65] = [
    0x04, 0x0b, 0xa9, 0xc4, 0xc0, 0xc0, 0xc8, 0x61, 0x93, 0xa3, 0xfe, 0x23, 0xd6, 0xb0, 0x2c, 0xda, 0x10, 0xa8,
    0xbb, 0xd4, 0xe8, 0x8e, 0x48, 0xb4, 0x45, 0x85, 0x61, 0xa3, 0x6e, 0x70, 0x55, 0x25, 0xf5, 0x67, 0x91, 0x8e,
    0x2e, 0xdc, 0x88, 0xe4, 0x0d, 0x86, 0x0b, 0xd0, 0xcc, 0x4e, 0xe2, 0x6a, 0xac, 0xc9, 0x88, 0xe5, 0x05, 0xa9,
    0x53, 0x55, 0x8c, 0x45, 0x3f, 0x6b, 0x09, 0x04, 0xae, 0x73, 0x94,
];
/// SHA-256 of the Intel SGX Root CA certificate (DER), as served by
/// https://certificates.trustedservices.intel.com/Intel_SGX_Provisioning_Certification_RootCA.cer
pub const INTEL_ROOT_CERT_SHA256: [u8; 32] = [
    0x44, 0xa0, 0x19, 0x6b, 0x2b, 0x99, 0xf8, 0x89, 0xb8, 0xe1, 0x49, 0xe9, 0x5b, 0x80, 0x7a, 0x35, 0x0e, 0x74,
    0x24, 0x96, 0x43, 0x99, 0xe8, 0x85, 0xa7, 0xcb, 0xb8, 0xcc, 0xfa, 0xb6, 0x74, 0xd3,
];
/// Intel TD_QE identity (from Intel PCS `qe/identity` for TDX).
pub const TD_QE_MRSIGNER: [u8; 32] = [
    0xdc, 0x9e, 0x2a, 0x7c, 0x6f, 0x94, 0x8f, 0x17, 0x47, 0x4e, 0x34, 0xa7, 0xfc, 0x43, 0xed, 0x03, 0x0f, 0x7c,
    0x15, 0x63, 0xf1, 0xba, 0xbd, 0xdf, 0x63, 0x40, 0xc8, 0x2e, 0x0e, 0x54, 0xa8, 0xc5,
];
pub const TD_QE_ISVPRODID: u16 = 2;
pub const TD_QE_ATTRIBUTES: [u8; 16] = [0x11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
pub const TD_QE_ATTRIBUTES_MASK: [u8; 16] = [0xfb, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0];
pub const TD_QE_MISCSELECT: [u8; 4] = [0, 0, 0, 0];
pub const TD_QE_MISCSELECT_MASK: [u8; 4] = [0xff, 0xff, 0xff, 0xff];

pub const ENCLAVE_DOMAIN: &[u8] = b"lathra/enclave/v2";
pub const SETTLE_DOMAIN: &[u8] = b"lathra/settle/v2";
pub const CHECKPOINT_DOMAIN: &[u8] = b"lathra/checkpoint/v2";
/// Session ids: first 8 bytes of sha256(domain || creator XDR || salt).
pub const SESSION_ID_DOMAIN: &[u8] = b"lathra/session-id/v3";
/// What a practice key signs to prove its operator holds it (practice build only).
#[cfg(feature = "practice")]
pub const PRACTICE_DOMAIN: &[u8] = b"lathra/practice-key/v1";
/// FIPS 204 context string for every Lathra ML-DSA signature.
pub const PQ_CONTEXT: &[u8] = b"lathra/v2";
pub const ML_DSA_65_PK_LEN: usize = 1952;
pub const ML_DSA_65_SIG_LEN: usize = 3309;

/// An attested enclave key must re-attest after this long.
pub const ENCLAVE_TTL_SECS: u64 = 7 * 86_400;
/// A practice key lasts this long (practice build only).
#[cfg(feature = "practice")]
pub const PRACTICE_TTL_SECS: u64 = 86_400;
pub const MIN_TIMEOUT_SECS: u64 = 60;
pub const MAX_TIMEOUT_SECS: u64 = 7 * 86_400;
pub const MIN_PLAYERS: u32 = 2;
pub const MAX_PLAYERS: u32 = 6;
/// The session's beacon round must be at least this many rounds in the future at open.
pub const BEACON_MIN_LEAD: u64 = 2;

/// How many ids each `recent_*` list keeps. The lists live under one fixed key
/// each, so two calls in the same ledger never predict each other's storage.
pub const RECENT_CAP: u32 = 48;

pub const MAX_QUOTE_LEN: usize = 8192;
const MAX_CERT_LEN: usize = 2048;

const DAY_LEDGERS: u32 = 17_280;
const KEEP_LEDGERS: u32 = 60 * DAY_LEDGERS;

// ------------------------------------------------------------ errors and types

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    QuoteTooLarge = 1,
    QuoteTruncated = 2,
    QuoteUnsupportedVersion = 3,
    QuoteUnsupportedKeyType = 4,
    QuoteNotTdx = 5,
    QuoteUnknownQeVendor = 6,
    QuoteUnsupportedBody = 7,
    QuoteUnsupportedCertData = 8,
    PckChainMalformed = 9,
    /// The QE report does not bind the quote's attestation key.
    QeReportDataMismatch = 10,
    /// The chain's root is not the pinned Intel SGX Root CA.
    PckRootNotIntel = 11,
    /// Issuer and subject names do not chain.
    PckIssuerMismatch = 12,
    /// The intermediate is not an Intel SGX PCK Platform/Processor CA.
    PckIntermediateNotIntelCa = 13,
    /// The leaf is not an Intel SGX PCK certificate.
    PckLeafNotPck = 14,
    /// A certificate in the chain is expired or not yet valid at ledger time.
    PckCertificateExpired = 15,
    /// The QE is not Intel's TD quoting enclave.
    QeIdentityMismatch = 16,
    /// The TD runs in debug mode: its memory is readable by the host.
    TdDebugMode = 17,
    MeasurementNotAllowed = 18,
    /// report_data does not commit to this session key.
    ReportDataMismatch = 19,
    /// This exact quote already registered an enclave key.
    QuoteAlreadyUsed = 20,
    UnknownEnclave = 21,
    EnclaveRevoked = 22,
    EnclaveExpired = 23,
    InvalidPlayers = 24,
    InvalidStake = 25,
    InvalidTimeout = 26,
    BeaconRoundNotInFuture = 27,
    UnknownSession = 28,
    NotAPlayer = 29,
    AlreadyDeposited = 30,
    SessionNotOpen = 31,
    /// Not every player has deposited yet.
    NotFunded = 32,
    /// The signed result's deadline has passed.
    DeadlinePassed = 33,
    /// The nonce is not the session's next nonce (replay or skip).
    BadNonce = 34,
    /// Payouts must cover every player, be >= 0 and sum to the pot.
    BadPayouts = 35,
    /// The session's drand round has not been verified on chain yet.
    BeaconRoundNotVerified = 36,
    /// refund() before the session's timeout.
    TimeoutNotReached = 37,
    /// The session timed out: only refund() is possible now.
    SessionTimedOut = 38,
    /// The result carries no ML-DSA-65 signature: hybrid signatures are mandatory.
    PqSignatureMissing = 39,
    /// The signed mark price is missing, unexpected, or not what the oracle
    /// recorded at the signed timestamp.
    OraclePriceMismatch = 40,
    /// This creator already used this salt: pick another one.
    SessionExists = 41,
    /// This ed25519 key is registered with a different ML-DSA-65 key (practice build).
    PracticeKeyTaken = 42,
}

impl From<ParseError> for Error {
    fn from(e: ParseError) -> Self {
        match e {
            ParseError::TooShort => Error::QuoteTruncated,
            ParseError::UnsupportedVersion => Error::QuoteUnsupportedVersion,
            ParseError::UnsupportedKeyType => Error::QuoteUnsupportedKeyType,
            ParseError::NotTdx => Error::QuoteNotTdx,
            ParseError::UnknownQeVendor => Error::QuoteUnknownQeVendor,
            ParseError::UnsupportedBodyType | ParseError::BodySizeMismatch => Error::QuoteUnsupportedBody,
            ParseError::UnsupportedCertType | ParseError::UnsupportedInnerCertType => {
                Error::QuoteUnsupportedCertData
            }
            ParseError::Pem | ParseError::Der => Error::PckChainMalformed,
        }
    }
}

/// The result of an on-chain quote verification.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attestation {
    pub quote_hash: BytesN<32>,
    pub version: u32,
    pub mrtd: BytesN<48>,
    pub rtmr0: BytesN<48>,
    pub rtmr1: BytesN<48>,
    pub rtmr2: BytesN<48>,
    pub rtmr3: BytesN<48>,
    /// sha256(MRTD || RTMR0 || RTMR1 || RTMR2 || RTMR3): the allowlist key.
    pub measurement: BytesN<32>,
    pub report_data: BytesN<64>,
    pub tee_tcb_svn: BytesN<16>,
    pub td_attributes: BytesN<8>,
    pub debug: bool,
    pub fmspc: BytesN<6>,
    pub qe_svn: u32,
    pub pce_svn: u32,
    pub qe_isvsvn: u32,
    pub pck_not_after: u64,
    pub verified_at: u64,
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Enclave {
    /// ed25519 key generated inside the TD; it signs checkpoints and settlements.
    pub session_key: BytesN<32>,
    pub measurement: BytesN<32>,
    pub quote_hash: BytesN<32>,
    pub fmspc: BytesN<6>,
    /// sha256 of the ML-DSA-65 public key bound in the same quote.
    pub pq_key_hash: BytesN<32>,
    pub registered_at: u64,
    pub expires_at: u64,
    pub revoked: bool,
    /// true: an Intel-signed quote bound this key. false: practice key, nothing is proven.
    pub attested: bool,
}

#[cfg(not(feature = "practice"))]
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Measurement {
    pub label: String,
    pub allowed: bool,
    pub updated_at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Settled = 1,
    Refunded = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Session {
    pub id: u64,
    pub creator: Address,
    /// The enclave key that must sign this session's result.
    pub enclave: BytesN<32>,
    pub token: Address,
    pub players: Vec<Address>,
    pub deposited: Vec<bool>,
    pub stake: i128,
    /// drand quicknet round fixed at open; it was in the future then.
    pub beacon_round: u64,
    /// The enclave's commitment to its secret seed, made before the round existed.
    pub seed_commitment: BytesN<32>,
    pub state_root: BytesN<32>,
    pub nonce: u64,
    pub opened_at: u64,
    pub timeout_at: u64,
    pub status: Status,
    pub payouts: Vec<i128>,
    /// SEP-40 price feed whose price every signed result must match (perps), if any.
    pub oracle: Oracle,
    /// The mark price of the latest checkpoint or settlement (0 if none).
    pub mark: PricePoint,
}

/// The session's price source.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Oracle {
    /// No price: results must carry price 0 and timestamp 0.
    None,
    /// A SEP-40 feed: results must carry exactly its price at their timestamp.
    Sep40(OracleRef),
}

/// A SEP-40 feed (e.g. Reflector) and the asset symbol to read, e.g. `XLM`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleRef {
    pub contract: Address,
    pub asset: Symbol,
}

/// A price as the oracle stores it (its own decimals) and its timestamp.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PricePoint {
    pub price: i128,
    pub timestamp: u64,
}

/// SEP-40 asset, as Reflector declares it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OracleAsset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 price record, as Reflector declares it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "OracleClient")]
pub trait Sep40 {
    fn price(env: Env, asset: OracleAsset, timestamp: u64) -> Option<PriceData>;
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Beacon,
    Measurement(BytesN<32>),
    Attestation(BytesN<32>),
    AttestationCount,
    RecentAttestations,
    QuoteUsed(BytesN<32>),
    Enclave(BytesN<32>),
    PqKey(BytesN<32>),
    EnclaveCount,
    RecentEnclaves,
    Session(u64),
    SessionCount,
    RecentSessions,
}

#[contractclient(name = "BeaconClient")]
pub trait BeaconApi {
    fn current_round(env: Env) -> u64;
    fn randomness(env: Env, round: u64) -> Option<BytesN<32>>;
}

// ------------------------------------------------------------ events

#[contractevent(topics = ["lathra", "attested"])]
pub struct QuoteVerified {
    #[topic]
    pub quote_hash: BytesN<32>,
    pub measurement: BytesN<32>,
    pub fmspc: BytesN<6>,
    pub debug: bool,
}

#[cfg(not(feature = "practice"))]
#[contractevent(topics = ["lathra", "enclave"])]
pub struct EnclaveRegistered {
    #[topic]
    pub session_key: BytesN<32>,
    pub measurement: BytesN<32>,
    pub quote_hash: BytesN<32>,
    pub expires_at: u64,
}

#[cfg(feature = "practice")]
#[contractevent(topics = ["lathra", "practice"])]
pub struct PracticeKeyRegistered {
    #[topic]
    pub session_key: BytesN<32>,
    pub expires_at: u64,
}

#[contractevent(topics = ["lathra", "opened"])]
pub struct SessionOpened {
    #[topic]
    pub id: u64,
    pub enclave: BytesN<32>,
    pub token: Address,
    pub stake: i128,
    pub beacon_round: u64,
    pub timeout_at: u64,
}

#[contractevent(topics = ["lathra", "deposit"])]
pub struct Deposited {
    #[topic]
    pub id: u64,
    pub player: Address,
    pub amount: i128,
}

#[contractevent(topics = ["lathra", "checkpoint"])]
pub struct Checkpointed {
    #[topic]
    pub id: u64,
    pub nonce: u64,
    pub state_root: BytesN<32>,
    pub mark: PricePoint,
}

#[contractevent(topics = ["lathra", "settled"])]
pub struct Settled {
    #[topic]
    pub id: u64,
    pub nonce: u64,
    pub state_root: BytesN<32>,
    pub payouts: Vec<i128>,
    pub mark: PricePoint,
}

#[contractevent(topics = ["lathra", "refunded"])]
pub struct Refunded {
    #[topic]
    pub id: u64,
    pub total: i128,
}

// ------------------------------------------------------------ quote verification

fn bn<const N: usize>(env: &Env, s: &[u8]) -> BytesN<N> {
    let mut a = [0u8; N];
    a.copy_from_slice(&s[..N]);
    BytesN::from_array(env, &a)
}

fn sha(env: &Env, data: &[u8]) -> soroban_sdk::crypto::Hash<32> {
    env.crypto().sha256(&Bytes::from_slice(env, data))
}

/// P-256 check through the host. `sig` is normalised to low-S first.
fn p256_verify(env: &Env, pubkey65: &[u8], signed: &[u8], sig: &[u8]) {
    let mut s = [0u8; 64];
    s.copy_from_slice(&sig[..64]);
    dcap::normalize_low_s(&mut s);
    let digest = sha(env, signed);
    env.crypto()
        .secp256r1_verify(&bn::<65>(env, pubkey65), &digest, &BytesN::from_array(env, &s));
}

fn masked_eq(value: &[u8], expected: &[u8], mask: &[u8]) -> bool {
    value.iter().zip(expected).zip(mask).all(|((v, e), m)| v & m == e & m)
}

/// Runs every on-chain check on a TDX quote and returns what it attests.
pub fn verify_tdx_quote(env: &Env, quote: &Bytes) -> Result<Attestation, Error> {
    let len = quote.len() as usize;
    if len > MAX_QUOTE_LEN {
        return Err(Error::QuoteTooLarge);
    }
    let mut buf = [0u8; MAX_QUOTE_LEN];
    quote.copy_into_slice(&mut buf[..len]);
    let q = Quote::parse(&buf[..len])?;

    // (1) quote signature by the attestation key
    let ak = dcap::sec1_uncompressed(q.attestation_key);
    p256_verify(env, &ak, q.signed, q.signature);

    // (2) the QE report binds the attestation key
    let mut bind = [0u8; 64 + 512];
    let ad = q.qe_auth_data;
    if ad.len() > 512 {
        return Err(Error::QuoteUnsupportedCertData);
    }
    bind[..64].copy_from_slice(q.attestation_key);
    bind[64..64 + ad.len()].copy_from_slice(ad);
    let expected = sha(env, &bind[..64 + ad.len()]).to_array();
    let rd = q.qe_field(dcap::QE_REPORT_DATA);
    if rd[..32] != expected || rd[32..].iter().any(|b| *b != 0) {
        return Err(Error::QeReportDataMismatch);
    }

    // (3) PCK chain: leaf, intermediate, root (PEM inside the quote)
    let mut leaf_buf = [0u8; MAX_CERT_LEN];
    let mut ca_buf = [0u8; MAX_CERT_LEN];
    let mut root_buf = [0u8; MAX_CERT_LEN];
    let mut pos = 0usize;
    let pem = q.pck_chain_pem;
    let leaf_len = dcap::next_pem_cert(pem, &mut pos, &mut leaf_buf)?.ok_or(Error::PckChainMalformed)?;
    let ca_len = dcap::next_pem_cert(pem, &mut pos, &mut ca_buf)?.ok_or(Error::PckChainMalformed)?;
    let root_len = dcap::next_pem_cert(pem, &mut pos, &mut root_buf)?.ok_or(Error::PckChainMalformed)?;

    if sha(env, &root_buf[..root_len]).to_array() != INTEL_ROOT_CERT_SHA256 {
        return Err(Error::PckRootNotIntel);
    }
    let root = Cert::parse(&root_buf[..root_len])?;
    let ca = Cert::parse(&ca_buf[..ca_len])?;
    let leaf = Cert::parse(&leaf_buf[..leaf_len])?;
    if ca.issuer != root.subject || leaf.issuer != ca.subject {
        return Err(Error::PckIssuerMismatch);
    }
    if !(dcap::contains(ca.subject, b"Intel SGX PCK Platform CA")
        || dcap::contains(ca.subject, b"Intel SGX PCK Processor CA"))
    {
        return Err(Error::PckIntermediateNotIntelCa);
    }
    if !dcap::contains(leaf.subject, b"Intel SGX PCK Certificate") {
        return Err(Error::PckLeafNotPck);
    }
    let now = env.ledger().timestamp();
    for c in [&ca, &leaf] {
        if now < c.not_before || now > c.not_after {
            return Err(Error::PckCertificateExpired);
        }
    }
    p256_verify(env, &INTEL_ROOT_PUBKEY, ca.tbs, &ca.signature);
    p256_verify(env, ca.public_key, leaf.tbs, &leaf.signature);

    // (4) the QE report is signed by the PCK leaf
    p256_verify(env, leaf.public_key, q.qe_report, q.qe_report_signature);

    // (5) the QE is Intel's TD quoting enclave
    let isvprodid = u16::from_le_bytes([q.qe_report[256], q.qe_report[257]]);
    if q.qe_field(dcap::QE_MRSIGNER) != TD_QE_MRSIGNER
        || isvprodid != TD_QE_ISVPRODID
        || !masked_eq(q.qe_field(dcap::QE_ATTRIBUTES), &TD_QE_ATTRIBUTES, &TD_QE_ATTRIBUTES_MASK)
        || !masked_eq(q.qe_field(dcap::QE_MISCSELECT), &TD_QE_MISCSELECT, &TD_QE_MISCSELECT_MASK)
    {
        return Err(Error::QeIdentityMismatch);
    }

    let mut m = [0u8; 48 * 5];
    m[..48].copy_from_slice(q.report_field(dcap::TD_MRTD));
    m[48..96].copy_from_slice(q.report_field(dcap::TD_RTMR0));
    m[96..144].copy_from_slice(q.report_field(dcap::TD_RTMR1));
    m[144..192].copy_from_slice(q.report_field(dcap::TD_RTMR2));
    m[192..].copy_from_slice(q.report_field(dcap::TD_RTMR3));
    let attrs = q.report_field(dcap::TD_ATTRIBUTES);
    let isvsvn = q.qe_field(dcap::QE_ISVSVN);

    Ok(Attestation {
        quote_hash: sha(env, &buf[..len]).to_bytes(),
        version: q.version as u32,
        mrtd: bn(env, q.report_field(dcap::TD_MRTD)),
        rtmr0: bn(env, q.report_field(dcap::TD_RTMR0)),
        rtmr1: bn(env, q.report_field(dcap::TD_RTMR1)),
        rtmr2: bn(env, q.report_field(dcap::TD_RTMR2)),
        rtmr3: bn(env, q.report_field(dcap::TD_RTMR3)),
        measurement: sha(env, &m).to_bytes(),
        report_data: bn(env, q.report_field(dcap::TD_REPORT_DATA)),
        tee_tcb_svn: bn(env, q.report_field(dcap::TD_TEE_TCB_SVN)),
        td_attributes: bn(env, attrs),
        // TUD byte: bit 0 is DEBUG; any TUD bit set means the TD is untrusted.
        debug: attrs[0] != 0,
        fmspc: BytesN::from_array(env, &leaf.fmspc().ok_or(Error::PckLeafNotPck)?),
        qe_svn: q.qe_svn as u32,
        pce_svn: q.pce_svn as u32,
        qe_isvsvn: u16::from_le_bytes([isvsvn[0], isvsvn[1]]) as u32,
        pck_not_after: leaf.not_after,
        verified_at: now,
        ledger: env.ledger().sequence(),
    })
}

// ------------------------------------------------------------ signed messages

fn contract_id(env: &Env) -> [u8; 32] {
    // ScVal::Address(ScAddress::Contract(id)) XDR ends with the 32-byte contract id.
    let x = env.current_contract_address().to_xdr(env);
    let mut id = [0u8; 32];
    x.slice(x.len() - 32..).copy_into_slice(&mut id);
    id
}

/// domain || network_id || hub_contract_id || session_id || nonce || deadline || state_root || price || price_ts
fn base_message(env: &Env, domain: &[u8], id: u64, nonce: u64, deadline: u64, root: &BytesN<32>, mark: &PricePoint) -> Bytes {
    let mut b = Bytes::from_slice(env, domain);
    b.extend_from_array(&env.ledger().network_id().to_array());
    b.extend_from_array(&contract_id(env));
    b.extend_from_array(&id.to_be_bytes());
    b.extend_from_array(&nonce.to_be_bytes());
    b.extend_from_array(&deadline.to_be_bytes());
    b.extend_from_array(&root.to_array());
    b.extend_from_array(&mark.price.to_be_bytes());
    b.extend_from_array(&mark.timestamp.to_be_bytes());
    b
}

/// The 32-byte digest the enclave signs (ed25519 + ML-DSA-65) to checkpoint a session.
pub fn checkpoint_digest(env: &Env, id: u64, nonce: u64, deadline: u64, root: &BytesN<32>, mark: &PricePoint) -> BytesN<32> {
    let b = base_message(env, CHECKPOINT_DOMAIN, id, nonce, deadline, root, mark);
    env.crypto().sha256(&b).to_bytes()
}

/// The 32-byte digest the enclave signs (ed25519 + ML-DSA-65) to settle a session:
/// base fields, then the drand randomness, the player count and each payout (i128 BE).
#[allow(clippy::too_many_arguments)]
pub fn settle_digest(
    env: &Env,
    id: u64,
    nonce: u64,
    deadline: u64,
    root: &BytesN<32>,
    mark: &PricePoint,
    randomness: &BytesN<32>,
    payouts: &Vec<i128>,
) -> BytesN<32> {
    let mut b = base_message(env, SETTLE_DOMAIN, id, nonce, deadline, root, mark);
    b.extend_from_array(&randomness.to_array());
    b.extend_from_array(&payouts.len().to_be_bytes());
    for p in payouts.iter() {
        b.extend_from_array(&p.to_be_bytes());
    }
    env.crypto().sha256(&b).to_bytes()
}

/// report_data[0..32] an enclave's quote must carry: it binds the ed25519 key
/// and the ML-DSA-65 key together.
pub fn enclave_binding(env: &Env, session_key: &BytesN<32>, pq_key: &BytesN<1952>) -> BytesN<32> {
    let pq_hash = env.crypto().sha256(&Bytes::from_array(env, &pq_key.to_array()));
    let mut pre = Bytes::from_slice(env, ENCLAVE_DOMAIN);
    pre.extend_from_array(&session_key.to_array());
    pre.extend_from_array(&pq_hash.to_array());
    env.crypto().sha256(&pre).to_bytes()
}

/// Verifies the hybrid signature: ed25519 by `ed_key` AND ML-DSA-65 by `pq_key`,
/// both over the same 32-byte digest. A failed check aborts the call.
fn verify_hybrid(
    env: &Env,
    digest: &BytesN<32>,
    ed_key: &BytesN<32>,
    signature: &BytesN<64>,
    pq_key: &BytesN<1952>,
    pq_signature: &Option<BytesN<3309>>,
) -> Result<(), Error> {
    let pq_sig = pq_signature.as_ref().ok_or(Error::PqSignatureMissing)?;
    let msg = Bytes::from_array(env, &digest.to_array());
    env.crypto().ed25519_verify(ed_key, &msg, signature);
    env.crypto()
        .ml_dsa_65_verify(pq_key, &msg, pq_sig, &Bytes::from_slice(env, PQ_CONTEXT));
    Ok(())
}

/// The mark price a signed result names must be exactly the oracle's record.
fn check_mark(env: &Env, s: &Session, mark: &PricePoint) -> Result<(), Error> {
    match &s.oracle {
        Oracle::None => {
            if mark.price != 0 || mark.timestamp != 0 {
                return Err(Error::OraclePriceMismatch);
            }
        }
        Oracle::Sep40(o) => {
            let rec = OracleClient::new(env, &o.contract).price(&OracleAsset::Other(o.asset.clone()), &mark.timestamp);
            match rec {
                Some(p) if p.price == mark.price && p.timestamp == mark.timestamp => {}
                _ => return Err(Error::OraclePriceMismatch),
            }
        }
    }
    Ok(())
}

fn pq_key(env: &Env, session_key: &BytesN<32>) -> Result<BytesN<1952>, Error> {
    env.storage()
        .persistent()
        .get(&Key::PqKey(session_key.clone()))
        .ok_or(Error::UnknownEnclave)
}

// ------------------------------------------------------------ storage helpers

fn bump<K: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &K) {
    env.storage().persistent().extend_ttl(key, KEEP_LEDGERS, KEEP_LEDGERS);
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(KEEP_LEDGERS, KEEP_LEDGERS);
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&Key::Admin).unwrap()
}

fn load_session(env: &Env, id: u64) -> Result<Session, Error> {
    env.storage().persistent().get(&Key::Session(id)).ok_or(Error::UnknownSession)
}

fn save_session(env: &Env, s: &Session) {
    let key = Key::Session(s.id);
    env.storage().persistent().set(&key, s);
    bump(env, &key);
    bump_instance(env);
}

fn active_enclave(env: &Env, key: &BytesN<32>) -> Result<Enclave, Error> {
    let e: Enclave = env
        .storage()
        .persistent()
        .get(&Key::Enclave(key.clone()))
        .ok_or(Error::UnknownEnclave)?;
    if e.revoked {
        return Err(Error::EnclaveRevoked);
    }
    if env.ledger().timestamp() >= e.expires_at {
        return Err(Error::EnclaveExpired);
    }
    Ok(e)
}

/// Prepends `v` to the list under `key` and drops the oldest. The stored list
/// always holds RECENT_CAP entries (`blank` until filled), so its size never
/// changes: a transaction pays for the bytes its simulation saw, and a list that
/// grew under another transaction in the same ledger would exceed that limit.
fn push_recent<T>(env: &Env, key: &Key, v: T, blank: T)
where
    T: Clone + soroban_sdk::IntoVal<Env, soroban_sdk::Val> + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
{
    let mut list: Vec<T> = env.storage().persistent().get(key).unwrap_or_else(|| {
        let mut empty = Vec::new(env);
        for _ in 0..RECENT_CAP {
            empty.push_back(blank.clone());
        }
        empty
    });
    list.pop_back();
    list.push_front(v);
    env.storage().persistent().set(key, &list);
    bump(env, key);
}

fn recent<T>(env: &Env, key: &Key, blank: T) -> Vec<T>
where
    T: PartialEq + soroban_sdk::IntoVal<Env, soroban_sdk::Val> + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
{
    let mut list: Vec<T> = env.storage().persistent().get(key).unwrap_or(Vec::new(env));
    while list.last().is_some_and(|v| v == blank) {
        list.pop_back();
    }
    list
}

fn no_hash(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0; 32])
}

fn count<T>(env: &Env, key: &Key, next: impl Fn(T) -> T, zero: T)
where
    T: soroban_sdk::IntoVal<Env, soroban_sdk::Val> + soroban_sdk::TryFromVal<Env, soroban_sdk::Val>,
{
    let n: T = env.storage().instance().get(key).unwrap_or(zero);
    env.storage().instance().set(key, &next(n));
}

/// Stores a newly trusted signing key and its ML-DSA-65 half.
fn save_enclave(env: &Env, e: &Enclave, pq_key: &BytesN<1952>, is_new: bool) {
    if is_new {
        count(env, &Key::EnclaveCount, |n: u32| n + 1, 0);
        push_recent(env, &Key::RecentEnclaves, e.session_key.clone(), no_hash(env));
    }
    let key = Key::Enclave(e.session_key.clone());
    env.storage().persistent().set(&key, e);
    bump(env, &key);
    let pk = Key::PqKey(e.session_key.clone());
    env.storage().persistent().set(&pk, pq_key);
    bump(env, &pk);
    bump_instance(env);
}

/// First 8 bytes of sha256(domain || creator XDR || salt), big endian.
pub fn session_id(env: &Env, creator: &Address, salt: &BytesN<32>) -> u64 {
    let mut pre = Bytes::from_slice(env, SESSION_ID_DOMAIN);
    pre.append(&creator.to_xdr(env));
    pre.extend_from_array(&salt.to_array());
    let h = env.crypto().sha256(&pre).to_array();
    let mut id = [0u8; 8];
    id.copy_from_slice(&h[..8]);
    u64::from_be_bytes(id)
}

/// The digest a practice key pair signs to register: it names this network and
/// this contract, so the proof cannot be replayed on another hub.
#[cfg(feature = "practice")]
pub fn practice_digest(env: &Env, session_key: &BytesN<32>, pq_key: &BytesN<1952>) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, PRACTICE_DOMAIN);
    b.extend_from_array(&env.ledger().network_id().to_array());
    b.extend_from_array(&contract_id(env));
    b.extend_from_array(&session_key.to_array());
    b.extend_from_array(&env.crypto().sha256(&Bytes::from_array(env, &pq_key.to_array())).to_array());
    env.crypto().sha256(&b).to_bytes()
}

fn record_attestation(env: &Env, a: &Attestation) {
    let key = Key::Attestation(a.quote_hash.clone());
    if !env.storage().persistent().has(&key) {
        count(env, &Key::AttestationCount, |n: u32| n + 1, 0);
        push_recent(env, &Key::RecentAttestations, a.quote_hash.clone(), no_hash(env));
    }
    env.storage().persistent().set(&key, a);
    bump(env, &key);
    bump_instance(env);
    QuoteVerified {
        quote_hash: a.quote_hash.clone(),
        measurement: a.measurement.clone(),
        fmspc: a.fmspc.clone(),
        debug: a.debug,
    }
    .publish(env);
}

// ------------------------------------------------------------ contract

#[contract]
pub struct SessionHub;

#[contractimpl]
impl SessionHub {
    pub fn __constructor(env: Env, admin: Address, beacon: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Beacon, &beacon);
        env.storage().instance().set(&Key::SessionCount, &0u64);
        bump_instance(&env);
    }

    // ---------------------------------------------------------- attestation

    /// Verifies a TDX quote on chain (see the module docs for the exact checks)
    /// and records the result. Permissionless; it grants nothing by itself.
    pub fn verify_quote(env: Env, quote: Bytes) -> Result<Attestation, Error> {
        let a = verify_tdx_quote(&env, &quote)?;
        record_attestation(&env, &a);
        Ok(a)
    }

    // ---------------------------------------------------------- sessions

    /// Opens a session. The enclave does not have to be attested yet (it may
    /// attest while players join), but nothing settles until it is.
    ///
    /// The id is `session_id_for(creator, salt)`: known before the call, and
    /// independent of any other session opened in the same ledger. A salt this
    /// creator already used fails with `SessionExists`.
    #[allow(clippy::too_many_arguments)]
    pub fn open_session(
        env: Env,
        creator: Address,
        enclave: BytesN<32>,
        token: Address,
        players: Vec<Address>,
        stake: i128,
        beacon_round: u64,
        seed_commitment: BytesN<32>,
        timeout_secs: u64,
        oracle: Oracle,
        salt: BytesN<32>,
    ) -> Result<u64, Error> {
        creator.require_auth();
        let n = players.len();
        if !(MIN_PLAYERS..=MAX_PLAYERS).contains(&n) {
            return Err(Error::InvalidPlayers);
        }
        for i in 0..n {
            for j in (i + 1)..n {
                if players.get_unchecked(i) == players.get_unchecked(j) {
                    return Err(Error::InvalidPlayers);
                }
            }
        }
        if stake <= 0 {
            return Err(Error::InvalidStake);
        }
        if !(MIN_TIMEOUT_SECS..=MAX_TIMEOUT_SECS).contains(&timeout_secs) {
            return Err(Error::InvalidTimeout);
        }
        let beacon: Address = env.storage().instance().get(&Key::Beacon).unwrap();
        let current = BeaconClient::new(&env, &beacon).current_round();
        if beacon_round < current + BEACON_MIN_LEAD {
            return Err(Error::BeaconRoundNotInFuture);
        }
        let id = session_id(&env, &creator, &salt);
        if env.storage().persistent().has(&Key::Session(id)) {
            return Err(Error::SessionExists);
        }
        count(&env, &Key::SessionCount, |n: u64| n + 1, 0);
        push_recent(&env, &Key::RecentSessions, id, 0u64);
        let now = env.ledger().timestamp();
        let mut deposited = Vec::new(&env);
        for _ in 0..n {
            deposited.push_back(false);
        }
        let s = Session {
            id,
            creator,
            enclave: enclave.clone(),
            token: token.clone(),
            players,
            deposited,
            stake,
            beacon_round,
            seed_commitment,
            state_root: BytesN::from_array(&env, &[0u8; 32]),
            nonce: 0,
            opened_at: now,
            timeout_at: now + timeout_secs,
            status: Status::Open,
            payouts: Vec::new(&env),
            oracle,
            mark: PricePoint { price: 0, timestamp: 0 },
        };
        save_session(&env, &s);
        SessionOpened {
            id,
            enclave,
            token,
            stake,
            beacon_round,
            timeout_at: s.timeout_at,
        }
        .publish(&env);
        Ok(id)
    }

    /// A player escrows their stake (a SAC/SEP-41 token transfer into the hub).
    pub fn deposit(env: Env, id: u64, player: Address) -> Result<(), Error> {
        player.require_auth();
        let mut s = load_session(&env, id)?;
        if s.status != Status::Open {
            return Err(Error::SessionNotOpen);
        }
        if env.ledger().timestamp() >= s.timeout_at {
            return Err(Error::SessionTimedOut);
        }
        let idx = s.players.first_index_of(&player).ok_or(Error::NotAPlayer)?;
        if s.deposited.get_unchecked(idx) {
            return Err(Error::AlreadyDeposited);
        }
        token::Client::new(&env, &s.token).transfer(&player, &env.current_contract_address(), &s.stake);
        s.deposited.set(idx, true);
        save_session(&env, &s);
        Deposited {
            id,
            player,
            amount: s.stake,
        }
        .publish(&env);
        Ok(())
    }

    /// Commits an intermediate state root (e.g. FHE ciphertext digests) signed by the enclave.
    pub fn checkpoint(
        env: Env,
        id: u64,
        state_root: BytesN<32>,
        nonce: u64,
        deadline: u64,
        mark: PricePoint,
        signature: BytesN<64>,
        pq_signature: Option<BytesN<3309>>,
    ) -> Result<(), Error> {
        let mut s = load_session(&env, id)?;
        if s.status != Status::Open {
            return Err(Error::SessionNotOpen);
        }
        let now = env.ledger().timestamp();
        if now >= s.timeout_at {
            return Err(Error::SessionTimedOut);
        }
        if now > deadline {
            return Err(Error::DeadlinePassed);
        }
        if nonce != s.nonce + 1 {
            return Err(Error::BadNonce);
        }
        active_enclave(&env, &s.enclave)?;
        check_mark(&env, &s, &mark)?;
        let digest = checkpoint_digest(&env, id, nonce, deadline, &state_root, &mark);
        verify_hybrid(&env, &digest, &s.enclave, &signature, &pq_key(&env, &s.enclave)?, &pq_signature)?;
        s.state_root = state_root.clone();
        s.nonce = nonce;
        s.mark = mark.clone();
        save_session(&env, &s);
        Checkpointed { id, nonce, state_root, mark }.publish(&env);
        Ok(())
    }

    /// Pays out a result signed by the session's attested enclave. One call,
    /// one transaction: every player's payout moves here.
    pub fn settle(
        env: Env,
        id: u64,
        payouts: Vec<i128>,
        state_root: BytesN<32>,
        nonce: u64,
        deadline: u64,
        mark: PricePoint,
        signature: BytesN<64>,
        pq_signature: Option<BytesN<3309>>,
    ) -> Result<(), Error> {
        let mut s = load_session(&env, id)?;
        if s.status != Status::Open {
            return Err(Error::SessionNotOpen);
        }
        let now = env.ledger().timestamp();
        if now >= s.timeout_at {
            return Err(Error::SessionTimedOut);
        }
        if now > deadline {
            return Err(Error::DeadlinePassed);
        }
        if s.deposited.iter().any(|d| !d) {
            return Err(Error::NotFunded);
        }
        if nonce != s.nonce + 1 {
            return Err(Error::BadNonce);
        }
        let n = s.players.len();
        if payouts.len() != n {
            return Err(Error::BadPayouts);
        }
        let mut sum: i128 = 0;
        for p in payouts.iter() {
            if p < 0 {
                return Err(Error::BadPayouts);
            }
            sum = sum.checked_add(p).ok_or(Error::BadPayouts)?;
        }
        if sum != s.stake * n as i128 {
            return Err(Error::BadPayouts);
        }
        active_enclave(&env, &s.enclave)?;
        let beacon: Address = env.storage().instance().get(&Key::Beacon).unwrap();
        let randomness = BeaconClient::new(&env, &beacon)
            .randomness(&s.beacon_round)
            .ok_or(Error::BeaconRoundNotVerified)?;
        check_mark(&env, &s, &mark)?;
        let digest = settle_digest(&env, id, nonce, deadline, &state_root, &mark, &randomness, &payouts);
        verify_hybrid(&env, &digest, &s.enclave, &signature, &pq_key(&env, &s.enclave)?, &pq_signature)?;

        s.status = Status::Settled;
        s.state_root = state_root.clone();
        s.nonce = nonce;
        s.payouts = payouts.clone();
        s.mark = mark.clone();
        save_session(&env, &s);
        let tok = token::Client::new(&env, &s.token);
        let me = env.current_contract_address();
        for i in 0..n {
            let amount = payouts.get_unchecked(i);
            if amount > 0 {
                tok.transfer(&me, &s.players.get_unchecked(i), &amount);
            }
        }
        Settled {
            id,
            nonce,
            state_root,
            payouts,
            mark,
        }
        .publish(&env);
        Ok(())
    }

    /// Liveness exit: after the timeout, every deposit goes back to its player.
    /// Anyone may call it; funds only ever return to the depositors.
    pub fn refund(env: Env, id: u64) -> Result<i128, Error> {
        let mut s = load_session(&env, id)?;
        if s.status != Status::Open {
            return Err(Error::SessionNotOpen);
        }
        if env.ledger().timestamp() < s.timeout_at {
            return Err(Error::TimeoutNotReached);
        }
        s.status = Status::Refunded;
        save_session(&env, &s);
        let tok = token::Client::new(&env, &s.token);
        let me = env.current_contract_address();
        let mut total = 0i128;
        for i in 0..s.players.len() {
            if s.deposited.get_unchecked(i) {
                tok.transfer(&me, &s.players.get_unchecked(i), &s.stake);
                total += s.stake;
            }
        }
        Refunded { id, total }.publish(&env);
        Ok(total)
    }

    // ---------------------------------------------------------- views

    pub fn admin(env: Env) -> Address {
        admin(&env)
    }

    pub fn beacon(env: Env) -> Address {
        env.storage().instance().get(&Key::Beacon).unwrap()
    }

    pub fn get_session(env: Env, id: u64) -> Result<Session, Error> {
        load_session(&env, id)
    }

    /// Which contract this is: `attested` (keys need an Intel-signed quote) or
    /// `practice` (anyone's key; the operator can see the orders).
    pub fn venue(_env: Env) -> Symbol {
        if cfg!(feature = "practice") {
            symbol_short!("practice")
        } else {
            symbol_short!("attested")
        }
    }

    /// The id `open_session` will give this creator and salt.
    pub fn session_id_for(env: Env, creator: Address, salt: BytesN<32>) -> u64 {
        session_id(&env, &creator, &salt)
    }

    /// The newest session ids, newest first (up to RECENT_CAP).
    pub fn recent_sessions(env: Env) -> Vec<u64> {
        recent(&env, &Key::RecentSessions, 0u64)
    }

    pub fn session_count(env: Env) -> u64 {
        env.storage().instance().get(&Key::SessionCount).unwrap_or(0)
    }

    pub fn get_enclave(env: Env, session_key: BytesN<32>) -> Option<Enclave> {
        env.storage().persistent().get(&Key::Enclave(session_key))
    }

    pub fn enclave_count(env: Env) -> u32 {
        env.storage().instance().get(&Key::EnclaveCount).unwrap_or(0)
    }

    /// The newest registered signing keys, newest first (up to RECENT_CAP).
    pub fn recent_enclaves(env: Env) -> Vec<BytesN<32>> {
        recent(&env, &Key::RecentEnclaves, no_hash(&env))
    }

    pub fn get_attestation(env: Env, quote_hash: BytesN<32>) -> Option<Attestation> {
        env.storage().persistent().get(&Key::Attestation(quote_hash))
    }

    pub fn attestation_count(env: Env) -> u32 {
        env.storage().instance().get(&Key::AttestationCount).unwrap_or(0)
    }

    /// The newest verified quotes, newest first (up to RECENT_CAP).
    pub fn recent_attestations(env: Env) -> Vec<BytesN<32>> {
        recent(&env, &Key::RecentAttestations, no_hash(&env))
    }

    /// The digest an enclave must sign to settle (helper for SDKs and tests).
    pub fn settle_digest(
        env: Env,
        id: u64,
        payouts: Vec<i128>,
        state_root: BytesN<32>,
        nonce: u64,
        deadline: u64,
        mark: PricePoint,
    ) -> Result<BytesN<32>, Error> {
        let s = load_session(&env, id)?;
        let beacon: Address = env.storage().instance().get(&Key::Beacon).unwrap();
        let randomness = BeaconClient::new(&env, &beacon)
            .randomness(&s.beacon_round)
            .ok_or(Error::BeaconRoundNotVerified)?;
        Ok(settle_digest(&env, id, nonce, deadline, &state_root, &mark, &randomness, &payouts))
    }

    /// Runs settle's oracle check alone: true if `mark` is exactly the price
    /// the session's SEP-40 feed recorded at `mark.timestamp` (reads the feed
    /// with a cross-contract call). Pure; it stores nothing.
    pub fn verify_mark(env: Env, id: u64, mark: PricePoint) -> Result<bool, Error> {
        let s = load_session(&env, id)?;
        check_mark(&env, &s, &mark)?;
        Ok(true)
    }

    /// The ML-DSA-65 public key an enclave registered with (its hash is in `get_enclave`).
    pub fn get_pq_key(env: Env, session_key: BytesN<32>) -> Option<BytesN<1952>> {
        env.storage().persistent().get(&Key::PqKey(session_key))
    }

    /// The report_data[0..32] a quote must carry to register this key pair.
    pub fn binding_for(env: Env, session_key: BytesN<32>, pq_key: BytesN<1952>) -> BytesN<32> {
        enclave_binding(&env, &session_key, &pq_key)
    }

    /// Checks a hybrid (ed25519 + ML-DSA-65) signature over a 32-byte digest,
    /// exactly as checkpoint/settle do. Pure; it stores nothing. Used to
    /// measure the on-chain cost of the PQ check and by SDKs to self-test.
    pub fn check_hybrid_signature(
        env: Env,
        digest: BytesN<32>,
        ed_key: BytesN<32>,
        signature: BytesN<64>,
        pq_key: BytesN<1952>,
        pq_signature: Option<BytesN<3309>>,
    ) -> Result<bool, Error> {
        verify_hybrid(&env, &digest, &ed_key, &signature, &pq_key, &pq_signature)?;
        Ok(true)
    }
}


// ------------------------------------------------------------ attested venue: how a key gets in

#[cfg(not(feature = "practice"))]
#[contractimpl]
impl SessionHub {
    // ---------------------------------------------------------- operator

    /// Allow (or re-label) a TD measurement: sha256(MRTD || RTMR0 || RTMR1 || RTMR2 || RTMR3).
    pub fn allow_measurement(env: Env, measurement: BytesN<32>, label: String) {
        admin(&env).require_auth();
        let key = Key::Measurement(measurement);
        let m = Measurement {
            label,
            allowed: true,
            updated_at: env.ledger().timestamp(),
        };
        env.storage().persistent().set(&key, &m);
        bump(&env, &key);
    }

    pub fn disallow_measurement(env: Env, measurement: BytesN<32>) {
        admin(&env).require_auth();
        let key = Key::Measurement(measurement);
        if let Some(mut m) = env.storage().persistent().get::<_, Measurement>(&key) {
            m.allowed = false;
            m.updated_at = env.ledger().timestamp();
            env.storage().persistent().set(&key, &m);
        }
    }

    pub fn revoke_enclave(env: Env, session_key: BytesN<32>) -> Result<(), Error> {
        admin(&env).require_auth();
        let key = Key::Enclave(session_key);
        let mut e: Enclave = env.storage().persistent().get(&key).ok_or(Error::UnknownEnclave)?;
        e.revoked = true;
        env.storage().persistent().set(&key, &e);
        Ok(())
    }

    /// Registers the enclave key a quote commits to. The quote must pass
    /// `verify_quote`, come from a non-debug TD with an allowed measurement, and
    /// its report_data must start with sha256("lathra/enclave/v2" || session_key || sha256(pq_key)).
    pub fn register_enclave(
        env: Env,
        quote: Bytes,
        session_key: BytesN<32>,
        pq_key: BytesN<1952>,
    ) -> Result<Enclave, Error> {
        let a = verify_tdx_quote(&env, &quote)?;
        if a.debug {
            return Err(Error::TdDebugMode);
        }
        let allowed = env
            .storage()
            .persistent()
            .get::<_, Measurement>(&Key::Measurement(a.measurement.clone()))
            .map(|m| m.allowed)
            .unwrap_or(false);
        if !allowed {
            return Err(Error::MeasurementNotAllowed);
        }
        let binding = enclave_binding(&env, &session_key, &pq_key).to_array();
        if a.report_data.to_array()[..32] != binding {
            return Err(Error::ReportDataMismatch);
        }
        let used = Key::QuoteUsed(a.quote_hash.clone());
        if env.storage().persistent().has(&used) {
            return Err(Error::QuoteAlreadyUsed);
        }
        let key = Key::Enclave(session_key.clone());
        let previous: Option<Enclave> = env.storage().persistent().get(&key);
        if previous.as_ref().map(|e| e.revoked).unwrap_or(false) {
            return Err(Error::EnclaveRevoked);
        }
        record_attestation(&env, &a);
        env.storage().persistent().set(&used, &true);
        bump(&env, &used);
        let now = env.ledger().timestamp();
        let e = Enclave {
            session_key: session_key.clone(),
            measurement: a.measurement.clone(),
            quote_hash: a.quote_hash.clone(),
            fmspc: a.fmspc.clone(),
            pq_key_hash: env.crypto().sha256(&Bytes::from_array(&env, &pq_key.to_array())).to_bytes(),
            registered_at: now,
            expires_at: now + ENCLAVE_TTL_SECS,
            revoked: false,
            attested: true,
        };
        save_enclave(&env, &e, &pq_key, previous.is_none());
        EnclaveRegistered {
            session_key,
            measurement: a.measurement,
            quote_hash: a.quote_hash,
            expires_at: e.expires_at,
        }
        .publish(&env);
        Ok(e)
    }

    pub fn get_measurement(env: Env, measurement: BytesN<32>) -> Option<Measurement> {
        env.storage().persistent().get(&Key::Measurement(measurement))
    }
}

// ------------------------------------------------------------ practice venue: how a key gets in

#[cfg(feature = "practice")]
#[contractimpl]
impl SessionHub {
    /// PRACTICE BUILD ONLY. Registers a key pair its caller holds: both halves
    /// must sign `practice_digest`. No quote, no allowlist, no admin: whoever
    /// runs the sequencer can read every order. The attested build has no such
    /// function.
    pub fn register_practice_key(
        env: Env,
        session_key: BytesN<32>,
        pq_key: BytesN<1952>,
        signature: BytesN<64>,
        pq_signature: Option<BytesN<3309>>,
    ) -> Result<Enclave, Error> {
        let digest = practice_digest(&env, &session_key, &pq_key);
        verify_hybrid(&env, &digest, &session_key, &signature, &pq_key, &pq_signature)?;
        let pq_key_hash = env.crypto().sha256(&Bytes::from_array(&env, &pq_key.to_array())).to_bytes();
        let previous: Option<Enclave> = env.storage().persistent().get(&Key::Enclave(session_key.clone()));
        if previous.as_ref().map(|e| e.pq_key_hash != pq_key_hash).unwrap_or(false) {
            return Err(Error::PracticeKeyTaken);
        }
        let now = env.ledger().timestamp();
        let zero = BytesN::from_array(&env, &[0u8; 32]);
        let e = Enclave {
            session_key: session_key.clone(),
            measurement: zero.clone(),
            quote_hash: zero,
            fmspc: BytesN::from_array(&env, &[0u8; 6]),
            pq_key_hash,
            registered_at: now,
            expires_at: now + PRACTICE_TTL_SECS,
            revoked: false,
            attested: false,
        };
        save_enclave(&env, &e, &pq_key, previous.is_none());
        PracticeKeyRegistered { session_key, expires_at: e.expires_at }.publish(&env);
        Ok(e)
    }

    /// What a practice key pair must sign to register here.
    pub fn practice_digest_for(env: Env, session_key: BytesN<32>, pq_key: BytesN<1952>) -> BytesN<32> {
        practice_digest(&env, &session_key, &pq_key)
    }
}

#[cfg(all(test, not(feature = "practice")))]
mod test;
#[cfg(all(test, feature = "practice"))]
mod practice_test;
