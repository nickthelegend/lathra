//! Allocation-free parsing of Intel TDX DCAP quotes (v4 and v5) and of the
//! X.509 certificates in the PCK chain the quote carries.
//!
//! Nothing in this module does cryptography. It finds the exact byte ranges
//! that the contract then hashes and checks with the Soroban host functions
//! (`sha256`, `secp256r1_verify`). Layouts follow Intel's
//! "TDX DCAP Quote Generation Library and Quote Verification Library" spec
//! and Phala's dcap-qvl (`src/quote.rs`).

pub const HEADER_LEN: usize = 48;
pub const BODY_DESCRIPTOR_LEN: usize = 6;
pub const TD10_REPORT_LEN: usize = 584;
pub const TD15_REPORT_LEN: usize = 648;
pub const TD15EX_REPORT_LEN: usize = 885;
pub const QE_REPORT_LEN: usize = 384;
pub const SIG_LEN: usize = 64;
pub const KEY_LEN: usize = 64;

pub const TEE_TYPE_TDX: u32 = 0x81;
pub const ATTESTATION_KEY_ECDSA_P256: u16 = 2;
pub const CERT_TYPE_QE_REPORT: u16 = 6;
pub const CERT_TYPE_PCK_CHAIN_PEM: u16 = 5;

/// Intel's QE vendor id (939a7233-f79c-4ca9-940a-0db3957f0607).
pub const INTEL_QE_VENDOR_ID: [u8; 16] = [
    0x93, 0x9a, 0x72, 0x33, 0xf7, 0x9c, 0x4c, 0xa9, 0x94, 0x0a, 0x0d, 0xb3, 0x95, 0x7f, 0x06, 0x07,
];

// Offsets inside the TD report (all report versions start with TDREPORT 1.0).
pub const TD_TEE_TCB_SVN: (usize, usize) = (0, 16);
pub const TD_ATTRIBUTES: (usize, usize) = (120, 128);
pub const TD_MRTD: (usize, usize) = (136, 184);
pub const TD_RTMR0: (usize, usize) = (328, 376);
pub const TD_RTMR1: (usize, usize) = (376, 424);
pub const TD_RTMR2: (usize, usize) = (424, 472);
pub const TD_RTMR3: (usize, usize) = (472, 520);
pub const TD_REPORT_DATA: (usize, usize) = (520, 584);

// Offsets inside an SGX enclave report (the QE report).
pub const QE_MISCSELECT: (usize, usize) = (16, 20);
pub const QE_ATTRIBUTES: (usize, usize) = (48, 64);
pub const QE_MRSIGNER: (usize, usize) = (128, 160);
pub const QE_ISVPRODID: (usize, usize) = (256, 258);
pub const QE_ISVSVN: (usize, usize) = (258, 260);
pub const QE_REPORT_DATA: (usize, usize) = (320, 384);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseError {
    TooShort,
    UnsupportedVersion,
    UnsupportedKeyType,
    NotTdx,
    UnknownQeVendor,
    UnsupportedBodyType,
    BodySizeMismatch,
    UnsupportedCertType,
    UnsupportedInnerCertType,
    Pem,
    Der,
}

/// Byte ranges of one TDX quote. Every slice borrows the input.
pub struct Quote<'a> {
    pub version: u16,
    pub qe_svn: u16,
    pub pce_svn: u16,
    /// header (and the v5 body descriptor) followed by the TD report:
    /// exactly the bytes the attestation key signs.
    pub signed: &'a [u8],
    pub report: &'a [u8],
    pub signature: &'a [u8],
    pub attestation_key: &'a [u8],
    pub qe_report: &'a [u8],
    pub qe_report_signature: &'a [u8],
    pub qe_auth_data: &'a [u8],
    pub pck_chain_pem: &'a [u8],
}

fn u16le(b: &[u8], at: usize) -> Result<u16, ParseError> {
    let s = b.get(at..at + 2).ok_or(ParseError::TooShort)?;
    Ok(u16::from_le_bytes([s[0], s[1]]))
}

