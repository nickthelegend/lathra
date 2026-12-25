/**
 * The steps from a new Phala Cloud account to a private round on testnet.
 * Run them through scripts/phala.sh; docs/PHALA.md walks through every one.
 *
 * Each step says what it will do and what it costs, asks before it spends or
 * deletes anything, and can be run again. No key is ever read or printed here:
 * Phala's is used by Phala's own program, the hub's by the stellar program.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Buffer } from "node:buffer";
import { fileURLToPath } from "node:url";
import { hexToBytes } from "@noble/hashes/utils.js";
import { Config, Contract, Keypair, Transaction, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import {
  BeaconContract,
  HUB_ERRORS,
  PriceFeed,
  SequencerClient,
  SessionHub,
  TESTNET,
  buyTestUsdc,
  checkAttestationKeys,
  checkMachine,
  connect,
  deploy as handIn,
  friendbot,
  explain,
  keypairSigner,
  offerFor,
  parseTdxQuote,
  priceToMicro,
  reach,
  roundTime,
  txUrl,
  type AccountMsg,
  type LathraNetwork,
  type MarketState,
  type SequencerAttestation,
  type SequencerStatus,
  type ServerMsg,
} from "../../packages/sdk/src/index.js";
import { sendOnce, spendable } from "../../packages/sdk/src/fee-bump.js";
import { REGISTERING, bootEvents, measuredApp, renderCompose, sha256Hex } from "./checks.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const REPO = "nickthelegend/lathra";
const IMAGE = "ghcr.io/nickthelegend/lathra-sequencer";
const NAME = process.env.LATHRA_PHALA_NAME ?? "lathra-sequencer";
const TYPE = process.env.LATHRA_PHALA_TYPE ?? "tdx.small";
const DISK_GB = 20;
const TEMPLATE = `${ROOT}deploy/phala/docker-compose.yml`;
/** The newest production system on https://cloud.phala.com/reference-values/os-images on 22 December 2026. */
const OS_IMAGE = process.env.LATHRA_PHALA_OS ?? "dstack-0.6.7";
/** https://cloud.phala.com/about/pricing, read on 22 December 2026. The machine's own price is read live. */
const DISK_USD_PER_GB_HOUR = 0.000139;
const PHALA_API = "https://cloud-api.phala.com/api/v1";
/** The answers this file reads are of this version. Phala's program takes the newest by itself, and on December 25 that one knew no machine by its name any more. */
const PHALA_VERSION = "2026-06-23";
const ADMIN = process.env.LATHRA_ADMIN ?? "lathra-deployer";
/** The variable of the repository that holds the machine's last hour, and the workflow that deletes the machine then. */
const UNTIL = "LATHRA_PHALA_UNTIL";
const BRAKE = "phala-end.yml";
const STAKE = 1_000_000_000n; // 100 USDC each
const SIZE = 1000; // XLM

// ------------------------------------------------------------ which network

/**
 * Testnet, unless LATHRA_REHEARSAL names a file with a private network: CI runs
 * these same steps there against dstack's simulator. Nothing in a rehearsal is attested.
 */
interface Rehearsal extends LathraNetwork {
  sequencer: string;
}
const PUBLIC = ["Test SDF Network ; September 2015", "Test SDF Future Network ; October 2022", "Public Global Stellar Network ; September 2015"];
const rehearsal: Rehearsal | null = process.env.LATHRA_REHEARSAL ? JSON.parse(readFileSync(process.env.LATHRA_REHEARSAL, "utf8")) : null;
if (rehearsal) {
  if (PUBLIC.includes(rehearsal.passphrase)) throw new Error("a rehearsal runs on a private network only");
  Config.setAllowHttp(true);
}
const net: LathraNetwork = rehearsal ?? TESTNET;

// ------------------------------------------------------------ talking

const yes = process.argv.includes("--yes");
const say = (s = "") => console.log(s);
const ok = (s: string) => say(`  ok      ${s}`);
const note = (s: string) => say(`          ${s}`);
/** Stops the step: nothing after it ran. */
class Stop extends Error {}
function stop(s: string): never {
  throw new Stop(s);
}
function missing(what: string, how: string): never {
  stop(`Setup required: ${what}\n${how.replace(/^/gm, "  ")}`);
}

