/**
 * Keeps a public server beside its secure machine, so that nobody has to: while the machine answers, Stellar knows its key and its bots
 * sit there, new players are sent to it (`gate.here`). When it stops, or starts again with new keys, they are not, and play on the server
 * itself meanwhile. A player's page does not take our word for any of this: it checks the machine by itself (packages/sdk/src/machine.ts).
 *
 * Registering the keys needs nothing secret. Anybody may do it, with a quote that Intel signed for a program on the contract's list.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { SequencerClient, SessionHub, TESTNET, checkMachine, friendbot, hexToBytes, keypairSigner, type LathraNetwork } from "../../../packages/sdk/src/index.js";
import type { Gate } from "./gate.js";
import type { House } from "./house.js";

const LOOK_MS = 10_000;
/** So many looks without an answer, and new players go elsewhere. */
const MISSES = 2;

export interface MachineOptions {
  url: string;
  net?: LathraNetwork;
  gate: Gate;
  /** the gate's own list: the bots that sit there now */
  bots: House[];
  /** new bots for new keys */
  seat: (signal: AbortSignal) => Promise<House[]>;
  say: (line: string) => void;
  signal: AbortSignal;
}

export async function beside({ url, net = TESTNET, gate, bots, seat, say, signal }: MachineOptions): Promise<void> {
  const seq = new SequencerClient(url);
  const clerk = Keypair.random();
  let paid = false;
  const register = async () => {
    const att = await seq.attestation();
    if (!paid) await friendbot(net, clerk.publicKey());
    paid = true;
    const hub = await SessionHub.connect(net, keypairSigner(clerk, net.passphrase, () => undefined));
    say(`machine: its new key is on Stellar ${(await hub.registerEnclave(hexToBytes(att.quote), att.sessionKey, att.pqKey)).txHash}`);
  };
  let reader: SessionHub | null = null;
  let key = "", misses = 0, last = "", leave = new AbortController();
  while (!signal.aborted) {
    try {
      const s = await seq.status();
      if (!s.ready) throw new Error(s.reason);
      if (s.enclaveKey !== key) {
        gate.here = false;
        reader ??= await SessionHub.connect(net);
        if (!(await reader.getEnclave(s.enclaveKey!))) await register();
        await checkMachine(reader, s, await seq.attestation());
        const old = leave;
        leave = new AbortController();
        const fresh = await seat(AbortSignal.any([signal, leave.signal]));
        void retire(bots.splice(0, bots.length, ...fresh), old);
        for (const b of fresh) void b.run();
        key = s.enclaveKey!;
      }
      misses = 0;
      if (!gate.here) say(`machine: open, key ${key.slice(0, 16)}…`);
      [gate.here, last] = [true, ""];
    } catch (e) {
      if (++misses >= MISSES) gate.here = false;
      const why = (e as Error).message;
      if (why !== last) say(`machine: ${why}${gate.here ? "" : ". Players stay on this server."}`);
      last = why;
    }
    await new Promise((r) => setTimeout(r, LOOK_MS));
  }
}

/** The bots of a machine that is gone take their stakes back, and everybody's with them, before they leave. */
async function retire(old: House[], leave: AbortController) {
  for (let i = 0; i < 120 && old.some((b) => !b.idle); i++) await new Promise((r) => setTimeout(r, 30_000));
  leave.abort();
}
