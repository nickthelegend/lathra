/**
 * Where this page plays: in the secure machine beside our server while one runs and passes the check here, in this browser, and on our own
 * server otherwise. The page says "attested" only of a place that has just passed. Private perps have one place more: a second server of
 * ours, which keeps the accounts encrypted.
 */
import { useEffect, useState } from "react";
import { SequencerClient, checkMachine, type Enclave, type SequencerStatus } from "@lathra/sdk";
import { SEQUENCER_URL, readHub } from "./net";

/** The secure machine, our server, and our second one with encrypted accounts. */
export type Room = "machine" | "quick" | "encrypted";
export interface Place {
  room: Room;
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

async function look(seq: SequencerClient, room: Room): Promise<Place> {
  const status = await seq.status();
  if (!status.ready || status.venue === "practice") return { room, seq, status, machine: null, attested: false };
  const keys = `${status.enclaveKey} ${status.orderKey}`;
  try {
    if (passed?.keys !== keys || Date.now() - passed.at > AGAIN_MS) passed = { keys, at: Date.now(), machine: await checkMachine(await readHub(), status, await seq.attestation()) };
    return { room, seq, status, machine: passed.machine, attested: status.venue === "attested" };
  } catch {
    return { room, seq, status, machine: null, attested: false };
  }
}

/** Everywhere a round of private perps can be. */
export interface Where {
  /** the ones that answer, the best for a new round first */
  places: Place[];
  /** all there are to choose from: our second server too while it does not answer, because its last round is there to be watched */
  rooms: Room[];
  /** where that round is */
  recording: string | null;
}
const base = SEQUENCER_URL.replace(/\/$/, "");
let last: { at: number; all: Promise<Where> } | null = null;
export function everywhere(): Promise<Where> {
  if (last && Date.now() - last.at < 3000) return last.all;
  const all = (async (): Promise<Where> => {
    const own = await look(client(SEQUENCER_URL), "quick");
    const { machine, encrypted, recording } = own.status;
    const beside = (path: string | null | undefined, room: Room) => (path?.startsWith("/") ? look(client(base + path), room).catch(() => null) : null);
    const [there, second] = await Promise.all([beside(machine, "machine"), beside(encrypted, "encrypted")]);
    const on = [there?.machine ? there : null, own, second?.status.ready && second.status.accounts?.window ? second : null].filter((p) => !!p);
    return { places: on, rooms: [...(there?.machine ? ["machine" as const] : []), "quick", ...(encrypted || recording ? ["encrypted" as const] : [])], recording: recording ? base + recording : null };
  })();
  last = { at: Date.now(), all };
  all.catch(() => (last = null));
  return all;
}
/** For the apps: our server, and before it its secure machine if that passed. */
export const places = async (): Promise<Place[]> => (await everywhere()).places.filter((p) => p.room !== "encrypted");
/** Where a payout goes onto an account that stays encrypted: one of the servers above, if it can. null: none */
export const purses = async (): Promise<Place | null> => (await everywhere()).places.find((p) => p.status.accounts?.payouts) ?? null;
/** For a new round of private perps: the best place, or the one asked for. For one that is on: the place that has it. When its machine
    goes quiet the round stays there, and the page says so. */
export async function placeOf(marketId: string | undefined, was: Place | null, room?: Room): Promise<Place> {
  const all = (await everywhere()).places;
  if (!marketId) {
    const at = room ? all.find((p) => p.room === room) : all[0];
    if (!at) throw new Error("no answer from there");
    return at;
  }
  if (was?.machine && !all[0].machine) return was;
  // where it was, it is still: the others would only say that they don't know it
  for (const p of [...all].sort((a, b) => Number(b.seq === was?.seq) - Number(a.seq === was?.seq))) if (await p.seq.market(marketId).then(() => true, () => false)) return p;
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
