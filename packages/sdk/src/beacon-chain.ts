/** The on-chain side of the beacon: post rounds, commit to a future round, reveal. */
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { Buffer } from "buffer";
import { fetchRound, roundAt, uncompressG1, type DrandRound } from "./beacon.js";
import { ContractHandle, type Sent, type Signer } from "./chain.js";
import { BEACON_ERRORS } from "./errors.js";
import type { LathraNetwork } from "./networks.js";

export interface RoundRecord {
  round: bigint;
  randomness: string;
  ledger: number;
  verifiedAt: number;
}

export interface Commitment {
  id: bigint;
  owner: string;
  round: bigint;
  tag: string;
  committedAt: number;
  committedRound: bigint;
  output: string | null;
}

type Raw = Record<string, unknown>;
const toRecord = (r: Raw): RoundRecord => ({
  round: BigInt(r.round as bigint),
  randomness: bytesToHex(r.randomness as Uint8Array),
  ledger: Number(r.ledger),
  verifiedAt: Number(r.verified_at),
});

export class BeaconContract {
  private constructor(readonly h: ContractHandle) {}

  static async connect(net: LathraNetwork, signer?: Signer): Promise<BeaconContract> {
    return new BeaconContract(await ContractHandle.connect(net, net.beacon, BEACON_ERRORS, signer));
  }

  async currentRound(): Promise<bigint> {
    return BigInt(await this.h.read<bigint>("current_round"));
  }
  async latest(): Promise<bigint> {
    return BigInt(await this.h.read<bigint>("latest"));
  }
  async getRound(round: bigint | number): Promise<RoundRecord | null> {
    const r = await this.h.read<Raw | undefined>("get_round", { round: BigInt(round) });
    return r ? toRecord(r) : null;
  }
  async getCommitment(id: bigint): Promise<Commitment> {
    const r = await this.h.read<Raw>("get_commitment", { id });
    return {
      id: BigInt(r.id as bigint),
      owner: String(r.owner),
      round: BigInt(r.round as bigint),
      tag: bytesToHex(r.tag as Uint8Array),
      committedAt: Number(r.committed_at),
      committedRound: BigInt(r.committed_round as bigint),
      output: r.output ? bytesToHex(r.output as Uint8Array) : null,
    };
  }
  /**
   * Checks a drand round with the contract's pairing check, by simulation.
   * Returns the randomness the contract derives (equals drand's).
   */
  async verifyRound(r: DrandRound): Promise<string> {
    const out = await this.h.read<Uint8Array>("verify_round", {
      round: BigInt(r.round),
      signature: Buffer.from(uncompressG1(r.signature)),
    });
    return bytesToHex(out);
  }
  /** Posts a drand round (fetched from drand if not given). Anyone may post. */
  async submit(round: number | "latest" | DrandRound): Promise<Sent<RoundRecord> & { drand: DrandRound }> {
    const r = typeof round === "object" ? round : await fetchRound(round);
    const s = await this.h.write<Raw>("submit", {
      round: BigInt(r.round),
      signature: Buffer.from(uncompressG1(r.signature)),
    });
    return { ...s, result: toRecord(s.result), drand: r };
  }
  /** Commits `owner` (the signer) to a round `leadRounds` past now. */
  async commit(owner: string, round: bigint, tag: Uint8Array): Promise<Sent<bigint>> {
    const s = await this.h.write<bigint>("commit", { owner, round, tag: Buffer.from(tag) });
    return { ...s, result: BigInt(s.result) };
  }
  async reveal(id: bigint, signatureHex?: string): Promise<Sent<string>> {
    const s = await this.h.write<Uint8Array>("reveal", {
      id,
      signature: signatureHex ? Buffer.from(uncompressG1(signatureHex)) : undefined,
    });
    return { ...s, result: bytesToHex(s.result) };
  }
}

/** A quicknet round `leadSeconds` from now (rounded up), for commitments. */
export function futureRound(leadSeconds: number, nowMs = Date.now()): bigint {
  return BigInt(roundAt(Math.floor(nowMs / 1000) + Math.ceil(leadSeconds)));
}

export { hexToBytes };