async function agree(question: string) {
  if (yes) return;
  if (!process.stdin.isTTY) stop(`${question}\n  Nobody is here to answer. Add --yes to go ahead without being asked.`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = await rl.question(`${question} Type yes: `);
  rl.close();
  if (a.trim().toLowerCase() !== "yes") stop("Nothing was done.");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const xlm = (stroops: bigint) => `${(Number(stroops) / 1e7).toFixed(stroops < 10_000_000n ? 4 : 1)} XLM`;
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-6)}`;

// ------------------------------------------------------------ what earlier steps left behind

interface State {
  image?: { ref: string; source: string };
  /** Phala's id for the machine, written down as soon as Phala says it */
  app?: string;
  url?: string;
  attested?: { measurement: string; sessionKey: string; at: string };
  /** a machine that this computer deletes, and not GitHub: `pid` is the program that waits for `end` */
  sitting?: { from: number; end: number; pid: number };
}
const DIR = process.env.LATHRA_PHALA_STATE ?? `${ROOT}.lathra`;
const STATE = `${DIR}/${rehearsal ? "phala-rehearsal" : "phala"}.json`;
const written = (): State => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {});
const state: State = written();
/** Writes down these fields only: another step may have written others in the meantime. */
function remember(s: Partial<State>) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(STATE, JSON.stringify({ ...written(), ...s }, null, 2) + "\n");
  Object.assign(state, s);
}

// ------------------------------------------------------------ other programs

function run(cmd: string, args: string[], opts: { show?: boolean } = {}) {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    cwd: ROOT,
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", opts.show ? "inherit" : "pipe"],
    env: { ...process.env, STELLAR_NO_UPDATE_CHECK: "1" },
  });
  return { ok: r.status === 0, found: (r.error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT", out: r.stdout ?? "", err: r.stderr ?? "" };
}

interface Machine {
  app_id: string;
  status: string;
  resource: { instance_type?: string | null };
  gateway: { base_domain?: string | null };
  endpoints?: { app: string }[] | null;
  compose_file?: { docker_compose_file?: string } | string | null;
}

/** Runs Phala's program and reads its JSON. A missing program, key or credit is named. */
function phala<T>(args: string[]): T {
  return ask<T>(args) ?? stop(`Phala does not know what "phala ${args.join(" ")}" is about. Look at https://cloud.phala.com/dashboard`);
}
/** The same, with null for something that does not exist. */
function ask<T>(args: string[]): T | null {
  const r = run("phala", ["--api-version", PHALA_VERSION, ...args, "--json"]);
  if (!r.found) missing("Phala's program", "npm install --global phala@1.3.1");
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(r.out.slice(r.out.indexOf("{")));
  } catch {
    stop(`phala ${args.join(" ")} gave no readable answer:\n${(r.err || r.out).trim().slice(-600)}`);
  }
  if (r.ok && j.success !== false) return j as T;
  if (j.http_status === 401) missing("a Phala account", "Sign up at https://cloud.phala.com/register, then run: phala login\n(or put the key in PHALA_CLOUD_API_KEY, in your shell only)");
  if (j.http_status === 404 || /CVM not found/i.test(String(j.error))) return null;
  return stop(`Phala refused "phala ${args.join(" ")}": ${String(j.error ?? r.err).slice(0, 400)}`);
}
interface Listed {
  appId: string;
  cvmName: string;
  status: string;
}
/** Our machine on Phala's list. Only the list says that there is none: a "not found" about a name or an id proves nothing. An answer that can't be read stops the step. */
function listed(app = state.app): Listed | null {
  for (let page = 1; ; page++) {
    const l = phala<{ items?: Listed[]; totalPages?: number }>(["cvms", "list", "--page", String(page)]);
    if (!Array.isArray(l.items) || typeof l.totalPages !== "number" || l.items.some((m) => typeof m.appId !== "string" || typeof m.cvmName !== "string")) stop("Phala's list of machines looks different from the one this script can read. Look at https://cloud.phala.com/dashboard");
    const ours = l.items.find((m) => m.cvmName === NAME || m.appId === app);
    if (ours || page >= l.totalPages) return ours ?? null;
  }
}
/** What Phala knows about our machine, or null if there is none on its list. */
function machine(compose = false): Machine | null {
  const on = listed();
  return on && phala<Machine>(["cvms", "get", on.appId, ...(compose ? ["--include-compose"] : [])]);
}
/** Looks until Phala shows it. One look that fails is no reason to give up on a machine that costs money. */
async function seen<T>(what: string, minutes: number, look: () => T | null | false): Promise<T> {
  let last = "";
  for (const end = Date.now() + minutes * 60_000; Date.now() < end; await sleep(5000)) {
    try {
      const v = look();
      if (v) return v;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  return stop(`Phala didn't show ${what} in ${minutes} minutes. Look at https://cloud.phala.com/dashboard\n${last}`);
}
/** Deletes our machine and looks until Phala's list is without it three times in a row. `soon`: false when there is no more time to look. */
async function away(soon: () => boolean, log: (s: string) => void): Promise<boolean> {
  let asked = 0;
  for (let empty = 0; soon(); await sleep(5000)) {
    try {
      const on = listed();
      empty = on ? 0 : empty + 1;
      if (empty === 3) return true;
      // it is asked again as long as the machine is there: nobody knows what became of the last time
      if (on && Date.now() - asked > 30_000) {
        asked = Date.now();
        if (!ask(["cvms", "delete", on.appId, "--yes"])) log(`Phala finds no ${on.appId} to delete, but lists it`);
      }
    } catch (e) {
      empty = 0;
      log(`not deleted yet, trying again: ${(e as Error).message.split("\n")[0]}`);
      await sleep(10_000);
    }
  }
  return false;
}
const addressOf = (m: Machine) => (m.endpoints?.map((e) => e.app).find((u) => u.includes("-8790.")) ?? (m.gateway.base_domain ? `https://${m.app_id}-8790.${m.gateway.base_domain}` : undefined))?.replace(/\/$/, "");
const composeOf = (m: Machine) => (typeof m.compose_file === "string" ? m.compose_file : (m.compose_file?.docker_compose_file ?? ""));

interface Price {
  id: string;
  vcpu: number;
  memory_mb: number;
  hourly_rate: string | number;
}
async function price(): Promise<{ type: Price; hour: number; disk: number }> {
  const res = await fetch(`${PHALA_API}/instance-types/cpu`);
  if (!res.ok) stop(`Phala's price list answered HTTP ${res.status}: ${PHALA_API}/instance-types/cpu`);
  const { items } = (await res.json()) as { items: Price[] };
  const type = items.find((t) => t.id === TYPE) ?? stop(`Phala has no machine called ${TYPE}. It has: ${items.map((t) => t.id).join(", ")}`);
  const disk = DISK_GB * DISK_USD_PER_GB_HOUR;
  return { type, hour: Number(type.hourly_rate) + disk, disk };
}

// ------------------------------------------------------------ the brake

/** The machine's last hour, as GitHub has it. null: none is set, or it is over. */
function lastHour(): number | null {
  const at = Date.parse(run("gh", ["variable", "get", UNTIL, "--repo", REPO]).out.trim());
  return at > Date.now() ? at : null;
}
const noEnd = () => missing("the machine's last day", "scripts/phala.sh until 2026-12-30     (or another day; costs nothing by itself)");
const HOUR = 3_600_000;

async function until() {
  say("Sets the day on which GitHub deletes the machine, whatever happens to this computer. Costs nothing.\n");
  const day = process.argv[3] ?? "";
  const now = day === "now"; // a trial while there is no machine, and the way out from any computer
  const end = now ? Date.now() : /^\d{4}-\d\d-\d\d$/.test(day) ? Date.parse(`${day}T23:00:00Z`) : NaN;
  if (!now && !(end > Date.now() && end < Date.now() + 31 * 24 * HOUR)) stop("Until which day? Within a month from now, like this: scripts/phala.sh until 2026-12-30\n  Or: scripts/phala.sh until now");
  const { type, hour } = await price();
  say(now ? "  At its next look, 17 or 47 minutes past the hour, GitHub deletes the machine if there is one." : `  From now until ${day}, 23:00 UTC, a ${type.id} costs ${usd((hour * (end - Date.now())) / HOUR)}.`);
  if (!run("gh", ["auth", "status"]).ok) missing("GitHub's program, signed in", "https://cli.github.com, then: gh auth login");
  // names only: GitHub shows nobody what is in a secret
  if (!run("gh", ["secret", "list", "--repo", REPO, "--json", "name", "--jq", ".[].name"]).out.split("\n").includes("PHALA_CLOUD_API_KEY"))
    missing("Phala's key at GitHub, so that GitHub can delete the machine", `Make a key for this at https://cloud.phala.com/dashboard (API Tokens), then run this and paste the key when it asks:\ngh secret set PHALA_CLOUD_API_KEY --repo ${REPO}`);
  await agree("Set it?");
  const set = run("gh", ["variable", "set", UNTIL, "--repo", REPO, "--body", new Date(end).toISOString()]);
  if (!set.ok) stop(`GitHub did not take it: ${set.err.trim()}`);
  ok(`the machine ends at ${utc(end / 1000)}`);
  if (now) return ok(`its looks: https://github.com/${REPO}/actions/workflows/${BRAKE}`);
  const page = await github(BRAKE, [], "main");
  ok(`GitHub has just asked Phala about the machine with that key: ${page}`);
  say("\nIt looks twice an hour. Next: scripts/phala.sh deploy");
}

/** At most so many hours, and only on the smallest machine: if the brake below fails, a day of it costs little more than a dollar. */
const SITTING = { hours: 4, type: "tdx.small" };
const SITTING_LOG = `${DIR}/sitting.log`;
const byHand = `From any computer: https://cloud.phala.com/dashboard\n  From this one:     scripts/phala.sh delete${NAME === "lathra-sequencer" ? "" : `     (with LATHRA_PHALA_NAME=${NAME})`}`;

/** The way without Phala's key at GitHub. It starts a new machine only, so nobody makes a sitting longer by starting it again. */
async function oneSitting() {
  const hours = Number(process.argv[3]);
  if (!(hours > 0 && hours <= SITTING.hours)) stop(`For how many hours? ${SITTING.hours} at most, like this: scripts/phala.sh one-sitting 3`);
  if (TYPE !== SITTING.type) stop(`One sitting is for a ${SITTING.type} only. For a ${TYPE}: scripts/phala.sh until <day>, then deploy.`);
  say(`ONE SITTING: ${hours} hour${hours === 1 ? "" : "s"} at most, for somebody who stays here.`);
  say("Nobody but this computer deletes the machine. GitHub doesn't. If this computer is asleep, off or without internet at that time, the");
  say(`machine goes on and costs money until somebody deletes it.\n  ${byHand}\n`);
  if (listed()) {
    const { sitting } = state;
    if (!sitting || timerRuns()) stop(`"${NAME}" exists already. Nothing was changed. One sitting starts with a new machine: scripts/phala.sh delete`);
    say(`"${NAME}" runs, and the program that deletes it is gone. It starts again, for the same end: ${utc(sitting.end / 1000)}.`);
    return startTimer(sitting.end, sitting.from);
  }
  try {
    await deploy(hours * HOUR);
  } catch (e) {
    if (state.sitting) stop(`${(e as Error).message}\n\nIf the machine was started, IT COSTS MONEY. Delete it now: scripts/phala.sh delete`);
    throw e;
  }
  say(`When you are done: scripts/phala.sh delete`);
}

/** Starts the program that deletes the machine, before there is one, and waits until it has reached Phala. */
async function startTimer(end: number, from?: number) {
  mkdirSync(DIR, { recursive: true });
  writeFileSync(SITTING_LOG, "");
  const log = openSync(SITTING_LOG, "a");
  const p = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), "end-sitting", String(end)], { cwd: ROOT, detached: true, stdio: ["ignore", log, log] });
  p.unref();
  if (!p.pid) stop("The program that deletes the machine did not start. Nothing was started at Phala.");
  const before = state.sitting;
  remember({ sitting: { from: from ?? Date.now(), end, pid: p.pid } });
  // a Mac that nobody touches would fall asleep
  if (process.platform === "darwin") spawn("caffeinate", ["-i", "-w", String(p.pid)], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
  for (let i = 0; i < 60 && timerRuns() && !readFileSync(SITTING_LOG, "utf8").includes("waiting"); i++) await sleep(500);
  if (!timerRuns() || !readFileSync(SITTING_LOG, "utf8").includes("waiting")) {
    remember({ sitting: from ? before : undefined });
    stop(`The program that deletes the machine could not reach Phala. ${from ? `NOBODY DELETES IT.\n  ${byHand}` : "Nothing was started there."}\n${readFileSync(SITTING_LOG, "utf8").trim().slice(-400)}`);
  }
  ok(`the program that does it waits: process ${p.pid}, and it writes to ${SITTING_LOG}`);
}
function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
const timerRuns = () => !!state.sitting && alive(state.sitting.pid);

