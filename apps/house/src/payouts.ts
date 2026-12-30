/** Practice apps can have every seat in one browser. Keep the public settlement
 * outside the sequencer until Stellar accepts it, even across a restart. */
import { mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import {
  BeaconContract, ProvenAuction, SessionHub, TESTNET, friendbot, keypairSigner, practiceNet,
  settleArgs, toStroops,
} from "../../../packages/sdk/src/index.js";
import type { AppSession } from "./gate.js";
import { patience, plays } from "./plays.js";

interface Signed {
  sessionId: string;
  payouts: string[];
  stateRoot: string;
  nonce: number;
  deadline: number;
  mark: { price: string; timestamp: number };
  signature: string;
  pqSignature: string;
  drandRound: number;
}
interface Proof { winner: number; price: string; proof: string }
export interface Candidate extends AppSession {
  result?: Signed | null;
  proven?: { contract: string; end: Proof | null } | null;
}
type Job = { id: string; due: number; expires: number } & ({ proof: Proof } | { signed: Signed });
type Reader = (job: Job) => Promise<{ status: string; timeoutAt: number }>;
type Pay = (job: Job) => Promise<string>;

export class Payouts {
  private pending = new Map<string, Job>();
  private busy = new Set<string>();

  constructor(private dir: string, private read: Reader, private pay: Pay, private say: (line: string) => void) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(dir)) {
      if (!/^[0-9a-f]{16}\.json$/.test(name)) continue;
      const job: Job = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (name !== job.id + ".json") throw new Error("A saved payout has the wrong session number.");
      this.pending.set(job.id, job);
    }
  }

  remember = (s: Candidate) => {
    if (s.phase !== "signed" || !plays(s.app) || !s.endsAt || !/^[0-9a-f]{16}$/.test(s.id) || this.pending.has(s.id)) return;
    // SETTLE_WINDOW in session.rs. Leave time for the beacon and a retry even for a late result.
    const expires = (s.endsAt + 120) * 1000;
    const due = Math.min(expires - 60_000, Date.now() + (patience(s.app) - 15) * 1000);
    const base = { id: s.id, due, expires };
    let job: Job;
    if (s.proven?.end && s.proven.contract === TESTNET.provenAuction) {
      const { winner, price, proof } = s.proven.end;
      job = { ...base, proof: { winner, price, proof } };
    } else if (s.result && BigInt(s.result.sessionId) === BigInt("0x" + s.id)) {
      // Never journal the rest of the session (seed, message log, players or parameters).
      const { sessionId, payouts, stateRoot, nonce, deadline, mark, signature, pqSignature, drandRound } = s.result;
      job = { ...base, signed: { sessionId, payouts, stateRoot, nonce, deadline, mark, signature, pqSignature, drandRound } };
    } else return;
    const file = join(this.dir, s.id + ".json");
    try {
      writeFileSync(file + ".tmp", JSON.stringify(job), { mode: 0o600, flush: true });
      renameSync(file + ".tmp", file);
      this.pending.set(s.id, job);
    } catch (e) {
      this.say(`Could not save payout ${s.id}: ${e}`);
      throw e; // Gate keeps polling until it is saved.
    }
  };

  get idle() { return this.pending.size === 0; }

  async tick() {
    await Promise.all([...this.pending.values()].map(async (job) => {
      const { id } = job;
      if (Date.now() < job.due || this.busy.has(id)) return;
      this.busy.add(id);
      try {
        // After a long outage the RPC may no longer know the session.
        if (Date.now() > job.expires + 300_000) {
          this.say(`The payout window passed for ${id}. Check Stellar for the outcome.`);
          unlinkSync(join(this.dir, id + ".json"));
          this.pending.delete(id);
          return;
        }
        // A page, a bot, or a previous process whose reply was lost may have paid.
        const state = await this.read(job);
        if (state.status === "open") {
          if (Date.now() >= state.timeoutAt * 1000) this.say(`The payout window closed for ${id}.`);
          else this.say(`Paid session ${id} in ${await this.pay(job)}.`);
        }
        unlinkSync(join(this.dir, id + ".json"));
        this.pending.delete(id);
      } catch (e) {
        job.due = Date.now() + 5000;
        this.say(`Could not confirm payout ${id}: ${e}`);
      } finally {
        this.busy.delete(id);
      }
    }));
  }
}

/** One temporary fee account per outstanding payment. Independent rounds never
 * wait for each other's sequence numbers. No wallet survives the process. */
export function practicePayouts(dir: string, signal: AbortSignal, say: (line: string) => void) {
  const net = practiceNet(TESTNET);
  const read: Reader = async (job) => {
    const contract = "proof" in job ? await ProvenAuction.connect(net) : await SessionHub.connect(net);
    return contract.getSession(BigInt("0x" + job.id));
  };
  const accounts = new WeakMap<Job, Keypair>();
  const pay: Pay = async (job) => {
    let kp = accounts.get(job);
    if (!kp) {
      kp = Keypair.random();
      await friendbot(net, kp.publicKey());
      accounts.set(job, kp);
    }
    const signer = keypairSigner(kp, net.passphrase, () => {});
    if ("proof" in job) {
      const auction = await ProvenAuction.connect(net, signer);
      return (await auction.settle(BigInt("0x" + job.id), { ...job.proof, price: toStroops(job.proof.price) })).txHash;
    }
    const round = job.signed.drandRound;
    const beacon = await BeaconContract.connect(net, signer);
    if (!(await beacon.getRound(round))) say(`Posted round ${round} in ${(await beacon.submit(round)).txHash}.`);
    return (await (await SessionHub.connect(net, signer)).settle(settleArgs(job.signed))).txHash;
  };
  const queue = new Payouts(dir, read, pay, say);
  const timer = setInterval(() => void queue.tick(), 1500);
  timer.unref();
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  return queue;
}
