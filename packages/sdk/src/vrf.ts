/**
 * Random numbers for any contract (`contracts/vrf`): `draw` fixes the bets, `prove` hands in the VRF key's signature and names a drand
 * round that is still to come, `finish` takes drand's signature of it. The number is a hash of both.
 *
 * Nothing here believes the server that proves: a number counts once both signatures and the hash were checked on this computer.
 */
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { Buffer } from "buffer";
import { fetchRound, roundTime, uncompressG1 } from "./beacon.js";
import { ContractHandle, type Refused, type Sent, type Signer } from "./chain.js";
import { LathraError, VRF_ERRORS } from "./errors.js";
import { TESTNET, type LathraNetwork } from "./networks.js";

const DST = utf8ToBytes("LATHRA-VRF-V01-with-BLS12381G1_XMD:SHA-256_SSWU_RO_");
const VALUE_DOMAIN = utf8ToBytes("lathra/vrf/value/v1");

export interface RandomOptions {
  /** the smallest and the largest number that can come, whole and not below 0 */
  min: number;
  max: number;
  /** 32 bytes, hex or raw. An account gets one number per seed, so take one per bet. Left out: a new one */
  seed?: string | Uint8Array;
  /** a draw that is on Stellar already: only its number is still wanted */
  id?: string;
}
export interface RandomNumber {
  number: number;
  /** the draw's, 32 bytes, hex: `checkRandom(id)` checks it again, from anywhere */
  id: string;
  /** all 32 bytes the number is cut from */
  value: string;
  /** null: it was sent by somebody else, or before the server started */
  txs: { draw: string | null; prove: string | null; finish: string | null };
}
/** A draw as Stellar has it. */
export interface DrawOnStellar {
  id: string;
  caller: string;
  seed: string;
  drawnAt: number;
  /** the VRF key's signature over the id, 96 bytes, hex. From `prove` on */
  proof: string | null;
  /** drand's round it waits for. From `prove` on */
  round: number | null;
  /** from `finish` on */
  value: string | null;
}
/** How far a server is with a draw (`POST /vrf/:id`). */
export interface Making {
  step: "proving" | "waiting" | "finished";
  prove: string | null;
  finish: string | null;
}

/** The number from `min` to `max` in these 32 bytes, as the contract cuts it. */
export function numberIn(value: string, min: number, max: number): number {
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 0 || min > max) throw new RangeError("min and max are whole numbers, 0 <= min <= max");
  return min + Number(BigInt(`0x${value}`) % (BigInt(max) - BigInt(min) + 1n));
}

/** Is this THE signature of this key over the id? `key` as the contract has it, 192 bytes. */
export function isProof(key: string, id: string, proof: string): boolean {
  const bls = bls12_381.shortSignatures;
  try {
    const point = bls12_381.G1.Point.fromHex(proof);
    point.assertValidity();
    // one encoding only
    return bytesToHex(point.toBytes(false)) === proof && bls.verify(point, bls.hash(hexToBytes(id), DST), bls12_381.G2.Point.fromHex(key));
  } catch {
    return false; // no point of the curve, or none of the right group
  }
}

/** What a proof and drand's randomness give. */
export const valueOf = (id: string, proof: string, randomness: string): string =>
  bytesToHex(sha256(concatBytes(VALUE_DOMAIN, hexToBytes(id), sha256(hexToBytes(proof)), hexToBytes(randomness))));