fn u32le(b: &[u8], at: usize) -> Result<u32, ParseError> {
    let s = b.get(at..at + 4).ok_or(ParseError::TooShort)?;
    Ok(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn take(b: &[u8], at: usize, len: usize) -> Result<&[u8], ParseError> {
    let end = at.checked_add(len).ok_or(ParseError::TooShort)?;
    b.get(at..end).ok_or(ParseError::TooShort)
}

impl<'a> Quote<'a> {
    pub fn parse(q: &'a [u8]) -> Result<Quote<'a>, ParseError> {
        let header = take(q, 0, HEADER_LEN)?;
        let version = u16le(header, 0)?;
        let key_type = u16le(header, 2)?;
        let tee_type = u32le(header, 4)?;
        let qe_svn = u16le(header, 8)?;
        let pce_svn = u16le(header, 10)?;
        if version != 4 && version != 5 {
            return Err(ParseError::UnsupportedVersion);
        }
        if key_type != ATTESTATION_KEY_ECDSA_P256 {
            return Err(ParseError::UnsupportedKeyType);
        }
        if tee_type != TEE_TYPE_TDX {
            return Err(ParseError::NotTdx);
        }
        if header[12..28] != INTEL_QE_VENDOR_ID {
            return Err(ParseError::UnknownQeVendor);
        }

        let (report_at, report_len) = if version == 4 {
            (HEADER_LEN, TD10_REPORT_LEN)
        } else {
            let body_type = u16le(q, HEADER_LEN)?;
            let body_size = u32le(q, HEADER_LEN + 2)? as usize;
            let expected = match body_type {
                2 => TD10_REPORT_LEN,
                3 => TD15_REPORT_LEN,
                4 => TD15EX_REPORT_LEN,
                _ => return Err(ParseError::UnsupportedBodyType),
            };
            if body_size != expected {
                return Err(ParseError::BodySizeMismatch);
            }
            (HEADER_LEN + BODY_DESCRIPTOR_LEN, expected)
        };
        let report = take(q, report_at, report_len)?;
        let signed_len = report_at + report_len;
        let signed = take(q, 0, signed_len)?;

        let auth_len = u32le(q, signed_len)? as usize;
        let auth = take(q, signed_len + 4, auth_len)?;
        let signature = take(auth, 0, SIG_LEN)?;
        let attestation_key = take(auth, SIG_LEN, KEY_LEN)?;
        let cert_type = u16le(auth, 128)?;
        let cert_len = u32le(auth, 130)? as usize;
        if cert_type != CERT_TYPE_QE_REPORT {
            return Err(ParseError::UnsupportedCertType);
        }
        let cert = take(auth, 134, cert_len)?;
        let qe_report = take(cert, 0, QE_REPORT_LEN)?;
        let qe_report_signature = take(cert, QE_REPORT_LEN, SIG_LEN)?;
        let auth_data_len = u16le(cert, QE_REPORT_LEN + SIG_LEN)? as usize;
        let qe_auth_data = take(cert, QE_REPORT_LEN + SIG_LEN + 2, auth_data_len)?;
        let inner_at = QE_REPORT_LEN + SIG_LEN + 2 + auth_data_len;
        let inner_type = u16le(cert, inner_at)?;
        let inner_len = u32le(cert, inner_at + 2)? as usize;
        if inner_type != CERT_TYPE_PCK_CHAIN_PEM {
            return Err(ParseError::UnsupportedInnerCertType);
        }
        let pck_chain_pem = take(cert, inner_at + 6, inner_len)?;

        Ok(Quote {
            version,
            qe_svn,
            pce_svn,
            signed,
            report,
            signature,
            attestation_key,
            qe_report,
            qe_report_signature,
            qe_auth_data,
            pck_chain_pem,
        })
    }

    pub fn report_field(&self, r: (usize, usize)) -> &'a [u8] {
        &self.report[r.0..r.1]
    }

    pub fn qe_field(&self, r: (usize, usize)) -> &'a [u8] {
        &self.qe_report[r.0..r.1]
    }
}

// ---------------------------------------------------------------- PEM

const PEM_BEGIN: &[u8] = b"-----BEGIN CERTIFICATE-----";
const PEM_END: &[u8] = b"-----END CERTIFICATE-----";

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    let last = hay.len() - needle.len();
    let mut i = from;
    while i <= last {
        if &hay[i..i + needle.len()] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

pub fn contains(hay: &[u8], needle: &[u8]) -> bool {
    find(hay, needle, 0).is_some()
}

fn b64_value(c: u8) -> Option<u8> {
    match c {
        b'A'..=b'Z' => Some(c - b'A'),
        b'a'..=b'z' => Some(c - b'a' + 26),
        b'0'..=b'9' => Some(c - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

/// Decodes the next PEM certificate starting at `*pos` into `out`.
/// Returns the DER length, or `Ok(None)` when no certificate is left.
pub fn next_pem_cert(pem: &[u8], pos: &mut usize, out: &mut [u8]) -> Result<Option<usize>, ParseError> {
    let begin = match find(pem, PEM_BEGIN, *pos) {
        Some(b) => b + PEM_BEGIN.len(),
        None => return Ok(None),
    };
    let end = find(pem, PEM_END, begin).ok_or(ParseError::Pem)?;
    *pos = end + PEM_END.len();
    let mut acc: u32 = 0;
    let mut bits = 0u32;
    let mut n = 0usize;
    let mut padding = false;
    for &c in &pem[begin..end] {
        if c == b'\n' || c == b'\r' || c == b' ' || c == b'\t' {
            continue;
        }
        if c == b'=' {
            padding = true;
            continue;
        }
        if padding {
            return Err(ParseError::Pem);
        }
        let v = b64_value(c).ok_or(ParseError::Pem)? as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            if n >= out.len() {
                return Err(ParseError::Pem);
            }
            out[n] = (acc >> bits) as u8;
            n += 1;
            acc &= (1 << bits) - 1;
        }
    }
    if n == 0 {
        return Err(ParseError::Pem);
    }
    Ok(Some(n))
}

// ---------------------------------------------------------------- DER

/// One DER element: tag, the whole element (header + content) and its content.
#[derive(Clone, Copy)]
pub struct Tlv<'a> {
    pub tag: u8,
    pub raw: &'a [u8],
    pub content: &'a [u8],
}

pub fn read_tlv(b: &[u8], at: usize) -> Result<(Tlv<'_>, usize), ParseError> {
    let tag = *b.get(at).ok_or(ParseError::Der)?;
    let l0 = *b.get(at + 1).ok_or(ParseError::Der)? as usize;
    let (len, hdr) = if l0 < 0x80 {
        (l0, 2)
    } else if l0 == 0x81 {
        (*b.get(at + 2).ok_or(ParseError::Der)? as usize, 3)
    } else if l0 == 0x82 {
        let hi = *b.get(at + 2).ok_or(ParseError::Der)? as usize;
        let lo = *b.get(at + 3).ok_or(ParseError::Der)? as usize;
        ((hi << 8) | lo, 4)
    } else {
        return Err(ParseError::Der);
    };
    let end = at + hdr + len;
    if end > b.len() {
        return Err(ParseError::Der);
    }
    Ok((
        Tlv {
            tag,
            raw: &b[at..end],
            content: &b[at + hdr..end],
        },
        end,
    ))
}

fn expect(b: &[u8], at: usize, tag: u8) -> Result<(Tlv<'_>, usize), ParseError> {
    let (t, next) = read_tlv(b, at)?;
    if t.tag != tag {
        return Err(ParseError::Der);
    }
    Ok((t, next))
}

/// OID 1.2.840.10045.4.3.2 ecdsa-with-SHA256
const OID_ECDSA_SHA256: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02];
/// OID 1.2.840.10045.2.1 id-ecPublicKey
const OID_EC_PUBLIC_KEY: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01];
/// OID 1.2.840.10045.3.1.7 prime256v1
const OID_P256: &[u8] = &[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
/// OID 1.2.840.113741.1.13.1.4 (SGX extension: FMSPC), DER-encoded with tag+len.
const OID_FMSPC_TLV: &[u8] = &[0x06, 0x0a, 0x2a, 0x86, 0x48, 0x86, 0xf8, 0x4d, 0x01, 0x0d, 0x01, 0x04];

/// The pieces of an X.509 certificate the chain check needs.
pub struct Cert<'a> {
    /// The whole DER-encoded TBSCertificate: what the issuer signed.
    pub tbs: &'a [u8],
    pub issuer: &'a [u8],
    pub subject: &'a [u8],
    pub not_before: u64,
    pub not_after: u64,
    /// SEC-1 uncompressed P-256 key, 65 bytes starting with 0x04.
    pub public_key: &'a [u8],
    /// The issuer's signature as raw r||s.
    pub signature: [u8; 64],
}

impl<'a> Cert<'a> {
    pub fn parse(der: &'a [u8]) -> Result<Cert<'a>, ParseError> {
        let (cert, _) = expect(der, 0, 0x30)?;
        let c = cert.content;
        let (tbs, after_tbs) = expect(c, 0, 0x30)?;
        let (sig_alg, after_alg) = expect(c, after_tbs, 0x30)?;
        let (sig_bits, _) = expect(c, after_alg, 0x03)?;

        let (alg_oid, _) = expect(sig_alg.content, 0, 0x06)?;
        if alg_oid.content != OID_ECDSA_SHA256 {
            return Err(ParseError::Der);
        }

        let t = tbs.content;
        let mut at = 0;
        let (first, next) = read_tlv(t, at)?;
        at = if first.tag == 0xa0 { next } else { at }; // [0] version
        let (_serial, next) = expect(t, at, 0x02)?;
        let (_alg, next) = expect(t, next, 0x30)?;
        let (issuer, next) = expect(t, next, 0x30)?;
        let (validity, next) = expect(t, next, 0x30)?;
        let (subject, next) = expect(t, next, 0x30)?;
        let (spki, _) = expect(t, next, 0x30)?;

        let (nb, after_nb) = read_tlv(validity.content, 0)?;
        let (na, _) = read_tlv(validity.content, after_nb)?;
        let not_before = parse_time(nb)?;
        let not_after = parse_time(na)?;

        let (spki_alg, after_spki_alg) = expect(spki.content, 0, 0x30)?;
        let (key_oid, after_key_oid) = expect(spki_alg.content, 0, 0x06)?;
        let (curve_oid, _) = expect(spki_alg.content, after_key_oid, 0x06)?;
        if key_oid.content != OID_EC_PUBLIC_KEY || curve_oid.content != OID_P256 {
            return Err(ParseError::Der);
        }
        let (key_bits, _) = expect(spki.content, after_spki_alg, 0x03)?;
        if key_bits.content.len() != 66 || key_bits.content[0] != 0 || key_bits.content[1] != 0x04 {
            return Err(ParseError::Der);
        }
        let public_key = &key_bits.content[1..];

        if sig_bits.content.first() != Some(&0) {
            return Err(ParseError::Der);
        }
        let signature = der_ecdsa_signature(&sig_bits.content[1..])?;

        Ok(Cert {
            tbs: tbs.raw,
            issuer: issuer.raw,
            subject: subject.raw,
            not_before,
            not_after,
            public_key,
            signature,
        })
    }

    /// FMSPC (6 bytes) from the Intel SGX extension of a PCK leaf certificate.
    pub fn fmspc(&self) -> Option<[u8; 6]> {
        let at = find(self.tbs, OID_FMSPC_TLV, 0)? + OID_FMSPC_TLV.len();
        let v = self.tbs.get(at..at + 8)?;
        if v[0] != 0x04 || v[1] != 0x06 {
            return None;
        }
        let mut out = [0u8; 6];
        out.copy_from_slice(&v[2..8]);
        Some(out)
    }
}

/// DER `SEQUENCE { INTEGER r, INTEGER s }` to raw 64-byte r||s.
pub fn der_ecdsa_signature(der: &[u8]) -> Result<[u8; 64], ParseError> {
    let (seq, _) = expect(der, 0, 0x30)?;
    let (r, after_r) = expect(seq.content, 0, 0x02)?;
    let (s, _) = expect(seq.content, after_r, 0x02)?;
    let mut out = [0u8; 64];
    copy_int(r.content, &mut out[..32])?;
    copy_int(s.content, &mut out[32..])?;
    Ok(out)
}

fn copy_int(mut v: &[u8], out: &mut [u8]) -> Result<(), ParseError> {
    while v.len() > 1 && v[0] == 0 {
        v = &v[1..];
    }
    if v.len() > out.len() {
        return Err(ParseError::Der);
    }
    let pad = out.len() - v.len();
    out[pad..].copy_from_slice(v);
    Ok(())
}

fn digits(b: &[u8]) -> Result<u64, ParseError> {
    let mut v = 0u64;
    for &c in b {
        if !c.is_ascii_digit() {
            return Err(ParseError::Der);
        }
        v = v * 10 + (c - b'0') as u64;
    }
    Ok(v)
}

/// UTCTime (`YYMMDDHHMMSSZ`) or GeneralizedTime (`YYYYMMDDHHMMSSZ`) to unix seconds.
fn parse_time(t: Tlv) -> Result<u64, ParseError> {
    let s = t.content;
    let (year, rest) = match (t.tag, s.len()) {
        (0x17, 13) => {
            let yy = digits(&s[0..2])?;
            (if yy >= 50 { 1900 + yy } else { 2000 + yy }, &s[2..])
        }
        (0x18, 15) => (digits(&s[0..4])?, &s[4..]),
        _ => return Err(ParseError::Der),
    };
    if rest[10] != b'Z' {
        return Err(ParseError::Der);
    }
    let month = digits(&rest[0..2])?;
    let day = digits(&rest[2..4])?;
    let hour = digits(&rest[4..6])?;
    let min = digits(&rest[6..8])?;
    let sec = digits(&rest[8..10])?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || min > 59 || sec > 60 {
        return Err(ParseError::Der);
    }
    Ok(days_from_civil(year, month, day) * 86_400 + hour * 3600 + min * 60 + sec)
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm), for years >= 1970.
fn days_from_civil(y: u64, m: u64, d: u64) -> u64 {
    let y: i64 = if m <= 2 { y as i64 - 1 } else { y as i64 };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let m = m as i64;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146_097 + doe - 719_468) as u64
}

// ---------------------------------------------------------------- P-256 low-S

/// P-256 group order n, big-endian.
const P256_N: [u8; 32] = [
    0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xbc, 0xe6, 0xfa, 0xad, 0xa7, 0x17, 0x9e, 0x84, 0xf3, 0xb9, 0xca, 0xc2, 0xfc, 0x63, 0x25, 0x51,
];
/// floor(n / 2), big-endian.
const P256_HALF_N: [u8; 32] = [
    0x7f, 0xff, 0xff, 0xff, 0x80, 0x00, 0x00, 0x00, 0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xde, 0x73, 0x7d, 0x56, 0xd3, 0x8b, 0xcf, 0x42, 0x79, 0xdc, 0xe5, 0x61, 0x7e, 0x31, 0x92, 0xa8,
];

/// Soroban's secp256r1 verify accepts only low-S signatures. (r, s) and
/// (r, n - s) are both valid for the same key and digest, so replacing a high
/// s with n - s keeps the check exactly as strong. Returns true if it flipped.
pub fn normalize_low_s(sig: &mut [u8; 64]) -> bool {
    let s: [u8; 32] = sig[32..].try_into().unwrap();
    if s <= P256_HALF_N {
        return false;
    }
    let mut out = [0u8; 32];
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let mut d = P256_N[i] as i16 - s[i] as i16 - borrow;
        borrow = if d < 0 {
            d += 256;
            1
        } else {
            0
        };
        out[i] = d as u8;
    }
    sig[32..].copy_from_slice(&out);
    true
}

/// Raw 64-byte X||Y to SEC-1 uncompressed (0x04 || X || Y).
pub fn sec1_uncompressed(xy: &[u8]) -> [u8; 65] {
    let mut out = [0u8; 65];
    out[0] = 0x04;
    out[1..].copy_from_slice(&xy[..64]);
    out
}
