/** SessionHub: attest enclaves, open sessions, deposit, settle, refund. */
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { Buffer } from "buffer";
import { ContractHandle, type Sent, type Signer } from "./chain.js";
import { NO_MARK, type PricePoint } from "./digest.js";
import { HUB_ERRORS } from "./errors.js";
import type { LathraNetwork } from "./networks.js";

export type SessionStatus = "open" | "settled" | "refunded";

export interface Attestation {
  quoteHash: string;
  version: number;
  mrtd: string;
  rtmr0: string;
  rtmr1: string;
  rtmr2: string;
  rtmr3: string;
  measurement: string;
  reportData: string;
  teeTcbSvn: string;
  tdAttributes: string;
  debug: boolean;
  fmspc: string;
  qeSvn: number;
  pceSvn: number;
  qeIsvsvn: number;
  pckNotAfter: number;
  verifiedAt: number;
  ledger: number;
}

export interface Enclave {
  sessionKey: string;
  measurement: string;
  quoteHash: string;
  fmspc: string;
  /** sha256 of the ML-DSA-65 key the same quote bound, hex */
  pqKeyHash: string;
  registeredAt: number;
  expiresAt: number;
  revoked: boolean;
}

export interface Session {
  id: bigint;
  creator: string;
  enclave: string;
  token: string;
  players: string[];
  deposited: boolean[];
  stake: bigint;
  beaconRound: bigint;
  seedCommitment: string;
  stateRoot: string;
  nonce: bigint;
  openedAt: number;
  timeoutAt: number;
  status: SessionStatus;
  payouts: bigint[];
  /** SEP-40 feed every signed result must match, or null */
  oracle: OracleRef | null;
  /** mark price of the latest checkpoint / settle (0/0 if none) */
  mark: PricePoint;
}

export interface OracleRef {
  contract: string;
  asset: string;
}

type Raw = Record<string, unknown>;
const hex = (v: unknown) => bytesToHex(v as Uint8Array);
const num = (v: unknown) => Number(v as bigint | number);
const big = (v: unknown) => BigInt(v as bigint | number);
const buf = (h: string | Uint8Array) => Buffer.from(typeof h === "string" ? hexToBytes(h) : h);

function toAttestation(r: Raw): Attestation {
  return {
    quoteHash: hex(r.quote_hash),
    version: num(r.version),
    mrtd: hex(r.mrtd),
    rtmr0: hex(r.rtmr0),
    rtmr1: hex(r.rtmr1),
    rtmr2: hex(r.rtmr2),
    rtmr3: hex(r.rtmr3),
    measurement: hex(r.measurement),
    reportData: hex(r.report_data),
    teeTcbSvn: hex(r.tee_tcb_svn),
    tdAttributes: hex(r.td_attributes),
    debug: Boolean(r.debug),
    fmspc: hex(r.fmspc),
    qeSvn: num(r.qe_svn),
    pceSvn: num(r.pce_svn),
    qeIsvsvn: num(r.qe_isvsvn),
    pckNotAfter: num(r.pck_not_after),
    verifiedAt: num(r.verified_at),
    ledger: num(r.ledger),
  };
}

function toEnclave(r: Raw): Enclave {
  return {
    sessionKey: hex(r.session_key),
    measurement: hex(r.measurement),
    quoteHash: hex(r.quote_hash),
    fmspc: hex(r.fmspc),
    pqKeyHash: hex(r.pq_key_hash),
    registeredAt: num(r.registered_at),
    expiresAt: num(r.expires_at),
    revoked: Boolean(r.revoked),
  };
}

function toStatus(v: unknown): SessionStatus {
  const n = typeof v === "object" && v && "tag" in v ? (v as { tag: string }).tag : v;
  if (n === 0 || n === "Open") return "open";
  if (n === 1 || n === "Settled") return "settled";
  if (n === 2 || n === "Refunded") return "refunded";
  throw new Error(`unknown session status ${String(n)}`);
}

function toSession(r: Raw): Session {
  return {
    id: big(r.id),
    creator: String(r.creator),
    enclave: hex(r.enclave),
    token: String(r.token),
    players: (r.players as unknown[]).map(String),
    deposited: (r.deposited as unknown[]).map(Boolean),
    stake: big(r.stake),
    beaconRound: big(r.beacon_round),
    seedCommitment: hex(r.seed_commitment),
    stateRoot: hex(r.state_root),
    nonce: big(r.nonce),
    openedAt: num(r.opened_at),
    timeoutAt: num(r.timeout_at),
    status: toStatus(r.status),
    payouts: (r.payouts as unknown[]).map(big),
    oracle: toOracle(r.oracle),
    mark: toMark(r.mark),
  };
}

function toOracle(v: unknown): OracleRef | null {
  const u = v as { tag: string; values?: unknown[] };
  if (!u || u.tag === "None") return null;
  const o = (u.values?.[0] ?? {}) as Raw;
  return { contract: String(o.contract), asset: String(o.asset) };
}