const hex = (b: unknown) => (b ? bytesToHex(b as Uint8Array) : null);
const buffer = (h: string) => Buffer.from(hexToBytes(h));
/** What a number follows from: our proof, and drand's signature of its round, hex, compressed or not. */
export interface By {
  proof: string;
  round: number;
  signature: string;
}
const checkArgs = (id: string, { proof, round, signature }: By) => ({
  id: buffer(id), proof: buffer(proof), round: BigInt(round), signature: signature.length === 96 ? Buffer.from(uncompressG1(signature)) : buffer(signature),
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const false_ = (why: string) => new LathraError("FalseNumber", why);

export class Vrf {
  private constructor(
    readonly contract: string,
    readonly h: ContractHandle,
  ) {}

  static async connect(net: LathraNetwork = TESTNET, signer?: Signer): Promise<Vrf> {
    if (!net.vrf) throw new Error(`Lathra VRF is not on ${net.name}`);
    return new Vrf(net.vrf, await ContractHandle.connect(net, net.vrf, VRF_ERRORS, signer));
  }

  /** Asks for a number. Whatever is bet on it has to be fixed before. Returns the draw's id. */
  async draw(caller: string, seed: string | Uint8Array): Promise<Sent<string>> {
    const bytes = typeof seed === "string" ? hexToBytes(seed) : seed;
    if (bytes.length !== 32) throw new RangeError("a seed has 32 bytes");
    const s = await this.h.write<Uint8Array>("draw", { caller, seed: Buffer.from(bytes) });
    return { ...s, result: bytesToHex(s.result) };
  }
  /** Completes a proved draw with drand's signature of its round. Anybody can. Returns the value. */
  async finish(id: string): Promise<Sent<string>> {
    const d = await this.get(id);
    if (!d?.round) throw new LathraError(d ? "NotProved" : "UnknownDraw", d ? `nobody has proved draw ${id} yet` : `there is no draw ${id}`);
    const { signature } = await fetchRound(d.round);
    const s = await this.h.write<Uint8Array>("finish", { id: buffer(id), signature: Buffer.from(uncompressG1(signature)) });
    return { ...s, result: bytesToHex(s.result) };
  }
  async get(id: string): Promise<DrawOnStellar | null> {
    const d = await this.h.read<Record<string, unknown> | undefined>("get_draw", { id: buffer(id) });
    if (!d) return null;
    return { id, caller: String(d.caller), seed: hex(d.seed)!, drawnAt: Number(d.drawn_at), proof: hex(d.proof), round: d.round == null ? null : Number(d.round), value: hex(d.value) };
  }
  /** What the contract itself answers a contract that asks. */
  async number(id: string, min: number, max: number): Promise<number> {
    return Number(await this.h.read<bigint>("number", { id: buffer(id), min: BigInt(min), max: BigInt(max) }));
  }
  /** Has the live contract check a proof and drand's signature of a round (hex, compressed or not). Returns the value they give. */
  async check(id: string, proof: string, round: number, signature: string): Promise<string> {
    return bytesToHex(await this.h.read<Uint8Array>("check", checkArgs(id, { proof, round, signature })));
  }
  /** The same as a transaction, so that the contract's yes is on the ledger. */
  async checkTx(id: string, by: By): Promise<Sent<string>> {
    const s = await this.h.write<Uint8Array>("check", checkArgs(id, by), { force: true });
    return { ...s, result: bytesToHex(s.result) };
  }
  /** Sends something false about a draw to `check`; resolves with the failed transaction. `truth` is asked before and has to be accepted. */
  refusedCheck(id: string, lie: By, truth: By, accepted?: () => void): Promise<Refused> {
    // two pairings, up to 60 million instructions when only the second one fails
    return this.h.refusedBeside("check", checkArgs(id, truth), checkArgs(id, lie), { accepted, instructions: 100_000_000 });
  }
  /** The public key, 192 bytes, hex. It was fixed when the contract was deployed. */
  async key(): Promise<string> {
    return bytesToHex(await this.h.read<Uint8Array>("key"));
  }

  /** A finished draw, checked on this computer: our signature, drand's own (fetched from drand), and the hash of both. Throws if one is false. */
  async checked(id: string): Promise<DrawOnStellar & { proof: string; round: number; value: string }> {
    const [d, key] = await Promise.all([this.get(id), this.key()]);
    if (!d) throw new LathraError("UnknownDraw", `there is no draw ${id}`);
    const { proof, round, value } = d;
    if (!proof || !round || !value) throw new LathraError("NotFinished", `draw ${id} has no number yet`);
    if (!isProof(key, id, proof)) throw false_("the proof is not the VRF key's signature over this draw");
    const { randomness } = await fetchRound(round); // checks drand's signature
    if (valueOf(id, proof, randomness) !== value) throw false_("the number does not follow from the two signatures");
    return { ...d, proof, round, value };
  }

  /**
   * The number of a draw. `ask` asks a server that proves until it says "finished". From `prove` on nobody needs that server: if it stops
   * answering, this account sends `finish` itself. `finish` in the answer is null if somebody else's was first.
   */
  async made(id: string, ask: () => Promise<Making>): Promise<Making> {
    for (const since = Date.now(); ; ) {
      try {
        const m = await ask();
        if (m.step === "finished") return m;
        if (Date.now() - since > 180_000) throw new Error(`the number of draw ${id} has not come in three minutes`);
      } catch (e) {
        const round = (await this.get(id).catch(() => null))?.round;
        if (!round) throw e;
        await sleep(Math.max(0, roundTime(round) * 1000 + 2000 - Date.now()));
        const finish = await this.finish(id).then((s) => s.txHash, async (no: LathraError) => {
          // anybody can finish a draw, so two at the same moment is normal: only the first one counts, and the number is there
          if (no.code === "AlreadyFinished" || (await this.get(id).catch(() => null))?.value) return null;
          throw no;
        });
        return { step: "finished", prove: null, finish };
      }
    }
  }
}

/** A new seed. */
export const newSeed = (): string => bytesToHex(randomBytes(32));

/** Checks a number again, from Stellar and drand alone: no server and no wallet. Throws if something about it is false. */
export async function checkRandom(id: string, o: { min?: number; max?: number; net?: LathraNetwork } = {}): Promise<DrawOnStellar & { proof: string; round: number; value: string; number: number | null }> {
  const d = await (await Vrf.connect(o.net)).checked(id);
  return { ...d, number: o.min === undefined || o.max === undefined ? null : numberIn(d.value, o.min, o.max) };
}