/** The program that waits. It asks nobody, and goes on asking Phala until the machine is off its list. */
async function endSitting() {
  const end = Number(process.argv[3]);
  const log = (s: string) => say(`${new Date().toISOString().slice(0, 19)}Z  ${s}`);
  if (!(end > 0)) stop("This is the program that one-sitting starts. You don't need it.");
  listed();
  log(`Phala answers. Now waiting until ${utc(end / 1000)}`);
  /** Another program waits in this one's place, or somebody deleted the machine and Phala's list says so too. What can't be read is no reason to stop. */
  const over = () => {
    try {
      const { sitting, app } = written();
      return sitting ? sitting.pid !== process.pid && alive(sitting.pid) && "another program waits now" : !listed(app) && "the machine was deleted by hand";
    } catch {
      return false;
    }
  };
  await sleep(3000); // whoever started this writes it down first
  // in short steps, by the clock on the wall: a computer that slept looks at once
  for (let why; ; await sleep(Math.min(15_000, Math.max(0, end - Date.now())))) {
    if ((why = over())) return log(why);
    if (Date.now() >= end) break;
  }
  try {
    state.app = written().app;
  } catch {} // the name is enough
  await away(() => true, log);
  log(`deleted: Phala lists no "${NAME}" any more`);
  remember({ app: undefined, url: undefined, attested: undefined, sitting: undefined });
}

/** Starts a workflow and waits for its good end. Gives its page. */
async function github(workflow: string, fields: string[], ref: string): Promise<string> {
  const before = Date.now() - 5000;
  const start = run("gh", ["workflow", "run", workflow, "--repo", REPO, "--ref", ref, ...fields.flatMap((f) => ["-f", f])]);
  if (!start.ok) stop(`GitHub did not start ${workflow}: ${start.err.trim()}`);
  let id = "";
  for (let i = 0; !id && i < 20; i++) {
    await sleep(3000);
    const runs = JSON.parse(run("gh", ["run", "list", "--repo", REPO, "--workflow", workflow, "--event", "workflow_dispatch", "--limit", "5", "--json", "databaseId,createdAt"]).out || "[]") as { databaseId: number; createdAt: string }[];
    id = String(runs.filter((r) => Date.parse(r.createdAt) >= before).at(-1)?.databaseId ?? "");
  }
  if (!id) stop(`It was started but cannot be found. Look at https://github.com/${REPO}/actions/workflows/${workflow}`);
  const page = `https://github.com/${REPO}/actions/runs/${id}`;
  note(`GitHub works on it: ${page}`);
  if (!run("gh", ["run", "watch", id, "--repo", REPO, "--exit-status", "--interval", "20"]).ok) stop(`It failed. Its log: ${page}`);
  return page;
}

// ------------------------------------------------------------ the image

/** Names the source the image is built from: git's own hashes of the files the Dockerfile copies, and of the two that say how it is built. */
function sourceTag(): string {
  const files = ["crates/Cargo.toml", "crates/Cargo.lock", "crates/.cargo", "crates/app", "crates/auction-proof", "crates/sequencer", "crates/verifier", "fixtures/drand", "deploy/phala/Dockerfile", "deploy/phala/build.sh"];
  const r = run("git", ["rev-parse", ...files.map((f) => `HEAD:${f}`)]);
  if (!r.ok) stop(`git could not name the source: ${r.err.trim()}`);
  return `src-${sha256Hex(r.out).slice(0, 16)}`;
}

/** Can anyone pull this image without a password? Phala has to. */
async function anyoneCanPull(ref: string): Promise<"yes" | "private" | "absent"> {
  const [, host, name, digest] = /^([^/]+)\/(.+)@(sha256:[0-9a-f]{64})$/.exec(ref) ?? stop(`"${ref}" does not name one exact image`);
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  const base = `${local ? "http" : "https"}://${host}`;
  const down = (why: string) => stop(`The image registry ${host} is not answering (${why}).\n  Nothing was started and nothing was charged. Try again later.`);
  const headers: Record<string, string> = { accept: "application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" };
  const get = async (url: string) => {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) }).catch((e: Error & { cause?: { code?: string } }) => down(e.cause?.code ?? e.message));
    return res.status >= 500 ? down(`HTTP ${res.status}`) : res;
  };
  if (!local) {
    const t = await get(`${base}/token?service=${host}&scope=repository:${name}:pull`);
    if (!t.ok) return "private";
    headers.authorization = `Bearer ${((await t.json()) as { token: string }).token}`;
  }
  const m = await get(`${base}/v2/${name}/manifests/${digest}`);
  return m.ok ? "yes" : m.status === 404 ? "absent" : "private";
}

const publicHow = `Open https://github.com/users/${REPO.split("/")[0]}/packages/container/${IMAGE.split("/").at(-1)}/settings
and choose "Change visibility", "Public". It holds only the compiled program, no key.
Or keep it private and give Phala a read-only key: docs/PHALA.md, "If the image stays private".`;

/** A file with DSTACK_DOCKER_USERNAME, DSTACK_DOCKER_PASSWORD and DSTACK_DOCKER_REGISTRY. Its path goes to Phala's program; it is not opened here. */
const registryEnv = process.env.LATHRA_REGISTRY_ENV;

// ------------------------------------------------------------ the running sequencer

const sequencerUrl = (): string =>
  process.env.LATHRA_SEQUENCER_URL ?? rehearsal?.sequencer ?? state.url ?? missing("a running machine", "scripts/phala.sh deploy");
const client = () => new SequencerClient(sequencerUrl());

async function liveStatus(): Promise<SequencerStatus> {
  const s = await client().status().catch((e: Error) => stop(`${e.message}\n  Is the machine running? scripts/phala.sh status`));
  if (!s.ready) stop(`The sequencer is up but takes no rounds:\n  ${s.reason}`);
  if (s.hub !== net.sessionHub) stop(`The sequencer works for hub ${s.hub}, not ${net.sessionHub}.`);
  if (!rehearsal && s.venue !== "attested") stop(`The sequencer at ${sequencerUrl()} calls itself "${s.venue}". This step only takes an attested one.`);
  return s;
}
/** A throwaway account that brings itself more test XLM when a step costs more than it has. Testnet only: nobody gives any elsewhere. */
const signer = (kp: Keypair) => keypairSigner(kp, net.passphrase, rehearsal ? undefined : (now) => { if (now) note("this costs more than one test account holds: getting more test XLM"); });
const hubFor = (kp?: Keypair) => SessionHub.connect(net, kp && signer(kp));
/** The most test money one step can bring together: what Friendbot gives an account, and the SDK's four top-ups. */
const MOST = reach(100_000_000_000n, 0);
/** Stops when a step costs more than that. */
function affordable(step: string, cost: bigint, then: string) {
  if (cost > MOST) missing("a lower price for testnet storage", `The ${step} step costs about ${xlm(cost)} of test money now, and it can bring together ${xlm(MOST)} at most.\n${then} docs/PHALA.md, "When testnet is too dear".`);
}
/** Before there is a quote to register, from the price of the bytes it will store. */
const registerPrice = async () => BigInt(REGISTERING.times) * (await (await hubFor()).h.cost("allow_measurement", { measurement: Buffer.alloc(32, 1), label: REGISTERING.allowing }));
async function freshAccount() {
  const kp = Keypair.random();
  await friendbot(net, kp.publicKey());
  return kp;
}
const shown = (tx: string) => (rehearsal ? tx : txUrl(net, tx));

