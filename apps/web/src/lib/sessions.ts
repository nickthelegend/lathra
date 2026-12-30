/** Sessions across every SessionHub this app knows: the attested one, the practice one, and retired versions. */
import { numberRounds, practiceNet, readRound, readRounds, SessionHub, type Session } from "@lathra/sdk";
import { NET, RETIRED, deployment, readHub, readRetiredHub, type RetiredHub } from "./net";

export type HubKind = "attested" | "practice" | "retired";
export interface HubRef {
  kind: HubKind;
  /** e.g. "v3", "Practice", "v2" */
  name: string;
  contract: string;
  deployedAt: string;
  connect: () => Promise<SessionHub>;
}

let practice: Promise<SessionHub> | null = null;
export const readPracticeHub = () => (practice ??= SessionHub.connect(practiceNet(NET)).catch((e) => { practice = null; throw e; }));

export const ATTESTED: HubRef = { kind: "attested", name: "v3", contract: NET.sessionHub, deployedAt: deployment.sessionHub.deployedAt, connect: readHub };
export const PRACTICE: HubRef = { kind: "practice", name: "Practice", contract: NET.practiceHub, deployedAt: deployment.practiceHub.deployedAt, connect: readPracticeHub };
const retired = (h: RetiredHub): HubRef => ({ kind: "retired", name: h.version, contract: h.contract, deployedAt: h.deployedAt, connect: () => readRetiredHub(h.contract) });
/** Newest first. v1 and v2 numbered their sessions. */
const OLD = [...RETIRED].reverse().map(retired);
const NUMBERED = OLD.filter((h) => h.name === "v2" || h.name === "v1");

/** Ids up to v2 are 1, 2, 3; since v3 they are random 64-bit numbers. */
const numbered = (id: bigint) => id < 1_000_000_000n;
/** What the explorer and the ticket print beside a round's number: the first 8 hex digits of its id. */
export const sessionHash = (id: bigint) => (numbered(id) ? `#${id}` : id.toString(16).padStart(16, "0").slice(0, 8));
/** The attested contract pays only on the signature of a key that came with Intel's quote, so a paid round there ran on a secure machine. */
export const isAttested = (s: Session, hub: HubRef) => hub.kind === "attested" && s.status === "settled";
export const isSessionId = (s: string) => /^\d{1,20}$/.test(s) && BigInt(s) > 0n && BigInt(s) < 2n ** 64n;

/** Looks for a session on the hubs that could have issued its id. */
export async function findSession(id: string): Promise<{ session: Session; hub: HubRef } | null> {
  if (!isSessionId(id)) return null;
  const n = BigInt(id);
  const hubs = numbered(n) ? NUMBERED : [ATTESTED, PRACTICE, ...OLD.filter((h) => !NUMBERED.includes(h))];
  const hit = await readRound(NET, hubs.map((h) => h.contract), n);
  if (hit) return { session: hit.session, hub: hubs.find((h) => h.contract === hit.contract)! };
  // not among the live entries: ask every contract before saying that there is no such round
  for (const hub of hubs) {
    try {
      return { session: await (await hub.connect()).getSession(n), hub };
    } catch (e) {
      if ((e as { code?: string }).code !== "UnknownSession") throw e;
    }
  }
  return null;
}

/** The hubs whose rounds the explorer lists. */
const LISTED = [ATTESTED, PRACTICE, NUMBERED[0]];

export interface Listed { session: Session; hub: HubRef; /** 1 for the first round these hubs ever opened, null when that is not known */ n: number | null }

/** The newest sessions of the live hubs and of v2, newest first, each with its number in the order they opened. */
export async function recentSessions(limit = 20): Promise<Listed[]> {
  const read = await readRounds(NET, LISTED.map((h) => h.contract), limit);
  const all = numberRounds(read.map((r, i) => ({ ...r, since: Date.parse(LISTED[i].deployedAt) / 1000 })));
  return all.slice(0, limit).map((x) => ({ ...x, hub: LISTED.find((h) => h.contract === x.contract)! }));
}

/** Rounds this browser has read before. Only finished ones: nothing about them can change any more, their number neither. */
const KEPT = "lathra.rounds.1";
export function keepRounds(l: Listed[]) {
  const done = l.filter((x) => x.session.status !== "open" && x.n).map(({ session, hub, n }) => ({ session, contract: hub.contract, n }));
  try {
    localStorage.setItem(KEPT, JSON.stringify(done, (_, v) => (typeof v === "bigint" ? { int: String(v) } : v)));
  } catch { /* no room in this browser: the next visit reads them again */ }
}
export function keptRounds(): Listed[] {
  try {
    const l = JSON.parse(localStorage.getItem(KEPT) ?? "[]", (_, v) => (typeof v?.int === "string" ? BigInt(v.int) : v)) as { session: Session; contract: string; n: number }[];
    return l.flatMap(({ session, contract, n }) => LISTED.filter((h) => h.contract === contract).map((hub) => ({ session, hub, n })));
  } catch {
    return [];
  }
}

let numbers: Promise<Map<string, number>> | null = null;
/** The number of one round, or null when it is not known: its hub is not one the explorer lists, or remembers only newer rounds. Numbers never change, so they are read once. */
export async function roundNumber(id: bigint, contract: string): Promise<number | null> {
  const read = () => recentSessions(Infinity).then((l) => new Map(l.flatMap((x) => (x.n ? [[`${x.hub.contract}${x.session.id}`, x.n] as const] : []))));
  const key = `${contract}${id}`;
  if (!(await numbers?.catch(() => null))?.has(key)) numbers = read();
  return (await numbers!).get(key) ?? null;
}

/** Finds a round by what the explorer shows of it: "69", "Round 69", or the start of its hash. A full session id works too. "old": there is one with that number, but its hub no longer lists it. */
export async function lookUpRound(text: string): Promise<string | "old" | null> {
  const s = text.trim().toLowerCase().replace(/^round\s*/, "").replace(/^(#|0x)/, "");
  if (!/^[0-9a-f]{1,20}$/.test(s)) return null;
  const all = await recentSessions(Infinity);
  const hit = all.find((x) => String(x.n) === s || (s.length >= 6 && x.session.id.toString(16).padStart(16, "0").startsWith(s)));
  if (hit) return String(hit.session.id);
  if (/^\d+$/.test(s) && Number(s) > 0 && Number(s) < (all[0]?.n ?? 0)) return "old";
  return isSessionId(s) && (await findSession(s)) ? s : null;
}
