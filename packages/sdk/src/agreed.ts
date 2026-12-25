/**
 * What a player agreed to, held against what a server says and what is on Stellar. A server tells a session's terms with every answer, and
 * somebody between it and the player could change them. So nothing is signed and nothing is paid unless the terms are the ones the caller of
 * `open` asked for (or, for a friend, the ones `state` showed), they stay the same, and the session on Stellar has them too.
 */
import { seedCommitment } from "./apps.js";
import { roundTime } from "./beacon.js";
import { sessionId } from "./digest.js";
import { LathraError } from "./errors.js";
import { toStroops } from "./amount.js";
import type { OracleRef, Session as OnStellar } from "./hub.js";
import type { AuctionOnStellar } from "./proven.js";

/** The terms of a session, in the server's words. */
export interface Told {
  id: string;
  app: string;
  params: Record<string, unknown>;
  opener: number;
  /** null: a free seat */
  players: (string | null)[];
  stake: string;
  token: string;
  timeoutSecs: number;
  salt: string;
  seedCommitment: string;
  /** what `seedCommitment` is made of, together with the code of an app that was handed in */
  seedHash?: string;
  beaconRound: number | null;
  /** an auction that ends with a proof: the contract that checks it. Servers before 0.4 leave this out */
  proven?: { contract: string } | null;
}
/** What `open` sends. A player is an address, "bot" or "free". */
export interface Asked extends Pick<Told, "app" | "params" | "stake" | "token" | "salt"> {
  opener: string;
  players: string[];
  seconds: number;
  /** the contract that has to check the end */
  proven?: string;
}
/** A server closes a session some time after the last message, so that the result can be paid out: this long at most. */
const CLOSING = 600;

const no = (what: string, is: unknown, agreed: unknown) =>
  new LathraError("NotAgreed", `${what} ${is === undefined ? "is missing" : `is ${JSON.stringify(is)}`}, and you agreed to ${JSON.stringify(agreed)}: nothing was paid`);
/** Equal as JSON, in whatever order the names stand. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return a === b;
  const [x, y] = [Object.entries(a), b as Record<string, unknown>];
  return Array.isArray(a) === Array.isArray(b) && x.length === Object.keys(y).length && x.every(([k, v]) => k in y && same(v, y[k]));
}
function hold(what: string, is: unknown, agreed: unknown) {
  if (!same(is, agreed)) throw no(what, is, agreed);
}

/** An app that was handed in is its code, so the hash that goes on Stellar has to be made of this one's. A server's own apps have a name only. */
function holdCode(told: Told) {
  if (told.app.includes("@")) hold("the hash of its secret and the app's code", told.seedCommitment, seedCommitment(told.app, told.seedHash ?? ""));
}

/** The server's first answer to the opener: is it the session they asked for? */
export function holdAsked(told: Told, asked: Asked, bots: string[]) {
  hold("the app", told.app, asked.app);
  hold("the contract that checks the proof", told.proven?.contract ?? null, asked.proven ?? null);
  holdCode(told);
  hold("the stake", told.stake, asked.stake);
  hold("the token", told.token, asked.token);
  hold("what the app was given", told.params, asked.params);
  hold("the number of players", told.players.length, asked.players.length);
  asked.players.forEach((p, i) => {
    const is = told.players[i];
    if (p === "bot" ? !is || !bots.includes(is) || told.players.indexOf(is) !== i : is !== (p === "free" ? null : p)) throw no(`seat ${i}`, is, p);
  });
  hold("whoever opens it", told.players[told.opener], asked.opener);
  // Stellar makes the number from these two, so another number is another session
  hold("the salt", told.salt, asked.salt);
  hold("the session", told.id, sessionId(asked.opener, asked.salt).toString(16).padStart(16, "0"));
  if (!(told.timeoutSecs >= asked.seconds && told.timeoutSecs <= asked.seconds + CLOSING)) throw no("its time in seconds", told.timeoutSecs, asked.seconds);
}

/** Later answers: a free seat gets taken, a drand round is named, and nothing else may change. */
export function holdSame(told: Told, before: Told) {
  for (const [what, k] of [["the session", "id"], ["the app", "app"], ["the stake", "stake"], ["the token", "token"], ["what the app was given", "params"], ["the opener's seat", "opener"],
    ["the number of seconds", "timeoutSecs"], ["the salt", "salt"], ["the hash of its secret", "seedCommitment"]] as const) hold(what, told[k], before[k]);
  hold("the contract that checks the proof", told.proven?.contract ?? null, before.proven?.contract ?? null);
  hold("the number of players", told.players.length, before.players.length);
  before.players.forEach((p, i) => p && hold(`seat ${i}`, told.players[i], p));
  holdCode(told);
}

/** The drand number decides at the end, so nobody may know it when the stakes go in, and it has to come before the time is over. */
export function holdRound(told: Told, now: number) {
  const at = told.beaconRound ? roundTime(told.beaconRound) : 0;
  if (!(at > now && at < now + told.timeoutSecs)) throw no("the time of its random number", at, `one between ${Math.round(now)} and ${Math.round(now + told.timeoutSecs)}`);
}

/** Before a stake moves: does the contract hold the session that was agreed on? */
export function holdOnStellar(on: OnStellar, told: Told, enclave: string, oracle: OracleRef | null) {
  const its = (s: string) => `${s} on Stellar`;
  hold(its("the stake"), String(on.stake), String(toStroops(told.stake)));
  hold(its("the token"), on.token, told.token);
  hold(its("the list of players"), on.players, told.players);
  hold(its("the machine's key"), on.enclave, enclave);
  hold(its("the hash of its secret"), on.seedCommitment, told.seedCommitment);
  hold(its("the drand round"), Number(on.beaconRound), told.beaconRound);
  hold(its("the oracle"), on.oracle, oracle);
  hold(its("the number of seconds"), on.timeoutAt - on.openedAt, told.timeoutSecs);
}
/** The same for an auction that ends with a proof, on its own contract. */
export function holdAuction(on: AuctionOnStellar, told: Told) {
  const its = (s: string) => `${s} on Stellar`;
  hold(its("the stake"), String(on.stake), String(toStroops(told.stake)));
  hold(its("the token"), on.token, told.token);
  hold(its("the list of players"), on.players, told.players);
  hold(its("what is sold"), on.item, told.params.item);
  hold(its("the reserve"), String(on.reserve), String(reserveOf(told.params)));
  hold(its("the number of seconds"), on.timeoutAt - on.openedAt, told.timeoutSecs);
}
/** An auction's lowest price in stroops, 0 when none is named. */
export const reserveOf = (params: Record<string, unknown>): bigint => toStroops((params.reserve ?? 0) as string | number);