function toMark(v: unknown): PricePoint {
  const m = (v ?? {}) as Raw;
  return { price: big(m.price ?? 0), timestamp: big(m.timestamp ?? 0) };
}

const markArg = (m?: PricePoint) => ({ price: (m ?? NO_MARK).price, timestamp: (m ?? NO_MARK).timestamp });
const oracleArg = (o?: OracleRef | null) =>
  o ? { tag: "Sep40", values: [{ contract: o.contract, asset: o.asset }] } : { tag: "None", values: undefined };

export interface OpenSessionArgs {
  /** 32-byte ed25519 key of the enclave that will sign the result, hex */
  enclave: string;
  token: string;
  players: string[];
  stake: bigint;
  beaconRound: bigint;
  /** sha256 of the enclave's secret seed, hex (committed before the round exists) */
  seedCommitment: string;
  timeoutSecs: number;
  /** SEP-40 feed for the mark price (perps); omit for none */
  oracle?: OracleRef | null;
}

export interface SettleArgs {
  id: bigint;
  payouts: bigint[];
  stateRoot: string;
  nonce: bigint;
  deadline: bigint;
  /** oracle price the result used (required on oracle sessions) */
  mark?: PricePoint;
  /** 64-byte ed25519 signature by the enclave over settleDigest(), hex */
  signature: string;
  /** 3309-byte ML-DSA-65 signature by the enclave over the same digest, hex (mandatory on chain) */
  pqSignature?: string;
}

export interface HybridCheck {
  /** 32-byte digest, hex */
  digest: string;
  /** ed25519 public key, hex */
  edKey: string;
  /** ed25519 signature, hex */
  signature: string;
  /** ML-DSA-65 public key (1952 bytes), hex */
  pqKey: string;
  /** ML-DSA-65 signature (3309 bytes), hex; omit to see PqSignatureMissing */
  pqSignature?: string;
}

const hybridArgs = (a: HybridCheck) => ({
  digest: buf(a.digest),
  ed_key: buf(a.edKey),
  signature: buf(a.signature),
  pq_key: buf(a.pqKey),
  pq_signature: a.pqSignature ? buf(a.pqSignature) : undefined,
});

export class SessionHub {
  private constructor(readonly h: ContractHandle) {}

  static async connect(net: LathraNetwork, signer?: Signer): Promise<SessionHub> {
    return new SessionHub(await ContractHandle.connect(net, net.sessionHub, HUB_ERRORS, signer));
  }

  // ------------------------------------------------------------ reads
  async sessionCount(): Promise<number> {
    return num(await this.h.read("session_count"));
  }
  async getSession(id: bigint | number): Promise<Session> {
    return toSession(await this.h.read<Raw>("get_session", { id: BigInt(id) }));
  }
  /** Newest first. */
  async listSessions(limit = 20): Promise<Session[]> {
    const n = await this.sessionCount();
    const ids = Array.from({ length: Math.min(n, limit) }, (_, i) => n - i);
    return Promise.all(ids.map((id) => this.getSession(id)));
  }
  async getEnclave(sessionKey: string): Promise<Enclave | null> {
    const r = await this.h.read<Raw | undefined>("get_enclave", { session_key: buf(sessionKey) });
    return r ? toEnclave(r) : null;
  }
  async listEnclaves(): Promise<Enclave[]> {
    const n = num(await this.h.read("enclave_count"));
    const out: Enclave[] = [];
    for (let i = 0; i < n; i++) {
      const key = await this.h.read<Uint8Array | undefined>("enclave_at", { index: i });
      if (key) {
        const e = await this.getEnclave(bytesToHex(key));
        if (e) out.push(e);
      }
    }
    return out;
  }
  async getAttestation(quoteHash: string): Promise<Attestation | null> {
    const r = await this.h.read<Raw | undefined>("get_attestation", { quote_hash: buf(quoteHash) });
    return r ? toAttestation(r) : null;
  }
  async listAttestations(): Promise<Attestation[]> {
    const n = num(await this.h.read("attestation_count"));
    const out: Attestation[] = [];
    for (let i = n - 1; i >= 0; i--) {
      const hash = await this.h.read<Uint8Array | undefined>("attestation_at", { index: i });
      if (hash) {
        const a = await this.getAttestation(bytesToHex(hash));
        if (a) out.push(a);
      }
    }
    return out;
  }
  async isMeasurementAllowed(measurement: string): Promise<{ allowed: boolean; label?: string }> {
    const r = await this.h.read<Raw | undefined>("get_measurement", { measurement: buf(measurement) });
    return r ? { allowed: Boolean(r.allowed), label: String(r.label) } : { allowed: false };
  }
  /**
   * Checks a TDX quote with the contract's on-chain verifier, by simulation:
   * no transaction, no fee. Throws a LathraError naming the failed check.
   */
  async checkAttestation(quote: Uint8Array): Promise<Attestation> {
    return toAttestation(await this.h.read<Raw>("verify_quote", { quote: Buffer.from(quote) }));
  }
  /** The digest the contract expects the enclave to sign for this result. */
  async settleDigest(a: Omit<SettleArgs, "signature" | "pqSignature">): Promise<string> {
    const d = await this.h.read<Uint8Array>("settle_digest", {
      id: a.id,
      payouts: a.payouts,
      state_root: buf(a.stateRoot),
      nonce: a.nonce,
      deadline: a.deadline,
      mark: markArg(a.mark),
    });
    return bytesToHex(d);
  }
  /** The ML-DSA-65 public key an enclave registered with, hex, or null. */
  async getPqKey(sessionKey: string): Promise<string | null> {
    const r = await this.h.read<Uint8Array | undefined>("get_pq_key", { session_key: buf(sessionKey) });
    return r ? bytesToHex(r) : null;
  }
  /** report_data[0..32] a quote must carry to register this key pair (the contract computes it). */
  async bindingFor(sessionKey: string, pqKey: string | Uint8Array): Promise<string> {
    return bytesToHex(await this.h.read<Uint8Array>("binding_for", { session_key: buf(sessionKey), pq_key: buf(pqKey) }));
  }
  /** Runs settle's oracle check alone (simulation): true, or throws OraclePriceMismatch. */
  async verifyMark(id: bigint, mark: PricePoint): Promise<boolean> {
    return Boolean(await this.h.read("verify_mark", { id, mark: markArg(mark) }));
  }
  /** Settle's hybrid signature check alone, by simulation. */
  async checkHybridSignature(a: HybridCheck): Promise<boolean> {
    return Boolean(await this.h.read("check_hybrid_signature", hybridArgs(a)));
  }