/**
 * Prepares a call only the hub's admin may make. The stellar program signs it, by the key's name; a throwaway
 * account pays, inside a fee bump, because testnet's storage price can outgrow what a plain transaction can offer.
 */
async function asAdmin(method: string, args: xdr.ScVal[]): Promise<{ price: bigint; send: () => Promise<string> }> {
  const key = run("stellar", ["keys", "address", ADMIN]);
  if (!key.found) missing("the stellar program", "https://developers.stellar.org/docs/tools/cli/install-cli");
  const admin = await (await hubFor()).h.read<string>("admin");
  if (key.out.trim() !== admin) missing(`the hub's admin key, called "${ADMIN}" in the stellar program`, "Only the computer that deployed the hub has it.");
  const server = new rpc.Server(net.rpcUrl);
  const build = async () => {
    const tx = new TransactionBuilder(await server.getAccount(admin), { fee: "100", networkPassphrase: net.passphrase })
      .addOperation(new Contract(net.sessionHub).call(method, ...args))
      .setTimeout(120)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) throw explain(sim.error, HUB_ERRORS);
    return { tx, sim, price: BigInt(sim.minResourceFee) };
  };
  const send = async () => {
    const { tx, sim, price } = await build(); // again: the price moves while somebody reads the question
    const offer = offerFor(price);
    const payer = await freshAccount();
    if (offer > (await spendable(server, payer.publicKey()))) stop(`Testnet's storage price is too high right now: this call costs ${xlm(price)}. Try again later.`);
    sim.transactionData.setResourceFee(0); // the inner transaction offers nothing; the payer's fee bump pays
    const env = rpc.assembleTransaction(tx, sim).build().toEnvelope();
    if (env.type !== "envelopeTypeTx" || env.value.tx.ext.type !== "sorobanData") throw new Error("not a contract call");
    const data = new xdr.SorobanTransactionData({ ...env.value.tx.ext.value, resourceFee: offer });
    const body = new xdr.Transaction({ ...env.value.tx, fee: 0, ext: xdr.TransactionExt.sorobanData(data) });
    const inner = xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx: body, signatures: [] })).toXDR("base64");
    const signed = run("stellar", ["tx", "sign", inner, "--sign-with-key", ADMIN, "--rpc-url", net.rpcUrl, "--network-passphrase", net.passphrase]);
    if (!signed.ok) stop(`The stellar program did not sign with "${ADMIN}": ${signed.err.trim().split("\n").at(-1)}`);
    const outer = TransactionBuilder.buildFeeBumpTransaction(payer, "100", new Transaction(signed.out.trim(), net.passphrase), net.passphrase);
    outer.sign(payer);
    const { hash, got } = await sendOnce(server, outer);
    if (got.status !== rpc.Api.GetTransactionStatus.SUCCESS) stop(`The hub refused: ${shown(hash)}`);
    return hash;
  };
  return { price: (await build()).price, send };
}

// ------------------------------------------------------------ steps

async function check() {
  say("Looks at what is there and what is missing. Costs nothing, changes nothing.\n");
  let gaps = 0;
  const gap = (what: string, how: string) => {
    gaps++;
    say(`  MISSING ${what}`);
    how.split("\n").forEach(note);
  };
  /** Runs a check that may stop, and lists the reason instead. */
  const attempt = async (f: () => Promise<void> | void) => {
    try {
      await f();
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      const [first, ...rest] = e.message.replace(/^Setup required: /, "").split("\n");
      gap(first, rest.map((l) => l.trim()).join("\n"));
    }
  };

  await attempt(async () => {
    const hub = await hubFor();
    const m = await hub.venue();
    if (m !== "attested") stop(`the hub ${net.sessionHub} says "${m}", not "attested"`);
    ok(`the hub on testnet answers and only takes attested keys (${short(net.sessionHub)})`);
    const admin = await hub.h.read<string>("admin");
    const mine = run("stellar", ["keys", "address", ADMIN]);
    if (!mine.found) missing("the stellar program", "https://developers.stellar.org/docs/tools/cli/install-cli");
    if (mine.out.trim() !== admin) missing(`the hub's admin key, called "${ADMIN}" in the stellar program`, "Only the computer that deployed the hub has it. Run the allow step there.");
    ok(`this computer has the hub's admin key ("${ADMIN}")`);
  });
  await attempt(() => {
    if (!run("gh", ["auth", "status"]).ok) missing("GitHub's program, signed in", "https://cli.github.com, then: gh auth login");
    if (!run("gh", ["workflow", "view", "phala.yml", "--repo", REPO]).ok) missing("the workflow phala.yml on the main branch", "Merge the branch that adds it.");
    ok("GitHub can build the image");
  });
  await attempt(() => {
    phala(["cvms", "list"]);
    ok("Phala's program is signed in");
  });
  await attempt(() => ok(`GitHub deletes the machine at ${utc((lastHour() ?? noEnd()) / 1000)}`));
  await attempt(async () => {
    const { type, hour, disk } = await price();
    ok(`${type.id} (${type.vcpu} vCPU, ${type.memory_mb / 1024} GB) with ${DISK_GB} GB of disk costs ${usd(hour)} an hour, ${usd(hour * 24)} a day; stopped, ${usd(disk * 24)} a day`);
  });
  await attempt(async () => {
    const cost = await registerPrice();
    affordable("register", cost, "Don't start a machine today.");
    ok(`testnet's storage price is within reach: allow costs about ${xlm(cost / BigInt(REGISTERING.times))} and register about ${xlm(cost)}, in free test money`);
  });
  await attempt(async () => {
    if (!state.image) missing("the image", "scripts/phala.sh image");
    if (state.image!.source !== sourceTag()) note("The program changed since the image was built. Run the image step again to ship the change.");
    const p = await anyoneCanPull(state.image!.ref);
    if (p !== "yes" && !registryEnv) missing("a way for Phala to fetch the image: it is private", publicHow);
    ok(`the image is ready: ${state.image!.ref}`);
  });
  say();
  if (gaps) stop(`${gaps} thing${gaps > 1 ? "s" : ""} missing. Fix the first one and run this again.`);
  say("Everything is there. Next: scripts/phala.sh deploy");
}

