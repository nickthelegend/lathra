/**
 * One random number from Lathra VRF, as this page follows it: this browser's test wallet sends `draw`, the server `prove` and `finish`
 * (docs/VRF.md). It lives outside the pages, so a draw goes on while the visitor walks through the site, and in localStorage, so it goes
 * on after a reload: the number belongs to the draw on Stellar, not to the tab.
 */
import { useSyncExternalStore } from "react";
import { Vrf, balances, checkRandom, connect, fetchRound, hexToBytes, bytesToHex, keypairSigner, newSeed, numberIn, roundTime, type Lathra, type Making } from "@lathra/sdk";
import { Buffer } from "buffer";
import { hasWallet, wallet } from "./lathra";
import { NET, SEQUENCER_URL } from "./net";
import { plain } from "./plain";

export const SPAN = { min: 1, max: 100 } as const;
type Txs = { draw: string | null; prove: string | null; finish: string | null };

/** What is known of a draw. Everything but the number is as Stellar and drand have it. */
export interface Drawn {
  id: string | null;
  number: number | null;
  proof: string | null;
  round: number | null;
  /** drand's number of that round, and its signature of it */
  drand: string | null;
  signature: string | null;
  txs: Txs;
  /** the address of the test wallet that was made for this draw, if one was */
  wallet: string | null;
  /** Unix seconds, by Stellar's clock */
  at: number | null;
  /** from the press to the checked number, if this page was there all the time */
  ms: number | null;
  mine: boolean;
  /** both signatures and the hash were checked in this browser */
  checked: boolean;
}
/** `making`: a test wallet, for whoever has none. `sending`: the visitor's own transaction. `proving` and `waiting` are the server's words, `checking` starts when drand's number is due. */
export type Step = "making" | "sending" | "proving" | "waiting" | "checking";
export interface Trouble {
  why: string;
  /** Unix ms from which on it is worth another try */
  freeAt: number | null;
}
export interface Server {
  ready: boolean;
  reason?: string;
  freeAt: number | null;
}
export interface Random {
  drawn: Drawn;
  step: Step | null;
  /** when this one was asked for, Unix ms */
  since: number;
  server: Server | null;
  bad: Trouble | null;
}

/** Drawn on December 25 and looked up by `pnpm verify` ever since (deployments/testnet-runs.jsonl). */
const FIRST = {
  id: "629c5d1c125e926c1c5f9566fb642f2aad4b105d3d4e8ad75be172f06edfce1d",
  number: 60,
  txs: {
    draw: "070e3b0d8bd2619387ede97836dc4376c5ad757b5edcd058866cef6ccf9b142a",
    prove: "b32c31a55ad6dfd899bb68fd7a49f985fb23f052ee376ab2e98bf7121ba15769",
    finish: "fc9ea4f818448ef65f371645fb6407e03e760a54369f3a2daa6edd5339af10de",
  },
};
const NOTHING: Drawn = { id: null, number: null, proof: null, round: null, drand: null, signature: null, txs: { draw: null, prove: null, finish: null }, wallet: null, at: null, ms: null, mine: false, checked: false };

const REST: Drawn = { ...NOTHING, id: FIRST.id, number: FIRST.number, txs: FIRST.txs };
let state: Random = { drawn: REST, step: null, since: 0, server: null, bad: null };
const watching = new Set<() => void>();
const set = (next: Partial<Random>) => {
  state = { ...state, ...next };
  watching.forEach((f) => f());
};
const learn = (next: Partial<Drawn>) => set({ drawn: { ...state.drawn, ...next } });

/** The draw this browser asked for last. The seed is written down before anything is sent: the id follows from it. */
interface Kept {
  seed: string;
  caller: string;
  since: number;
  id?: string;
  txs: Txs;
}
const KEPT = "lathra.random";
const kept = (): Kept | null => {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "null") as Kept | null;
  } catch {
    return null;
  }
};
const keep = (k: Kept | null) => (k ? localStorage.setItem(KEPT, JSON.stringify(k)) : localStorage.removeItem(KEPT));