  // ------------------------------------------------------------ writes
  verifyQuote(quote: Uint8Array): Promise<Sent<Attestation>> {
    return this.h
      .write<Raw>("verify_quote", { quote: Buffer.from(quote) })
      .then((s) => ({ ...s, result: toAttestation(s.result) }));
  }
  registerEnclave(quote: Uint8Array, sessionKey: string, pqKey: string | Uint8Array): Promise<Sent<Enclave>> {
    return this.h
      .write<Raw>("register_enclave", { quote: Buffer.from(quote), session_key: buf(sessionKey), pq_key: buf(pqKey) })
      .then((s) => ({ ...s, result: toEnclave(s.result) }));
  }
  /** The hybrid check as a real transaction (it stores nothing; useful to prove the PQ verify on chain). */
  checkHybridSignatureTx(a: HybridCheck): Promise<Sent<boolean>> {
    return this.h.write<boolean>("check_hybrid_signature", hybridArgs(a), { force: true });
  }
  /** verify_mark as a real transaction: the oracle cross-contract read, on chain. */
  verifyMarkTx(id: bigint, mark: PricePoint): Promise<Sent<boolean>> {
    return this.h.write<boolean>("verify_mark", { id, mark: markArg(mark) }, { force: true });
  }
  /** The signer is the creator. */
  async openSession(creator: string, a: OpenSessionArgs): Promise<Sent<bigint>> {
    const s = await this.h.write<bigint>("open_session", {
      creator,
      enclave: buf(a.enclave),
      token: a.token,
      players: a.players,
      stake: a.stake,
      beacon_round: a.beaconRound,
      seed_commitment: buf(a.seedCommitment),
      timeout_secs: BigInt(a.timeoutSecs),
      oracle: oracleArg(a.oracle),
    });
    return { ...s, result: BigInt(s.result) };
  }
  /** The signer is the player. */
  deposit(id: bigint, player: string): Promise<Sent<void>> {
    return this.h.write<void>("deposit", { id, player });
  }
  checkpoint(a: {
    id: bigint;
    stateRoot: string;
    nonce: bigint;
    deadline: bigint;
    mark?: PricePoint;
    signature: string;
    pqSignature?: string;
  }) {
    return this.h.write<void>("checkpoint", {
      id: a.id,
      state_root: buf(a.stateRoot),
      nonce: a.nonce,
      deadline: a.deadline,
      mark: markArg(a.mark),
      signature: buf(a.signature),
      pq_signature: a.pqSignature ? buf(a.pqSignature) : undefined,
    });
  }
  settle(a: SettleArgs): Promise<Sent<void>> {
    return this.h.write<void>("settle", {
      id: a.id,
      payouts: a.payouts,
      state_root: buf(a.stateRoot),
      nonce: a.nonce,
      deadline: a.deadline,
      mark: markArg(a.mark),
      signature: buf(a.signature),
      pq_signature: a.pqSignature ? buf(a.pqSignature) : undefined,
    });
  }
  refund(id: bigint): Promise<Sent<bigint>> {
    return this.h.write<bigint>("refund", { id }).then((s) => ({ ...s, result: BigInt(s.result) }));
  }
}