async function image() {
  const source = sourceTag();
  say(`Builds the program in GitHub Actions, on two machines, and stores it at ${IMAGE}.\nTakes about 10 minutes. Free for a public repository.\n`);
  if (state.image?.source === source) {
    ok(`already built from this source: ${state.image.ref}`);
    return imageNext(state.image.ref);
  }
  if (!run("gh", ["auth", "status"]).ok) missing("GitHub's program, signed in", "https://cli.github.com, then: gh auth login");
  const head = run("git", ["rev-parse", "HEAD"]).out.trim();
  const ref = run("git", ["branch", "--show-current"]).out.trim() || "main";
  if (run("gh", ["api", `repos/${REPO}/commits/${ref}`, "--jq", ".sha"]).out.trim() !== head) stop(`GitHub's ${ref} is not the commit you have here. Push or pull first, so the image is built from what you see.`);
  await agree("Start the build?");
  const id = (await github("phala.yml", ["job=image"], ref)).split("/").at(-1)!;
  mkdirSync(DIR, { recursive: true });
  const got = run("gh", ["run", "download", id, "--repo", REPO, "--name", "image", "--dir", `${DIR}/image-${id}`]);
  if (!got.ok) stop(`The image was built, but its name could not be downloaded: ${got.err.trim()}`);
  const built = JSON.parse(readFileSync(`${DIR}/image-${id}/image.json`, "utf8")) as { ref: string; source: string; sameTwice: boolean };
  if (built.source !== source) stop(`GitHub built source ${built.source}, not ${source}.`);
  remember({ image: { ref: built.ref, source: built.source } });
  ok(built.ref);
  if (built.sameTwice) ok("two of GitHub's machines built it, each on its own, and got this same digest");
  else note("GitHub's two machines got different digests from the same source, so nobody can check the image by building it again");
  await imageNext(built.ref);
}
async function imageNext(ref: string) {
  if ((await anyoneCanPull(ref)) !== "yes" && !registryEnv) {
    say("\nOne thing to do by hand: the image is private, so Phala cannot fetch it yet.");
    say(publicHow.replace(/^/gm, "  "));
  } else say("\nNext: scripts/phala.sh deploy");
}

async function waitForSequencer(url: string) {
  say(`  waiting for ${url} (the machine starts, then the program makes its keys)`);
  const c = new SequencerClient(url);
  let last = "";
  for (let i = 0; i < 60; i++) {
    const s = await c.status().catch((e: Error) => void (last = e.message));
    if (s?.ready) return ok(`the sequencer is up, with keys made inside: ${short(s.enclaveKey!)}`);
    if (s) stop(`The machine runs, but the sequencer takes no rounds:\n  ${s.reason}`);
    await sleep(10_000);
  }
  stop(`No answer from the sequencer in 10 minutes (${last}).\n  The machine is still running and still costs money.\n  See what it says:  phala logs --serial --cvm-id ${state.app ?? NAME}\n  Stop paying:       scripts/phala.sh delete`);
}

/** `sitting`: for so many ms, and this computer deletes it, not GitHub. */
async function deploy(sitting?: number) {
  const { type, hour, disk } = await price();
  say(`Starts one secure machine at Phala (${type.id}, ${type.vcpu} vCPU, ${type.memory_mb / 1024} GB, ${DISK_GB} GB disk, ${OS_IMAGE}) with our image.`);
  say(`Costs ${usd(hour)} an hour from now until you stop it: ${usd(hour * 24)} a day. Stopped but kept: ${usd(disk * 24)} a day. Deleted: nothing.\n`);
  const img = state.image ?? missing("the image", "scripts/phala.sh image");
  const pull = await anyoneCanPull(img.ref);
  if (pull === "absent") stop(`The registry does not have ${img.ref}.\n  Nothing was started. Build it again: scripts/phala.sh image`);
  if (pull === "private" && !registryEnv) missing("a way for Phala to fetch the image: it is private", publicHow);
  ok(pull === "yes" ? "the registry serves the image" : "the image is private; Phala gets the registry key from your file");

  const compose = renderCompose(readFileSync(TEMPLATE, "utf8"), img.ref);
  const file = `${DIR}/phala-compose.yml`;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(file, compose);

  const now = machine(true);
  const size = now?.resource.instance_type;
  if (size && size !== TYPE) stop(`"${NAME}" is a ${size}, and this step is set to ${TYPE}. Nothing was changed.\n  To keep it:   LATHRA_PHALA_TYPE=${size} scripts/phala.sh deploy\n  To change it: scripts/phala.sh delete, then deploy again`);
  const same = now && composeOf(now).trim() === compose.trim();
  const end = sitting ? Date.now() + sitting : (lastHour() ?? noEnd());
  ok(`${sitting ? "this computer" : "GitHub"} deletes it at ${utc(end / 1000)}: ${usd((hour * (end - Date.now())) / HOUR)} until then`);
  if (now?.status !== "running") affordable("register", await registerPrice(), "Nothing was started. A machine would only cost money while you wait.");
  if (now && same && now.status === "running") ok(`"${NAME}" already runs this image; nothing to start`);
  else if (now && same) {
    await agree(`"${NAME}" exists and is ${now.status}. Start it again?`);
    phala(["cvms", "start", now.app_id, "--wait"]);
    ok("started");
  } else {
    await agree(now ? `"${NAME}" exists with another image. Replace what it runs? Its measurement changes, so attest and allow come again.` : "Start the machine and start paying?");
    if (sitting) await startTimer(end);
    phala([
      "deploy", ...(now ? ["--cvm-id", now.app_id, "--wait"] : ["--name", NAME, "--instance-type", TYPE, "--disk-size", `${DISK_GB}G`, "--image", OS_IMAGE, "--no-dev-os"]),
      "--compose", file, "--no-public-logs", "--no-public-sysinfo", "--public-tcbinfo",
      // Phala's own start script logs in to a private registry; without one, nothing but the compose file runs
      ...(registryEnv ? ["--env", registryEnv] : ["--no-pre-launch-script"]),
    ]);
    // a machine that was stopped takes the new image and stays stopped
    if (now && now.status !== "running") phala(["cvms", "start", now.app_id, "--wait"]);
    // written down before anything else can go wrong
    const { appId } = await seen("its new machine", 2, () => listed());
    remember({ app: appId });
    ok(`Phala has it as ${appId}`);
    await seen("that it runs", 10, () => machine()?.status === "running");
    ok("the machine runs");
  }
  const m = machine() ?? stop(`Phala lists no "${NAME}" any more. Look at https://cloud.phala.com/dashboard`);
  const url = addressOf(m);
  if (!url) return stop(`The machine runs, but Phala's answer has no web address.\n  Copy the address of port 8790 from https://cloud.phala.com/dashboard and set it: export LATHRA_SEQUENCER_URL=https://…`);
  remember({ app: m.app_id, url, attested: undefined });
  await waitForSequencer(state.url!);
  say(`\nAddress: ${state.url}\nNext: scripts/phala.sh attest`);
}

/** dstack's own verifier recomputes the operating system's measurements. It runs in GitHub Actions: it needs Linux and downloads the system image. */
async function osCheck(url: string, reportData: string) {
  note("dstack's verifier runs in GitHub Actions: 2 minutes, or up to 30 if it has to be compiled first");
  const page = await github("phala.yml", ["job=os-check", `url=${url}`, `report-data=${reportData}`], "main");
  ok(`dstack's own verifier recomputed the operating system's measurements and they match (${page})`);
}

