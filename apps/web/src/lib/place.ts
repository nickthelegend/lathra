/**
 * Where this page plays: in the secure machine beside our server while one runs and passes the check here, in this browser, and on our own
 * server otherwise. The page says "attested" only of a place that has just passed.
 */
import { useEffect, useState } from "react";
import { SequencerClient, checkMachine, type Enclave, type SequencerStatus } from "@lathra/sdk";
import { SEQUENCER_URL, readHub } from "./net";

export interface Place {
  seq: SequencerClient;
  status: SequencerStatus;
  /** the machine as Stellar has it. null: none, or its proof does not hold */
  machine: Enclave | null;
  /** a rehearsal passes the same check on a contract of its own, and is not */
  attested: boolean;
}
const clients = new Map<string, SequencerClient>();
const client = (url: string) => clients.get(url) ?? clients.set(url, new SequencerClient(url)).get(url)!;
/** The keys that passed, so that they are not read from Stellar with every look. */
let passed: { keys: string; at: number; machine: Enclave } | null = null;
const AGAIN_MS = 5 * 60_000;

async function look(seq: SequencerClient): Promise<Place> {
  const status = await seq.status();
  if (!status.ready || status.venue === "practice") return { seq, status, machine: null, attested: false };
  const keys = `${status.enclaveKey} ${status.orderKey}`;
  try {
    if (passed?.keys !== keys || Date.now() - passed.at > AGAIN_MS) passed = { keys, at: Date.now(), machine: await checkMachine(await readHub(), status, await seq.attestation()) };
    return { seq, status, machine: passed.machine, attested: status.venue === "attested" };
  } catch {
    return { seq, status, machine: null, attested: false };
  }
}

let last: { at: number; all: Promise<Place[]> } | null = null;
/** Our server, and before it its secure machine if that passed. */
export function places(): Promise<Place[]> {
  if (last && Date.now() - last.at < 3000) return last.all;
  const all = (async () => {
    const own = await look(client(SEQUENCER_URL));
    const there = own.status.machine?.startsWith("/") ? await look(client(SEQUENCER_URL.replace(/\/$/, "") + own.status.machine)).catch(() => null) : null;
    return there?.machine ? [there, own] : [own];
  })();
  last = { at: Date.now(), all };
  all.catch(() => (last = null));
  return all;
}
/** For a round that is on: the place that has it. When its machine goes quiet the round stays there, and the page says so. */
export async function placeOf(marketId: string | undefined, was: Place | null): Promise<Place> {
  const all = await places();
  if (!marketId) return all[0];
  if (was?.machine && !all[0].machine) return was;
  for (const p of all) if (await p.seq.market(marketId).then(() => true, () => false)) return p;
  return was ?? all[0];
}

/** Where somebody who starts now would play. null: not known yet. */
export function usePlace(): Place | null {
  const [place, set] = useState<Place | null>(null);
  useEffect(() => {
    const ask = () => void places().then((all) => set(all[0]), () => set(null));
    ask();
    const id = setInterval(() => document.visibilityState === "visible" && ask(), 30_000);
    return () => clearInterval(id);
  }, []);
  return place;
}