/** The key is with the server, not with a secure machine beside it. */
const SERVER = SEQUENCER_URL.replace(/\/$/, "");
class Refusal extends Error {
  constructor(message: string, readonly freeIn?: number) {
    super(message);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const after = (seconds?: number | null) => (seconds ? Date.now() + seconds * 1000 : null);

let reader: Promise<Vrf> | null = null;
/** For questions: nobody signs. */
export const readVrf = () => (reader ??= Vrf.connect(NET).catch((e: Error) => {
  reader = null;
  throw e;
}));

type Answer = Making & { round: number | null; roundAt: number | null };
async function ask(id: string): Promise<Answer> {
  const res = await fetch(`${SERVER}/vrf/${id}`, { method: "POST", signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new Refusal("Our server doesn’t answer.");
  });
  const said = (await res.json().catch(() => ({}))) as Answer & { error?: string; freeIn?: number };
  if (!res.ok) throw new Refusal(said.error ?? `Our server answers ${res.status}.`, said.freeIn);
  return said;
}

/** Whether the server draws numbers now, in its own words. */
async function look() {
  const said = await fetch(`${SERVER}/vrf`, { signal: AbortSignal.timeout(10_000) }).then(async (r) => {
    if (r.ok) return (await r.json()) as { ready: boolean; contract: string | null; reason?: string; freeIn?: number };
    throw new Error(String(r.status));
  }).catch(() => ({ ready: false, contract: null, reason: "Our server doesn’t answer.", freeIn: undefined }));
  const other = said.ready && said.contract !== NET.vrf;
  set({ server: { ready: said.ready && !other, reason: other ? "This server proves for another contract." : said.reason, freeAt: after(said.freeIn) } });
}

let lathra: Promise<Lathra> | null = null;
const player = () => (lathra ??= connect(wallet(), { server: SEQUENCER_URL, net: NET }).catch((e: Error) => {
  lathra = null;
  throw e;
}));

/** From a draw that is on Stellar to its number. Every step is shown when the server or Stellar has it. */
async function follow(k: Kept & { id: string }, here: boolean) {
  const { id } = k;
  const note = (txs: Partial<Txs>) => {
    for (const [name, tx] of Object.entries(txs)) if (tx) k.txs = { ...k.txs, [name]: tx };
    keep(k);
    learn({ txs: k.txs });
  };
  set({ step: "proving" });
  // from `prove` on nobody needs the server any more: if it goes quiet, this wallet sends `finish` itself
  const vrf = await Vrf.connect(NET, keypairSigner(wallet(), NET.passphrase));
  // a question needs no account
  const read = await readVrf();
  let due = 0;
  const step = async () => {
    const m = await ask(id);
    note({ prove: m.prove, finish: m.finish });
    if (m.step === "waiting" && state.step === "proving") {
      learn({ round: m.round });
      set({ step: "waiting" });
      // the proof is on Stellar now, for everybody
      void read.get(id).then((d) => d?.proof && state.drawn.id === id && learn({ proof: d.proof }), () => undefined);
      due = window.setTimeout(() => state.drawn.id === id && state.step === "waiting" && set({ step: "checking" }), Math.max(0, m.roundAt! * 1000 - Date.now()));
    }
    return m;
  };
  if (!here && (await read.get(id))?.value) await step().catch(() => undefined); // only for the links
  else await vrf.made(id, step).then((m) => note({ finish: m.finish }), async (e: Error) => {
    // two can send `finish` at the same time, and only the first one counts. The number is there all the same
    if (!(await read.get(id).catch(() => null))?.value) throw e;
  }).finally(() => clearTimeout(due));
  set({ step: "checking" });
  // both check our signature, drand's and the hash in this browser before they name a number; the second one needs no server
  const [{ number, value }, [d, { randomness, signature }]] = await Promise.all([
    here ? player().then((l) => l.random({ ...SPAN, id })) : checkRandom(id, { ...SPAN, net: NET }),
    read.get(id).then(async (d) => [d!, await fetchRound(d!.round!)] as const),
  ]);
  if (d.value !== value) throw new Error("Stellar has another number for this draw.");
  learn({ number, proof: d.proof, round: d.round, drand: randomness, signature, at: d.drawnAt, ms: here ? Date.now() - k.since : null, checked: true });
  set({ step: null });
}

const failed = (e: unknown) => {
  const { message, freeIn } = e as Refusal;
  set({ step: null, bad: { why: plain(message.split(" The draw stays on Stellar")[0]), freeAt: after(freeIn) } });
};

/** Testnet's faucet gives a new wallet its account. Only after a press: a visitor who draws nothing gets none. */
async function account(l: Lathra, address: string, isNew: boolean) {
  const missing = isNew || (await balances(address, NET.horizon).then(() => false, (e: { response?: { status?: number } }) => e.response?.status === 404));
  if (missing) {
    set({ step: "making" });
    learn({ wallet: address });
  }
  await l.fund(NET.nativeToken, 0n).catch((e: Error) => {
    const code = /HTTP (\d+)/.exec(e.message)?.[1];
    learn({ wallet: null });
    throw new Refusal(code ? `Testnet’s faucet says no (HTTP ${code}), so there is no test wallet yet.` : "Testnet’s faucet doesn’t answer, so there is no test wallet yet.");
  });
  set({ step: "sending" });
}

/** The visitor's one press. */
export async function draw() {
  if (state.step) return;
  const isNew = !hasWallet(), me = wallet();
  const k: Kept = { seed: newSeed(), caller: me.publicKey(), since: Date.now(), txs: NOTHING.txs };
  set({ step: isNew ? "making" : "sending", since: k.since, bad: null, drawn: { ...NOTHING, mine: true, wallet: isNew ? k.caller : null } });
  try {
    await account(await player(), k.caller, isNew);
    keep(k);
    const sent = await (await Vrf.connect(NET, keypairSigner(me, NET.passphrase))).draw(k.caller, k.seed);
    k.id = sent.result;
    k.txs = { ...k.txs, draw: sent.txHash };
    keep(k);
    learn({ id: k.id, txs: k.txs });
    await follow(k as Kept & { id: string }, true);
  } catch (e) {
    failed(e);
    void look();
  }
}

/** The draw is on Stellar, and only its number is still wanted: after a reload, or when the server had enough for a while. */
export async function goOn() {
  const k = kept();
  if (state.step || !k) return;
  set({ step: k.id ? "proving" : "sending", since: k.since, bad: null, drawn: { ...NOTHING, mine: true, id: k.id ?? null, txs: k.txs } });
  try {
    if (!k.id) {
      // the tab was closed while the transaction was on its way
      const vrf = await readVrf();
      const id = bytesToHex(await vrf.h.read<Uint8Array>("draw_id", { caller: k.caller, seed: Buffer.from(hexToBytes(k.seed)) }));
      while (!(await vrf.get(id))) {
        if (Date.now() - k.since > 60_000) return keep(null), start(); // it never arrived, and cost nothing
        await sleep(2_000);
      }
      k.id = id;
      keep(k);
      learn({ id });
    }
    await follow(k as Kept & { id: string }, false);
  } catch (e) {
    failed(e);
  }
}

let first: Promise<Drawn> | null = null;
/** The draw of December 25, checked in this browser again, from Stellar and drand alone. */
export const readFirst = () => (first ??= (async () => {
  const d = await (await readVrf()).checked(FIRST.id);
  const { randomness, signature } = await fetchRound(d.round);
  if (numberIn(d.value, SPAN.min, SPAN.max) !== FIRST.number) throw new Error("the recorded number is not the one on Stellar");
  return { ...REST, proof: d.proof, round: d.round, drand: randomness, signature, at: d.drawnAt, checked: true };
})().catch((e: Error) => {
  first = null;
  throw e;
}));
/** Nothing of this browser's own yet. */
async function start() {
  set({ step: null, bad: null, drawn: REST });
  const drawn = await readFirst();
  if (state.drawn.id === FIRST.id) set({ drawn });
}

let begun = false;
function watch(f: () => void) {
  watching.add(f);
  if (!begun) {
    begun = true;
    void look();
    if (kept()) void goOn();
    else void start().catch(() => undefined);
  }
  // a server that said no is asked again
  const again = setInterval(() => state.server?.ready === false && void look(), 20_000);
  return () => {
    watching.delete(f);
    clearInterval(again);
  };
}
export const useRandom = () => useSyncExternalStore(watch, () => state);

export type Bit = { step: "asking" | "refused" | "silent"; /** where the changed character is, and what it became */ at: number; to: string; real: boolean; why?: string };
/** The live contract is asked twice: about the proof as it is, which it has to take, and about the same one with its last bit changed. */
export async function bend(d: Drawn, tell: (b: Bit) => void) {
  const { id, proof, round, signature } = d;
  const at = proof!.length - 1;
  const to = (parseInt(proof![at], 16) ^ 1).toString(16);
  tell({ step: "asking", at, to, real: false });
  try {
    const vrf = await readVrf();
    if (numberIn(await vrf.check(id!, proof!, round!, signature!), SPAN.min, SPAN.max) !== d.number) throw new Error("The contract comes to another number.");
    tell({ step: "asking", at, to, real: true });
    const took = await vrf.check(id!, proof!.slice(0, -1) + to, round!, signature!).then(() => true, (e: Error) => {
      if (/Crypto|InvalidProof/.test(e.message)) return false;
      throw e; // no answer is no refusal
    });
    tell(took ? { step: "silent", at, to, real: true, why: "The contract took it." } : { step: "refused", at, to, real: true });
  } catch (e) {
    tell({ step: "silent", at, to, real: false, why: (e as Error).message.slice(0, 80) });
  }
}
export const roundUrl = (round: number) => `https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/${round}`;
/** When drand makes this round, Unix ms. */
export const dueAt = (round: number) => roundTime(round) * 1000;