async function attest() {
  say(rehearsal ? "Asks the simulated machine for its proof and checks it. NOT ATTESTED: there is no secure machine here.\n" : "Asks the machine for its proof and checks it: the hub, Intel's lists, dstack's verifier, and our own files.\nCosts nothing; uses about 2 GitHub minutes.\n");
  await liveStatus();
  const att = await client().attestation();
  const quote = hexToBytes(att.quote);
  const q = parseTdxQuote(quote);

  // 1. the hub's own code, by simulation: Intel signed it
  const hub = await hubFor();
  // pricing the call runs it: the hub's refusal comes back as an error, and a price of any size can be read
  await hub.h.cost("verify_quote", { quote: Buffer.from(quote) }).catch((e: Error) => stop(`The hub refuses the quote: ${e.message}`));
  if (q.debug) stop("The machine runs in debug mode: whoever runs it can look inside.");
  ok(rehearsal ? "the rehearsal hub accepts the quote (signed by a test key, not by Intel)" : "the hub accepts the quote: Intel signed it, and the machine is not in debug mode");

  // 2. the keys that sign results and open orders are the ones in the quote
  const keys = checkAttestationKeys(att);
  if (!keys.enclaveBound || !keys.orderKeyBound) stop("The quote does not cover the keys the sequencer shows.");
  ok("the quote covers all three keys: both signing keys and the one orders are locked to");

  // 3. Intel's current lists: is the machine's hardware patched, are its certificates still good?
  const file = `${DIR}/attestation.json`;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(file, JSON.stringify(att));
  const events = bootEvents(att.eventLog, q.rtmr3);
  ok(`the boot record adds up to the quote's RTMR3 (${events.size} events)`);
  if (rehearsal) note("not checked here: Intel's lists, the operating system and the compose file. A simulator has none of them to show.");
  else {
    intelLists(file, att);
    const m = phala<{ tcb_info?: { app_compose?: string } | null }>(["cvms", "attestation", (listed() ?? stop(`Phala lists no "${NAME}".`)).appId]);
    const text = m.tcb_info?.app_compose ?? stop("Phala shows no app settings for this machine. It has to be deployed with public tcbinfo, which the deploy step does.");
    const app = measuredApp(text, events);
    const img = state.image ?? missing("the image this computer built", "scripts/phala.sh image");
    if (app.compose.trim() !== renderCompose(readFileSync(TEMPLATE, "utf8"), img.ref).trim()) stop(`The machine runs another compose file than ours:\n${app.compose}`);
    ok(`the machine measured our compose file, which names exactly our image (${short(img.ref.split("sha256:")[1])})`);
    for (const does of app.known) ok(`the machine also ${does}`);
    const extras = Object.entries(app.extras);
    if (extras.length) {
      say("\n  Besides our compose file, the machine was also given this:");
      for (const [k, v] of extras) {
        for (const one of k.includes("script") && Array.isArray(v) ? v : [v]) {
          const text = typeof one === "string" ? one : JSON.stringify(one);
          note(`${k}, SHA-256 ${sha256Hex(text)}:\n            ${text.trim().replace(/\n/g, "\n            ")}`);
        }
      }
      stop("Nobody has read this yet, so the machine is not allowed. docs/PHALA.md, \"When a step fails\", says what to look for.");
    }
    ok(app.known.length ? "nothing else was given to the machine to run" : "nothing but our compose file was given to the machine to run");
    await osCheck(sequencerUrl(), q.reportData);
  }
  remember({ attested: { measurement: q.measurement, sessionKey: att.sessionKey, at: new Date().toISOString() } });
  say(`\nMeasurement: ${q.measurement}\nNext: scripts/phala.sh allow`);
}

/** lathra-verifier (crates/verifier): TCB level, revocation lists, key binding. */
function intelLists(file: string, att: SequencerAttestation) {
  const bin = process.env.LATHRA_VERIFIER;
  const args = [att.quote, "--attestation", file];
  if (!bin) note("compiling lathra-verifier (first time only, about 3 minutes)");
  const r = bin ? run(bin, args) : run("cargo", ["run", "--quiet", "--release", "--locked", "--manifest-path", `${ROOT}crates/Cargo.toml`, "-p", "lathra-verifier", "--", ...args]);
  if (!r.found) missing("the Rust compiler", "https://rustup.rs");
  if (!r.ok) stop(`Intel's lists do not clear this machine:\n  ${r.err.trim().slice(-600)}`);
  const report = JSON.parse(r.out) as { tcb_status: string; advisory_ids: string[] };
  if (report.tcb_status === "UpToDate") ok("Intel's lists say the machine's hardware is up to date and none of its certificates is revoked");
  else say(`  NOTE    Intel says this machine's hardware is "${report.tcb_status}" (${report.advisory_ids.join(", ") || "no advisory named"}). The hub does not refuse it. docs/PHALA.md says what that means.`);
}

async function allow() {
  const a = state.attested ?? missing("a checked machine", "scripts/phala.sh attest");
  say("Tells the hub to accept this exact machine and program. Only the hub's admin can.");
  const hub = await hubFor();
  const label = `${rehearsal ? "REHEARSAL " : "Phala "}${NAME} ${(state.image?.source ?? "").slice(0, 12)}`.trim();
  if ((await hub.isMeasurementAllowed(a.measurement)).allowed) return ok(`the hub already allows ${a.measurement}`);
  const call = await asAdmin("allow_measurement", [nativeToScVal(Buffer.from(hexToBytes(a.measurement)), { type: "bytes" }), nativeToScVal(label, { type: "string" })]);
  say(`Costs about ${xlm(call.price)} of ${rehearsal ? "play" : "testnet"} money, paid by a throwaway account. "${ADMIN}" only signs.\n`);
  await agree(`Allow measurement ${short(a.measurement)}, checked ${a.at}?`);
  const tx = await call.send();
  if (!(await hub.isMeasurementAllowed(a.measurement)).allowed) stop("The transaction went through, but the hub does not list the measurement.");
  ok(`allowed as "${label}": ${shown(tx)}`);
  say("\nNext: scripts/phala.sh register");
}

async function register() {
  say("Sends the machine's quote to the hub in a real transaction, so the hub accepts results signed by its keys.");
  const s = await liveStatus();
  const hub = await hubFor();
  const e = await hub.getEnclave(s.enclaveKey!);
  if (e && !e.revoked && e.expiresAt > Date.now() / 1000) return ok(`already registered, until ${utc(e.expiresAt)}`);
  if (e?.revoked) stop("The admin revoked this key. Restart the machine to make new ones.");
  if (e) stop("This key's 7 days are over, and a quote works only once. Restart the machine to make new keys, then attest and register again.");
  const att = await client().attestation();
  const quote = hexToBytes(att.quote);
  if (!(await hub.isMeasurementAllowed(parseTdxQuote(quote).measurement)).allowed) missing("the hub's permission for this machine", "scripts/phala.sh attest\nscripts/phala.sh allow");
  const cost = await hub.h.cost("register_enclave", { quote: Buffer.from(quote), session_key: Buffer.from(hexToBytes(att.sessionKey)), pq_key: Buffer.from(hexToBytes(att.pqKey)) });
  say(`Costs about ${xlm(cost)} of ${rehearsal ? "play" : "testnet"} money, paid by a throwaway account made for this.\n`);
  affordable("register", cost, "Nothing was sent. The machine still costs money while you wait.");
  const kp = await freshAccount();
  const r = await (await hubFor(kp)).registerEnclave(quote, att.sessionKey, att.pqKey);
  ok(`registered until ${utc(r.result.expiresAt)}: ${shown(r.txHash)}`);
  say(`\nNext: scripts/phala.sh round${rehearsal ? "" : `\nThen the public server, which sends players there and registers the keys of every later start by itself (deploy/practice/README.md):\n  LATHRA_MACHINE=${sequencerUrl()} deploy/practice/deploy.sh …`}`);
}

/** Collects a trader's messages and waits for the one that fits. */
function inbox() {
  const all: ServerMsg[] = [];
  /** seconds each match took: from the drand round it read first (3 to 6 s old by then) until its result was here */
  const matches: { cleared: boolean; seconds: number }[] = [];
  return {
    matches,
    push(m: ServerMsg) {
      all.push(m);
      if (m.type === "batch") matches.push({ cleared: m.batch.cleared, seconds: Math.max(0, Math.round(Date.now() / 1000 - roundTime(m.batch.drand_round) - 4.5)) });
    },
    async until<T>(what: string, pick: (m: ServerMsg) => T | false | null | undefined, seconds: number): Promise<T> {
      for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
        for (const m of all) {
          const r = pick(m);
          if (r) return r;
        }
      }
      return stop(`No ${what} after ${seconds} s. The last message was: ${JSON.stringify(all.at(-1)).slice(0, 300)}\n  The deposits are safe: after the round's time anyone can return them (scripts/phala.sh refund <round number>).`);
    },
  };
}

/** A throwaway trader with something to deposit: testnet USDC bought on the testnet exchange, or the rehearsal network's own coin. */
async function trader() {
  const kp = await freshAccount();
  if (rehearsal) return kp;
  for (let have = 0, tries = 0; have * 1e7 < Number(STAKE); tries++) {
    if (tries === 3) stop("The testnet exchange gave less than 100 USDC for 1,500 XLM. Try again later.");
    have += Number((await buyTestUsdc(net, kp, "500")).received);
  }
  return kp;
}

/** One session of each app, by seat: what everybody says, and what the payout has to be. Stakes are in XLM. */
const TABLES: Record<string, { stake: number; params?: Record<string, unknown>; says: (object | null)[]; pays: string[] }> = {
  // seat 0 sells; the highest bid wins and pays the second highest
  auction: { stake: 20, params: { item: "The Lathra lantern" }, says: [null, { bid: "12" }, { bid: "9" }], pays: ["29", "11", "20"] },
  rps: { stake: 10, says: [{ hand: "rock" }, { hand: "scissors" }], pays: ["20", "0"] },
  // docs/BUILD.md's app, handed in as anybody can
  hands: { stake: 10, says: [{ hand: "paper" }, { hand: "rock" }], pays: ["20", "0"] },
};

async function round() {
  say("Plays every app once between throwaway accounts, and one that it hands in: open, pay in, sealed messages, one payout. Costs only test money. Takes 7 to 15 minutes, nearly all of it the round of perps on encrypted accounts.\n");
  const s = await liveStatus();
  const on = await checkMachine(await hubFor(), s, await client().attestation()).catch((e: Error) => missing("the machine's keys at the hub", `scripts/phala.sh register\n(${e.message})`));
  ok(`${rehearsal ? "the rehearsal's machine" : "a secure machine"}, checked the way a player's page does it: its keys are in the quote ${short(on.quoteHash)} that the hub registered`);
  const { apps } = await connect(Keypair.random(), { server: sequencerUrl(), net });
  apps.push(await handIn(new Uint8Array(readFileSync(`${ROOT}apps/web/public/hands.wasm`)), { name: "hands", server: sequencerUrl() }));
  for (const app of apps) {
    const rules = TABLES[app.split("@")[0]];
    if (app === "perps") await perps(s);
    else if (rules) await table(app, rules);
    else note(`${app}: not played, this step has no line for it`);
  }
  say(rehearsal ? "\nThis was a rehearsal on a private network. Nothing about it is attested." : "\nThose were real private sessions. The app shows them at /explorer.");
}

async function table(app: string, { stake, params, says, pays }: (typeof TABLES)[string]) {
  const people = await Promise.all(says.map(() => connect(Keypair.random(), { server: sequencerUrl(), net })));
  const first = await people[0].open(app, { players: [people[0].address, ...says.slice(1).map(() => "free")], stake, params });
  const seats = [first];
  for (const l of people.slice(1)) seats.push(await l.open(first.id));
  // an auction whose end is proven takes each bid together with its stake; elsewhere a bid is a message like any other
  const proven = !!first.state.proven;
  const [opener] = await Promise.all(seats.map((x, i) => x.deposit(proven ? { bid: (says[i] as { bid?: string } | null)?.bid } : {})));
  ok(`${app}: open on Stellar with ${says.length} stakes of ${stake} XLM: ${shown(opener.txHash)}`);
  if (!proven) await Promise.all(says.map((m, i) => m && seats[i].send(m)));
  const [end] = await Promise.all(seats.map((x) => x.settle()));
  seats.forEach((x) => x.close());
  if (end.refunded || end.payouts.join() !== pays.join()) stop(`${app}: ${end.refunded ? "it failed, and the stakes went back" : `it paid ${end.payouts.join(", ")} and not ${pays.join(", ")}`}: ${shown(end.txHash)}`);
  if (proven && !end.proven) stop(`${app}: it paid, but not on a proof: ${shown(end.txHash)}`);
  const how = proven ? `sealed bids, a proof${end.proven!.ms ? ` made in ${(end.proven!.ms / 1000).toFixed(1)} s` : ""} that the contract checked` : "sealed messages";
  ok(`${app}: ${says.filter(Boolean).length} ${how}, one payout of ${pays.join(", ")} XLM: ${shown(end.txHash)}`);
}

async function perps(s: SequencerStatus) {
  const [a, b] = await Promise.all([trader(), trader()]);
  const who = [a.publicKey(), b.publicKey()];
  const seq = client();
  const m = await seq.createMarket(who, STAKE);
  const [ha, hb] = await Promise.all([hubFor(a), hubFor(b)]);
  const terms = {
    enclave: m.enclaveKey, token: m.token, players: m.traders, stake: STAKE, beaconRound: BigInt(m.beaconRound),
    seedCommitment: m.seedCommitment, timeoutSecs: m.timeoutSecs, oracle: m.oracle,
  };
  const coin = rehearsal ? "XLM" : "USDC";
  const open = await ha.openSession(who[0], terms);
  const id = open.result;
  ok(`perps: round ${id} is open: ${shown(open.txHash)}`);
  await seq.bindSession(m.marketId, id);
  const dep = [await ha.deposit(id, who[0]), await hb.deposit(id, who[1])];
  ok(`both deposited 100 ${coin}: ${dep.map((d) => shown(d.txHash)).join(" ")}`);

  const boxes = [inbox(), inbox()];
  const tables = [a, b].map((kp, i) => seq.connect(m.marketId, who[i], m.orderKey, (msg) => Buffer.from(kp.sign(Buffer.from(msg))).toString("hex"), boxes[i].push));
  const inState = (f: (x: MarketState) => boolean) => (x: ServerMsg) => "state" in x && f(x.state) && x.state;
  await boxes[0].until("start of trading", inState((x) => x.phase === "trading"), 420);
  const posted = await (await BeaconContract.connect(net, signer(a))).submit(m.beaconRound);
  ok(`trading is open; the round's random number is on chain: ${shown(posted.txHash)}`);

  // the buyer pays 1% over the feed's price, so the result is not a plain draw
  const feed = await PriceFeed.connect(net, m.oracle.contract, m.oracle.asset);
  const mark = await feed.last();
  const limit = Math.round(priceToMicro(mark!.price, await feed.decimals()) * 1.01);
  const sent = [tables[0].order({ side: "long", kind: "limit", size: SIZE, limit, leverage: 5 }), tables[1].order({ side: "short", kind: "limit", size: SIZE, limit, leverage: 5 })];
  if (sent.some((o) => /long|short/.test(JSON.stringify(o)))) stop("An order left this computer readable.");
  ok("two orders sent, locked to the machine's key");
  const holds = (p: number) => (x: ServerMsg): AccountMsg | false => x.type === "account" && x.position === p && x;
  await Promise.all([boxes[0].until("fill for the buyer", holds(SIZE), 1500), boxes[1].until("fill for the seller", holds(-SIZE), 1500)]);
  ok(`matched: ${SIZE} XLM at $${(limit / 1e6).toFixed(5)}; each trader sees only their own side`);
  ok(`the machine matches every ${s.market.batchSecs} s and needed about ${boxes[0].matches.find((x) => x.cleared)?.seconds} s for that match`);

  tables.forEach((t) => t.settle());
  const done = await boxes[0].until("signed result", inState((x) => x.settlement !== null), 600);
  tables.forEach((t) => t.close());
  const r = done.settlement!;
  const payouts = r.payouts.map(BigInt);
  const settled = await ha.settle({
    id, payouts, stateRoot: r.stateRoot, nonce: BigInt(r.nonce), deadline: BigInt(r.deadline),
    mark: { price: BigInt(r.mark.price), timestamp: BigInt(r.mark.timestamp) }, signature: r.signature, pqSignature: r.pqSignature,
  });
  if ((await ha.getSession(id)).status !== "settled") stop("The transaction went through, but the hub does not call the round settled.");
  ok(`settled: ${payouts.map((p) => (Number(p) / 1e7).toFixed(2)).join(" and ")} ${coin} paid out: ${shown(settled.txHash)}`);
}

/** Open rounds with money in them: those the machine can still settle, and those whose keys are gone. */
async function openRounds(key: string | undefined) {
  const hub = await hubFor();
  // every start of the machine had keys of its own, and the public server registered most of them
  const ours = new Set([key, ...(await hub.listEnclaves()).filter((e) => e.measurement === state.attested?.measurement).map((e) => e.sessionKey)]);
  const open = (await hub.listSessions(48)).filter((r) => r.status === "open" && ours.has(r.enclave) && r.deposited.some(Boolean));
  return { live: open.filter((r) => r.enclave === key), lost: open.filter((r) => r.enclave !== key) };
}
const utc = (seconds: number) => `${new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const refundHint = (r: { id: bigint; timeoutAt: number }) => note(`scripts/phala.sh refund ${r.id}, from ${utc(r.timeoutAt)}`);

async function status() {
  say("What is running, what it costs, and what the hub knows. Costs nothing.\n");
  if (!rehearsal) {
    const { type, hour, disk } = await price();
    const m = machine();
    if (!m) say(`  Phala   no machine called "${NAME}": nothing is being charged for one`);
    else {
      const kind = m.resource.instance_type ?? type.id;
      say(`  Phala   "${NAME}" is ${m.status} (${kind})`);
      if (kind === type.id) note(m.status === "stopped" ? `the kept disk costs ${usd(disk * 24)} a day` : `${usd(hour)} an hour, ${usd(hour * 24)} a day`);
    }
    if (!m) return;
    const end = lastHour();
    if (state.sitting && timerRuns()) note(`this computer deletes it at ${utc(state.sitting.end / 1000)}. GitHub doesn't`);
    else if (state.sitting) say(`  NOTE    NOBODY DELETES IT: this computer should at ${utc(state.sitting.end / 1000)}, but its program is gone.\n  ${byHand}`);
    else if (end) note(`GitHub deletes it at ${utc(end / 1000)}`);
    else say("  NOTE    it has no last day: scripts/phala.sh until 2026-12-30");
    remember({ app: m.app_id, url: (state.app === m.app_id && state.url) || addressOf(m) });
  }
  const url = sequencerUrl();
  const s = await client().status().catch((e: Error) => void say(`  program ${e.message}`));
  if (s && !s.ready) say(`  program the sequencer at ${url} takes no rounds:\n          ${s.reason}`);
  if (s?.ready) say(`  program the sequencer at ${url} takes rounds${rehearsal ? " (REHEARSAL, NOT ATTESTED)" : ""}`);
  const { live, lost } = await openRounds(s?.enclaveKey);
  if (lost.length) {
    say(`  rounds  ${lost.length} can't be settled any more, because the machine that made the keys restarted. The deposits go back:`);
    lost.forEach(refundHint);
  }
  if (!s?.ready) return;
  const hub = await hubFor();
  const e = await hub.getEnclave(s.enclaveKey!);
  const left = e ? (e.expiresAt * 1000 - Date.now()) / 86_400_000 : 0;
  say(`  hub     ${e ? (left > 0 ? `knows its keys for another ${left.toFixed(1)} days` : "its keys' 7 days are over: restart the machine, then attest and register") : "does not know its keys yet: attest, allow, register"}`);
  say(`  rounds  ${live.length} open${live.length ? `: ${live.map((r) => r.id).join(", ")}` : ""}`);
}

async function refund() {
  const id = process.argv.slice(3).find((a) => /^\d+$/.test(a)) ?? stop("Which round? scripts/phala.sh refund <round number>");
  say(`Returns the deposits of round ${id} to the people who made them. Anyone can do this once the round's time is over.`);
  const r = await (await hubFor()).getSession(BigInt(id));
  if (r.status !== "open") return ok(`nothing to return: the round is ${r.status}`);
  if (r.timeoutAt > Date.now() / 1000) stop(`Not yet: the round's time ends ${utc(r.timeoutAt)}.`);
  const done = await (await hubFor(await freshAccount())).refund(BigInt(id));
  ok(`returned ${(Number(done.result) / 1e7).toFixed(2)}: ${shown(done.txHash)}`);
}

/** Shared by stop and delete: names what is lost. */
async function beforeEnding() {
  const s = await Promise.resolve().then(() => ((state.url ??= addressOf(machine()!)), client().status())).catch(() => null);
  // whatever Stellar says or doesn't, a machine that has to go goes
  const { live } = await openRounds(s?.enclaveKey).catch(() => (note("Stellar does not answer, so open rounds are not named here. Their stakes come back all the same."), { live: [] }));
  if (!live.length) return;
  say(`  NOTE    ${live.length} round${live.length > 1 ? "s are" : " is"} still open, and the keys that could settle ${live.length > 1 ? "them" : "it"} end with the machine. The deposits are safe:`);
  live.forEach(refundHint);
}

async function stopMachine() {
  const { disk } = await price();
  say(`Stops the machine and keeps its disk. From then on it costs ${usd(disk * 24)} a day. To pay nothing, use delete.\n`);
  const m = machine();
  if (!m) return ok(`there is no machine called "${NAME}"`);
  if (m.status === "stopped") return ok("already stopped");
  await beforeEnding();
  await agree("Stop it?");
  phala(["cvms", "stop", m.app_id, "--wait"]);
  ok("stopped");
}

async function deleteMachine() {
  say("Deletes the machine and its disk. From then on it costs nothing. This cannot be undone, but nothing on it is needed again: a new one makes new keys.\n");
  if (!listed()) return ok(`there is no machine called "${NAME}"`);
  await beforeEnding();
  await agree("Delete it for good?");
  // Phala lists a machine as "deleting" for half a minute
  const end = Date.now() + 300_000;
  if (!(await away(() => Date.now() < end, note))) stop(`Phala still lists "${NAME}", or doesn't answer. IT MAY GO ON COSTING MONEY. Look at https://cloud.phala.com/dashboard`);
  if (state.sitting) {
    const hours = (Date.now() - state.sitting.from) / HOUR;
    note(`it ran for ${hours.toFixed(2)} hours, about ${usd(hours * (await price()).hour)}`);
  }
  remember({ app: undefined, url: undefined, attested: undefined, sitting: undefined }); // the program that waits looks here, and ends
  run("gh", ["variable", "delete", UNTIL, "--repo", REPO]); // GitHub's own runs may not, and then it goes on finding no machine
  ok("deleted");
}

const STEPS: Record<string, [run: () => Promise<unknown>, what: string]> = {
  check: [check, "what is ready and what is missing"],
  image: [image, "build the program and store it where Phala can fetch it"],
  until: [until, "set the day on which GitHub deletes the machine"],
  deploy: [() => deploy(), "start the secure machine (starts costing money)"],
  "one-sitting": [oneSitting, "the same without GitHub: for 4 hours at most, and this computer deletes it"],
  attest: [attest, "get its proof and check it"],
  allow: [allow, "tell the hub to accept this machine (needs the hub's admin key)"],
  register: [register, "give the hub the machine's keys"],
  round: [round, "play every app once"],
  status: [status, "what runs and what it costs"],
  refund: [refund, "return the deposits of a round that never settled"],
  stop: [stopMachine, "stop the machine, keep its disk (still costs a little)"],
  delete: [deleteMachine, "delete the machine (costs nothing any more)"],
};

const name = process.argv[2] ?? "";
if (name === "source-tag") console.log(sourceTag()); // used by .github/workflows/phala.yml
else if (name === "end-sitting") await endSitting().catch((e: Error) => { console.error(e.message); process.exitCode = 1; }); // started by one-sitting
else if (!Object.hasOwn(STEPS, name)) {
  say(`scripts/phala.sh <step> [--yes]\n\n${Object.entries(STEPS).map(([k, [, what]]) => `  ${k.padEnd(11)} ${what}`).join("\n")}\n\nWhat they are for: docs/PHALA.md`);
  process.exitCode = name === "" || name === "help" ? 0 : 2;
} else {
  if (rehearsal) say("REHEARSAL, NOT ATTESTED: a private network, a simulator, and a test key in Intel's place.");
  await STEPS[name][0]().catch((e: Error) => {
    console.error(`\n${e instanceof Stop ? e.message : `Failed: ${e.message}`}`);
    process.exitCode = 1;
  });
}
process.exit();
