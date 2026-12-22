/**
 * The whole secure-machine path without a secure machine: the image that ships,
 * dstack's own simulator, and a private Stellar network. Run by
 * .github/workflows/phala.yml on Linux; needs Docker, the stellar program, the
 * two images, and what deploy/phala/dstack.sh builds (in ci/dstack).
 *
 * Part 1 shows that the shipped build and the deployed hub refuse everything a
 * simulator can offer. Part 2 walks register, open, trade, settle and refund on
 * a private network with a hub that trusts a test key made for this run.
 * Nothing here is attested, and nothing is sent to a public network.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { fileURLToPath } from "node:url";
import { Account, Config, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import {
  HUB_ERRORS,
  PriceFeed,
  SequencerClient,
  SessionHub,
  TESTNET,
  checkAttestationKeys,
  friendbot,
  keypairSigner,
  parseTdxQuote,
  type LathraNetwork,
  type SequencerStatus,
} from "../../../packages/sdk/src/index.js";
import { REGISTERING } from "../checks.js";
import { signerOf } from "./hub.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const CI = `${ROOT}ci`;
const TOOLS = `${CI}/dstack`;
const OLD = `${CI}/dstack-0.5.3`;
const WORK = `${CI}/rehearsal`;
const SHIPPED = "lathra-sequencer";
const REHEARSAL = "lathra-rehearsal";
const QUICKSTART = "stellar/quickstart@sha256:5c69f3a4d6abb224472606afe5e246c0fbd8685d9724f8b08452c8a2b8123690";
const REGISTRY = "registry@sha256:46faa9a1ae6813194b53921a370f2f4f8c5e1aae228a89bceafef5847a6a3278";
const RPC = "http://localhost:8000/rpc";
const PASSPHRASE = "Standalone Network ; February 2017";
const ADMIN = "rehearsal-admin";
Config.setAllowHttp(true);

// ------------------------------------------------------------ results

const started = Date.now();
const rows: string[] = [];
const clock = () => `${((Date.now() - started) / 1000).toFixed(0).padStart(5)} s`;
const part = (title: string) => {
  console.log(`\n${title}`);
  rows.push("", `### ${title}`, "", "| Checked | What came back |", "|---|---|");
};
function proven(what: string, evidence: unknown = "") {
  const e = String(evidence);
  console.log(`${clock()}  ok  ${what}${e ? `\n             ${e.replace(/\n/g, "\n             ")}` : ""}`);
  rows.push(`| ${what} | ${e ? `\`${e.replace(/\s+/g, " ").replace(/[|`]/g, "'")}\`` : ""} |`);
}
function must(ok: unknown, what: string, evidence: unknown = "") {
  if (!ok) throw new Error(`NOT SO: ${what}\n${evidence}`);
  proven(what, evidence);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, f: () => Promise<T | null | undefined | false> | T | null | undefined | false, seconds: number, every = 1000): Promise<T> {
  let last = "";
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(every)) {
    try {
      const v = await f();
      if (v) return v;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  throw new Error(`no ${what} after ${seconds} s. ${last}`);
}

// ------------------------------------------------------------ programs and containers

function sh(cmd: string, args: string[], env: Record<string, string> = {}, cwd = ROOT) {
  const r = spawnSync(cmd, args, { encoding: "utf8", cwd, maxBuffer: 1 << 28, env: { ...process.env, STELLAR_NO_UPDATE_CHECK: "1", ...env } });
  return { code: r.status ?? -1, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim(), all: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}
function run(cmd: string, args: string[]) {
  const r = sh(cmd, args);
  if (r.code !== 0) throw new Error(`${cmd} ${args.slice(0, 3).join(" ")} failed (${r.code}):\n${r.all.slice(-2000)}`);
  return r;
}
const containers = new Set<string>();
const simulators: ChildProcess[] = [];
function end(name: string) {
  sh("docker", ["rm", "--force", name]);
  containers.delete(name);
}

/** One of dstack's simulators, with its socket open to every user as on a real machine (SocketMode=0777). */
async function simulator(name: string, program: string, edit: (toml: string) => string = (t) => t) {
  const dir = `${WORK}/sim-${name}`;
  mkdirSync(dir, { recursive: true });
  cpSync(program.startsWith(OLD) ? OLD : `${TOOLS}/simulator`, dir, { recursive: true });
  const toml = readFileSync(`${dir}/dstack.toml`, "utf8");
  const edited = edit(toml);
  writeFileSync(`${dir}/dstack.toml`, edited);
  const p = spawn(program, [], { cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr!.on("data", (d) => (err = (err + d).slice(-4000)));
  simulators.push(p);
  const sock = `${dir}/dstack.sock`;
  await until(`socket from the simulator "${name}"`, () => {
    if (p.exitCode !== null) throw new Error(`it ended: ${err}`);
    return existsSync(sock);
  }, 20);
  chmodSync(sock, 0o777);
  return sock;
}
const seeded = (seed: string) => (toml: string) => {
  const out = toml.replace("patch_report_data = true", `patch_report_data = true\nmock_attestation_seed = "${seed}"`);
  if (out === toml) throw new Error("the simulator's settings changed");
  return out;
};

/** Asks a guest agent directly, as any program on the machine could. */
const agent = (sock: string, path: string, body: object) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request({ socketPath: sock, path, method: "POST", headers: { host: "dstack", "content-type": "application/json" } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d)).on("end", () => resolve({ status: res.statusCode!, text }));
    });
    req.on("error", reject).end(JSON.stringify(body));
  });
async function quoteFrom(sock: string, reportData = randomBytes(64)): Promise<Uint8Array> {
  const r = await agent(sock, "/GetQuote", { report_data: reportData.toString("hex") });
  if (r.status !== 200) throw new Error(`GetQuote: ${r.status} ${r.text}`);
  return Buffer.from((JSON.parse(r.text) as { quote: string }).quote, "hex");
}

interface Venue {
  name: string;
  image: string;
  port: number;
  sock?: string;
  net: LathraNetwork;
  flags?: string[];
  env?: Record<string, string>;
}
/** Starts the sequencer the way docker-compose.yml does, on the host's network so it can reach the private one. */
function sequencer(v: Venue) {
  const env = {
    PORT: String(v.port), DSTACK_SOCKET: "/var/run/dstack.sock", LATHRA_HUB: v.net.sessionHub, LATHRA_BEACON: v.net.beacon, LATHRA_TOKEN: v.net.usdcToken,
    LATHRA_ORACLE: v.net.oracle, LATHRA_ORACLE_ASSET: "XLM", LATHRA_RPC_URL: v.net.rpcUrl, LATHRA_NETWORK_PASSPHRASE: v.net.passphrase,
    LATHRA_READ_ACCOUNT: v.net.readAccount, ...v.env,
  };
  run("docker", [
    "run", "--detach", "--name", v.name, "--network", "host", ...(v.sock ? ["--volume", `${v.sock}:/var/run/dstack.sock`] : []),
    ...Object.entries(env).flatMap(([k, x]) => ["--env", `${k}=${x}`]), ...(v.flags ?? []), v.image,
  ]);
  containers.add(v.name);
  return new SequencerClient(`http://localhost:${v.port}`);
}
const logs = (name: string) => sh("docker", ["logs", name]).all.replace(/\x1b\[[0-9;]*m/g, "");
async function up(name: string, c: SequencerClient, seconds = 60): Promise<SequencerStatus> {
  return until(`answer from ${name}`, () => {
    if (sh("docker", ["inspect", "--format", "{{.State.Running}}", name]).out !== "true") throw new Error(`it ended:\n${logs(name).slice(-1500)}`);
    return c.status();
  }, seconds);
}
/** What a hub says about a quote, in its own words: the call is simulated, nothing is sent. */
async function verdict(net: LathraNetwork, quote: Uint8Array): Promise<string> {
  const tx = new TransactionBuilder(new Account(net.readAccount, "0"), { fee: "100", networkPassphrase: net.passphrase })
    .addOperation(new Contract(net.sessionHub).call("verify_quote", nativeToScVal(Buffer.from(quote), { type: "bytes" })))
    .setTimeout(60)
    .build();
  const sim = await new rpc.Server(net.rpcUrl).simulateTransaction(tx);
  if (!rpc.Api.isSimulationError(sim)) return "accepted";
  const why = sim.events
    .map((e) => e.event.body.value)
    .map((b) => ({ topics: b.topics.map((t) => scValToNative(t) as unknown), data: scValToNative(b.data) as unknown }))
    .find((e) => e.topics[0] === "error")?.data;
  const [line] = sim.error.split("\n");
  const code = /Error\(Contract, #(\d+)\)/.exec(line);
  return `${line}: ${code ? HUB_ERRORS[Number(code[1])] : String(why)}`;
}
/** The bytes of new entries a call would store, from its simulation. */
async function stores(net: LathraNetwork, fn: string, args: xdr.ScVal[]): Promise<number> {
  const tx = new TransactionBuilder(new Account(net.readAccount, "0"), { fee: "100", networkPassphrase: net.passphrase }).addOperation(new Contract(net.sessionHub).call(fn, ...args)).setTimeout(60).build();
  const sim = await new rpc.Server(net.rpcUrl).simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`${fn}: ${sim.error}`);
  return (sim.stateChanges ?? []).reduce((n, c) => n + (c.after && !c.before ? c.after.toXDR().length : 0), 0);
}
/** Starts a sequencer that has to refuse, and returns the reason it gives. */
async function refusal(v: Venue): Promise<string> {
  const c = sequencer(v);
  const s = await up(v.name, c);
  if (s.ready) throw new Error(`${v.name} takes rounds: ${JSON.stringify(s)}`);
  const open = await c.createMarket([Keypair.random().publicKey(), Keypair.random().publicKey()], 1_000_000_000n).then(() => "opened", (e: { status: number }) => e.status);
  const att = await c.attestation().then(() => "shown", (e: { status: number }) => e.status);
  if (open !== 503 || att !== 503) throw new Error(`${v.name}: a new round gave ${open}, /attestation gave ${att}`);
  end(v.name);
  return s.reason!;
}
const why = (e: Error) => `${(e as { code?: string }).code ?? e.name}: ${e.message}`;
const refused = (p: Promise<unknown>) => p.then(() => { throw new Error("it was accepted"); }, why);

/** scripts/phala.sh, exactly as a person runs it. */
function phala(step: string, env: Record<string, string>, ...more: string[]) {
  const r = sh("scripts/phala.sh", [step, "--yes", ...more], { LATHRA_ADMIN: ADMIN, LATHRA_PHALA_STATE: `${WORK}/state`, ...env });
  return { ...r, all: r.all.trim() };
}
const said = (r: { all: string }) => r.all.split("\n").filter((l) => l.trim() && !l.startsWith("REHEARSAL")).slice(-3).join("\n");

// ------------------------------------------------------------ part 1: what ships refuses a simulator

async function shippedRefuses(sock: Record<"plain" | "seeded" | "old" | "stale", string>) {
  part("The image that ships, and the hub on testnet, without a secure machine");
  const at = (name: string, port: number, s?: string, net = TESTNET): Venue => ({ name, image: SHIPPED, port, sock: s, net });

  const none = await refusal({ ...at("no-socket", 8801), env: { DSTACK_SOCKET: "/var/run/dstack.sock" } });
  must(none.includes("Setup required: no TDX quote"), "No secure machine: it starts, says what is missing, and refuses every round", none);
  const plain = await refusal(at("plain", 8802, sock.plain));
  must(plain.includes("rejected by the SessionHub"), "dstack's simulator as it comes (a copied Intel quote with our data written over it): refused", plain);
  const old = await refusal(at("old", 8803, sock.old));
  must(old.includes("rejected by the SessionHub"), "The older simulator, dstack 0.5.3, which only has the older call: refused the same way", old);
  const test = await refusal(at("seeded", 8804, sock.seeded));
  must(test.includes("not Intel's root"), "The simulator with a test key and valid signatures: refused before any hub is asked", test);
  const stale = await refusal(at("stale", 8805, sock.stale));
  must(stale.includes("report_data does not match"), "A quote over someone else's data: refused", stale);

  const flag = sh("docker", ["run", "--rm", SHIPPED, "--rehearsal"]);
  must(flag.code !== 0 && flag.all.includes("unknown arguments: --rehearsal"), "The image that ships does not know the rehearsal switch", flag.all.split("\n").at(-1));
  run("docker", ["create", "--name", "look", SHIPPED]);
  containers.add("look");
  run("docker", ["cp", "look:/usr/local/bin/lathra-sequencer", `${WORK}/shipped`]);
  end("look");
  must(!readFileSync(`${WORK}/shipped`).includes("REHEARSAL, NOT ATTESTED"), "and its program does not contain the rehearsal's words");

  // the hub on testnet, asked by simulation: nothing is sent
  const real = JSON.parse(readFileSync(`${ROOT}fixtures/dstack/tdx-lite-getquote.json`, "utf8")) as { quote: string };
  const theirs = Buffer.from(real.quote, "hex");
  must((await verdict(TESTNET, theirs)) === "accepted", "The hub on testnet accepts what dstack 0.6 makes on real Intel hardware (a recorded quote of someone else's machine)", `measurement ${parseTdxQuote(theirs).measurement}`);
  const sim = await verdict(TESTNET, await quoteFrom(sock.plain));
  must(sim.includes("failed secp256r1 verification"), "It refuses the simulator's quote: Intel's signature does not cover the data the simulator wrote in", sim);
  proven("The same stored quote before the simulator writes in it, for comparison", await verdict(TESTNET, await quoteFrom(sock.stale)));
  const mine = await quoteFrom(sock.seeded);
  const no = await verdict(TESTNET, mine);
  must(no.includes("PckRootNotIntel"), "It refuses the test key's quote", no);

  run("stellar", ["contract", "fetch", "--id", TESTNET.sessionHub, "--rpc-url", TESTNET.rpcUrl, "--network-passphrase", TESTNET.passphrase, "--out-file", `${WORK}/deployed.wasm`]);
  const wasm = readFileSync(`${WORK}/deployed.wasm`);
  const intel = signerOf(theirs);
  const ours = signerOf(mine);
  must(wasm.includes(intel.rootCertSha256) && !wasm.includes(ours.rootCertSha256), "The code deployed on testnet holds Intel's root, not this run's test root", `Intel ${Buffer.from(intel.rootCertSha256).toString("hex")}, test ${Buffer.from(ours.rootCertSha256).toString("hex")}`);
}

/** dstack's verifier and ours, on a real quote and on the simulator's. */
async function verifiers(sock: Record<"plain" | "seeded", string>) {
  part("The checks beside the hub");
  const osCheck = (name: string, evidence: string, reportData: string) => {
    writeFileSync(`${WORK}/${name}.json`, evidence);
    return sh("deploy/phala/os-check.sh", [TOOLS, `${WORK}/${name}.json`, reportData]);
  };
  const machine = readFileSync(`${ROOT}fixtures/dstack/tdx-lite-v1-attest.json`, "utf8");
  const theirs = osCheck("real", machine, "00".repeat(64));
  must(theirs.code !== 0 && theirs.out.includes("operating system: true") && theirs.err.includes("other keys"), "dstack's verifier accepts the recorded real machine, operating system included; our check still refuses it, because its keys are not ours", `${theirs.out}\n${theirs.err.split("\n").at(-1)}`);
  const data = randomBytes(64).toString("hex");
  const simulated = osCheck("simulated", (await agent(sock.plain, "/v1/Attest", { report_data: data })).text, data);
  must(simulated.code !== 0 && simulated.out.includes("valid: false"), "and refuses the simulator, even with the right keys", simulated.out);

  run("docker", ["create", "--name", "look", REHEARSAL]);
  containers.add("look");
  run("docker", ["cp", "look:/usr/local/bin/lathra-verifier", `${WORK}/lathra-verifier`]);
  end("look");
  const lv = (q: Uint8Array | string) => sh(`${WORK}/lathra-verifier`, [typeof q === "string" ? q : Buffer.from(q).toString("hex")]);
  const realQuote = (JSON.parse(readFileSync(`${ROOT}fixtures/dstack/tdx-lite-getquote.json`, "utf8")) as { quote: string }).quote;
  const l1 = lv(realQuote);
  must(l1.code === 0, "lathra-verifier accepts the recorded real quote with Intel's lists of today", l1.out.match(/"tcb_status": "[^"]*"/)?.[0]);
  const l2 = lv(await quoteFrom(sock.plain));
  must(l2.code !== 0, "and refuses the simulator's quote, naming the reason", l2.err);
  const l3 = lv(await quoteFrom(sock.seeded));
  must(l3.code !== 0, "and the test key's", l3.err);
}

// ------------------------------------------------------------ part 2: the rest of the path, on a private network

async function privateNetwork(): Promise<void> {
  run("docker", ["run", "--detach", "--name", "stellar", "--publish", "8000:8000", QUICKSTART, "--local", "--limits", "testnet"]);
  containers.add("stellar");
  const rpc = async () => {
    const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' });
    return ((await r.json()) as { result?: { status: string } }).result?.status === "healthy";
  };
  await until("private Stellar network", rpc, 240, 2000);
  await until("friendbot", async () => (await fetch(`http://localhost:8000/friendbot?addr=${Keypair.random().publicKey()}`)).ok, 240, 3000);
}

const onNet = ["--rpc-url", RPC, "--network-passphrase", PASSPHRASE];
const deployed = (wasm: string, ...args: string[]) => run("stellar", ["contract", "deploy", "--wasm", wasm, "--source", ADMIN, ...onNet, ...(args.length ? ["--", ...args] : [])]).out.split("\n").at(-1)!.trim();

async function build(sock: string, out: string) {
  writeFileSync(`${WORK}/${out}.hex`, Buffer.from(await quoteFrom(sock)).toString("hex"));
  const r = sh("node_modules/.bin/tsx", ["deploy/phala/rehearsal/hub.ts", `${WORK}/${out}.hex`, `${WORK}/${out}`], { CARGO_TARGET_DIR: `${CI}/contracts-target` });
  if (r.code !== 0) throw new Error(r.all.slice(-3000));
}

interface OpenRound {
  id: bigint;
  market: string;
  key: string;
  players: Keypair[];
  before: bigint[];
}

async function privatePath(sock: Record<"seeded" | "expired", string>, meanwhile: () => Promise<void>) {
  part("Register, open, trade and settle, on a private network with a test key in Intel's place (NOT ATTESTED)");
  await build(sock.seeded, "hub"); // one after the other: both write the same files
  await build(sock.expired, "hub-expired");
  await privateNetwork();
  const wasm = readFileSync(`${WORK}/hub/lathra_session_hub.wasm`);
  const real = signerOf(Buffer.from((JSON.parse(readFileSync(`${ROOT}fixtures/dstack/tdx-lite-getquote.json`, "utf8")) as { quote: string }).quote, "hex"));
  must(!wasm.includes(real.rootCertSha256) && wasm.includes(signerOf(await quoteFrom(sock.seeded)).rootCertSha256), "The rehearsal's hub trusts only this run's test key, and not Intel's");

  run("stellar", ["keys", "generate", ADMIN, "--overwrite"]);
  const admin = run("stellar", ["keys", "address", ADMIN]).out;
  const base: LathraNetwork = {
    name: "rehearsal", rpcUrl: RPC, passphrase: PASSPHRASE, explorer: "", friendbot: "http://localhost:8000/friendbot", sessionHub: "", practiceHub: "", beacon: "",
    nativeToken: "", usdcToken: "", oracle: "", readAccount: admin,
  };
  await friendbot(base, admin);
  sh("stellar", ["contract", "asset", "deploy", "--asset", "native", "--source", ADMIN, ...onNet]); // it may exist already
  const coin = run("stellar", ["contract", "id", "asset", "--asset", "native", "--network-passphrase", PASSPHRASE, "--rpc-url", RPC]).out;
  const beacon = deployed(`${WORK}/hub/lathra_beacon.wasm`);
  const net: LathraNetwork = {
    ...base, nativeToken: coin, usdcToken: coin, beacon,
    oracle: deployed(`${WORK}/hub/rehearsal_feed.wasm`, "--admin", admin),
    sessionHub: deployed(`${WORK}/hub/lathra_session_hub.wasm`, "--admin", admin, "--beacon", beacon),
  };
  const price = (await (await PriceFeed.connect(TESTNET)).last())!;
  run("stellar", ["contract", "invoke", "--id", net.oracle, "--source", ADMIN, ...onNet, "--", "set", "--asset", '{"Other":"XLM"}', "--price", String(price.price), "--timestamp", String(price.timestamp)]);
  const hub = await SessionHub.connect(net);
  must((await hub.venue()) as string === "rehearsal", "The hub, the random numbers' contract and a price feed are up; the hub calls itself", "rehearsal");

  // faults that need this network
  const noFlag = await refusal({ name: "no-flag", image: SHIPPED, port: 8811, sock: sock.seeded, net });
  must(noFlag.includes("not Intel's root"), "The image that ships refuses the test key even when pointed at the rehearsal's hub", noFlag);
  const pub = sh("docker", ["run", "--rm", "--network", "host", REHEARSAL]); // its defaults are testnet's
  must(pub.code !== 0 && pub.all.includes("private network only"), "The rehearsal build refuses to run on testnet", pub.all.split("\n").at(-1)!.replace(/\x1b\[[0-9;]*m/g, ""));
  const late = await SessionHub.connect({ ...net, sessionHub: deployed(`${WORK}/hub-expired/lathra_session_hub.wasm`, "--admin", admin, "--beacon", beacon) });
  const expired = await refused(late.checkAttestation(await quoteFrom(sock.expired)));
  must(expired.startsWith("PckCertificateExpired"), "A quote whose machine certificate ran out: refused", expired);

  // the sequencer
  const URL_ = "http://localhost:8790";
  writeFileSync(`${WORK}/network.json`, JSON.stringify({ ...net, sequencer: URL_ }));
  const env = { LATHRA_REHEARSAL: `${WORK}/network.json` };
  const start = () => sequencer({ name: "rehearsal", image: REHEARSAL, port: 8790, sock: sock.seeded, net, env: { LATHRA_BATCH_SECS: "15" }, flags: ["--restart", "unless-stopped"] });
  const seq = start();
  const s = await up("rehearsal", seq, 600);
  must(s.ready && (s.venue as string) === "rehearsal" && s.warning?.includes("NOT ATTESTED"), "The sequencer makes its keys inside, fetches a quote over them, and says it is a rehearsal", `${s.accounts?.scheme}, keys made in ${s.accounts?.keygenMs} ms; ${s.warning}`);
  const att = await seq.attestation();
  const bound = checkAttestationKeys(att);
  must(bound.enclaveBound && bound.orderKeyBound, "/attestation serves the quote, and it covers all three keys", `report data ${bound.reportData}`);

  // steps out of order are named, then done in order
  const early = phala("register", env);
  must(early.code !== 0 && early.all.includes("Setup required: the hub's permission"), "Registering before the measurement is allowed: the step says what is missing", said(early));
  const mallory = await SessionHub.connect(net, await funded(net));
  const quote = Buffer.from(att.quote, "hex");
  const unknown = await refused(mallory.registerEnclave(quote, att.sessionKey, att.pqKey));
  must(unknown.startsWith("MeasurementNotAllowed"), "and the hub itself refuses the unknown measurement", unknown);
  for (const step of ["attest", "allow", "allow"] as const) {
    const r = phala(step, env);
    must(r.code === 0, `phala.sh ${step}`, said(r));
  }
  const other = await refused(mallory.registerEnclave(quote, Buffer.from(Keypair.random().rawPublicKey()).toString("hex"), att.pqKey));
  must(other.startsWith("ReportDataMismatch"), "Someone registering their own key with our quote: refused", other);
  // phala.sh prices registering before there is a machine, from this ratio
  const bytes = (b: Uint8Array) => nativeToScVal(Buffer.from(b), { type: "bytes" });
  const registering = await stores(net, "register_enclave", [bytes(quote), bytes(Buffer.from(att.sessionKey, "hex")), bytes(Buffer.from(att.pqKey, "hex"))]);
  const allowing = await stores(net, "allow_measurement", [bytes(Buffer.alloc(32, 1)), nativeToScVal(REGISTERING.allowing, { type: "string" })]);
  const times = registering / allowing;
  must(times <= REGISTERING.times && times > REGISTERING.times - 2, "The price phala.sh check names for registering fits what registering stores", `${registering} bytes, ${times.toFixed(1)} times the ${allowing} of allowing a machine; the script counts with ${REGISTERING.times}`);
  for (let i = 0; i < 2; i++) {
    const r = phala("register", env);
    must(r.code === 0 && (i === 0 || r.all.includes("already registered")), `phala.sh register${i ? ", run again" : ""}`, said(r));
  }

  const t0 = Date.now();
  const round = phala("round", env);
  must(round.code === 0, "phala.sh round: open, deposit, two sealed orders, a match on encrypted accounts, a signed result, paid out", round.all.split("\n").filter((l) => l.includes(" ok ")).map((l) => l.replace(/^\s*ok\s*/, "")).join("\n"));
  const minutes = ((Date.now() - t0) / 60_000).toFixed(1);
  const peak = Number(run("docker", ["exec", "rehearsal", "cat", "/sys/fs/cgroup/memory.peak"]).out);
  proven("What it took on this computer", `${minutes} minutes for the round on ${sh("nproc", []).out} cores; ${(peak / 1e9).toFixed(2)} GB of memory at most`);

  // a round that loses its machine: trading runs from about 2 to 6 minutes after opening
  const doomed = await openRound(net, seq, 660);
  const before = await until("trading in the second round", async () => {
    const m = await seq.market(doomed.market);
    return m.phase === "trading" && m.batches.length > 0 && m;
  }, 330);
  proven("A second round is in the middle of trading", `matches so far: ${before.batches.length}`);
  run("docker", ["restart", "rehearsal"]);
  const s2 = await until("the sequencer after the restart", async () => (await seq.status()).ready && seq.status(), 600);
  must(s2.enclaveKey !== s.enclaveKey && s2.orderKey !== s.orderKey && s2.registered === false, "The machine restarts: it has new keys, and the hub does not know them", `${s.enclaveKey!.slice(0, 16)}… became ${s2.enclaveKey!.slice(0, 16)}…`);
  proven("It knows nothing of the round it was in", await refused(seq.market(doomed.market)));
  const soon = phala("refund", env, String(doomed.id));
  must(soon.code !== 0 && soon.all.includes("Not yet"), "The deposits cannot be taken back while the round's time runs", said(soon));
  for (const step of ["attest", "allow", "register"] as const) {
    const r = phala(step, env);
    must(r.code === 0, `After the restart: phala.sh ${step}`, said(r));
  }
  const left = phala("status", env);
  must(left.code === 0 && left.all.includes(`refund ${doomed.id}`), "phala.sh status names the round that was lost and how its deposits go back", said({ all: left.all }));
  end("rehearsal");
  await meanwhile();

  part("The round whose machine was lost");
  const timeout = (await hub.getSession(doomed.id)).timeoutAt * 1000;
  await sleep(Math.max(0, timeout - Date.now() + 4000));
  const back = phala("refund", env, String(doomed.id));
  must(back.code === 0, "When the time is over, anyone returns the deposits", said(back));
  const after = await Promise.all(doomed.players.map((p) => balance(net, p.publicKey())));
  must(after.every((v, i) => v === doomed.before[i]), "and each trader has exactly the deposit back", after.map((v) => `${Number(v) / 1e7} XLM`).join(", "));
}

async function funded(net: LathraNetwork) {
  const kp = Keypair.random();
  await friendbot(net, kp.publicKey());
  return keypairSigner(kp, net.passphrase);
}
async function balance(net: LathraNetwork, who: string): Promise<bigint> {
  const r = run("stellar", ["contract", "invoke", "--id", net.nativeToken, "--source", ADMIN, "--rpc-url", net.rpcUrl, "--network-passphrase", net.passphrase, "--send", "no", "--", "balance", "--id", who]);
  return BigInt(r.out.replace(/"/g, ""));
}

/** Opens a round with a short timeout and deposits for both; `before` is what each had right before the deposit, less its fee. */
async function openRound(net: LathraNetwork, seq: SequencerClient, timeoutSecs: number): Promise<OpenRound> {
  const players = [Keypair.random(), Keypair.random()];
  for (const p of players) await friendbot(net, p.publicKey());
  const stake = 1_000_000_000n;
  const m = await seq.createMarket(players.map((p) => p.publicKey()), stake);
  const hubs = await Promise.all(players.map((p) => SessionHub.connect(net, keypairSigner(p, net.passphrase))));
  const { result: id } = await hubs[0].openSession(players[0].publicKey(), {
    enclave: m.enclaveKey, token: m.token, players: m.traders, stake, beaconRound: BigInt(m.beaconRound), seedCommitment: m.seedCommitment, timeoutSecs, oracle: m.oracle,
  });
  await seq.bindSession(m.marketId, id);
  for (let i = 0; i < 2; i++) await hubs[i].deposit(id, players[i].publicKey());
  // from here on nobody signs for these accounts, so only the refund can change what they hold
  const before = (await Promise.all(players.map((p) => balance(net, p.publicKey())))).map((v) => v + stake);
  proven("A second round is open, with a short time limit", `${timeoutSecs} s, 100 XLM from each trader`);
  return { id, market: m.marketId, key: m.enclaveKey, players, before };
}

// ------------------------------------------------------------ the image registry, and a machine that is too small

async function registryAndSize(sock: string) {
  part("The registry and the size of the machine");
  run("docker", ["run", "--detach", "--name", "registry", "--publish", "5000:5000", REGISTRY]);
  containers.add("registry");
  await until("registry", async () => (await fetch("http://localhost:5000/v2/")).ok, 30);
  mkdirSync(`${WORK}/state`, { recursive: true });
  const push = () => run("deploy/phala/push.sh", ["localhost:5000/lathra-sequencer", `${WORK}/image.json`]).out;
  push();
  const again = push();
  const { ref } = JSON.parse(readFileSync(`${WORK}/image.json`, "utf8")) as { ref: string };
  must(again.includes("already stored"), "The image is stored once under a name taken from its source; a second build of the same source is skipped", ref);
  const image = (r: string) => writeFileSync(`${WORK}/state/phala.json`, JSON.stringify({ image: { ref: r, source: "src-rehearsal" } }));
  const noAccount = { PHALA_CLOUD_API_KEY: "" };

  image(ref);
  const stops = phala("deploy", noAccount);
  must(stops.code !== 0 && stops.all.includes("the registry serves the image") && stops.all.includes("Setup required: a Phala account"), "phala.sh deploy finds the image, prices the machine, and stops at the missing account", said(stops));
  const compose = readFileSync(`${WORK}/state/phala-compose.yml`, "utf8");
  must(compose.includes(`image: ${ref}\n`), "It wrote the exact image into the compose file the machine will measure", /image: .*/.exec(compose)?.[0]);
  image(`localhost:5000/lathra-sequencer@sha256:${"0".repeat(64)}`);
  const absent = phala("deploy", noAccount);
  must(absent.code !== 0 && absent.all.includes("The registry does not have"), "An image that is not there: nothing is started", said(absent));
  end("registry");
  image(ref);
  const down = phala("deploy", noAccount);
  must(down.code !== 0 && down.all.includes("is not answering"), "The registry is down: nothing is started", said(down));

  // small machines: how slow, and when it stops working
  const net = JSON.parse(readFileSync(`${WORK}/network.json`, "utf8")) as LathraNetwork;
  sequencer({ name: "one-core", image: REHEARSAL, port: 8822, sock, net, env: { LATHRA_BATCH_SECS: "15" }, flags: ["--cpus", "1", "--memory", "2g", "--memory-swap", "2g"] });
  await up("one-core", new SequencerClient("http://localhost:8822"), 300);
  writeFileSync(`${WORK}/one-core.json`, JSON.stringify({ ...net, sequencer: "http://localhost:8822" }));
  const slow = { LATHRA_REHEARSAL: `${WORK}/one-core.json`, LATHRA_PHALA_STATE: `${WORK}/one-core` };
  for (const step of ["attest", "allow", "register", "round"] as const) {
    const r = phala(step, slow);
    if (r.code !== 0) throw new Error(`one core, ${step}: ${r.all}`);
    if (step === "round") proven("With one core and 2 GB, the size of the smallest machine, a whole round still works", r.all.split("\n").filter((l) => /needed|settled/.test(l)).map((l) => l.replace(/^\s*ok\s*/, "")).join("\n"));
  }
  end("one-core");
  for (const mb of [256, 128]) {
    const c = sequencer({ name: "small", image: REHEARSAL, port: 8821, sock, net, flags: ["--memory", `${mb}m`, "--memory-swap", `${mb}m`, "--cpus", "1"] });
    const began = Date.now();
    const what = await until("answer or end", async () => {
      const [running, killed, code] = run("docker", ["inspect", "--format", "{{.State.Running}} {{.State.OOMKilled}} {{.State.ExitCode}}", "small"]).out.split(" ");
      if (running === "false") return `killed for memory: ${killed}, exit code ${code}`;
      return c.status().then((s) => (s.ready ? "up" : s.reason!), () => null);
    }, 420);
    if (what === "up") proven(`With ${mb} MB of memory and one core it still makes its keys`, `${((Date.now() - began) / 1000).toFixed(0)} s`);
    else {
      must(what.startsWith("killed for memory: true"), `With ${mb} MB of memory the sequencer is stopped while it makes its keys`, `${what}; ${await refused(c.status())}`);
      end("small");
      return;
    }
    end("small");
  }
  throw new Error("the sequencer runs in 128 MB; this check needs a smaller machine");
}

// ------------------------------------------------------------

async function main() {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });
  const seed = randomBytes(32).toString("hex"); // a new test key for every run
  const now = `${TOOLS}/dstack-simulator`;
  const sock = {
    plain: await simulator("plain", now),
    seeded: await simulator("seeded", now, seeded(seed)),
    expired: await simulator("expired", `${TOOLS}/dstack-simulator-expired`, seeded(seed)),
    stale: await simulator("stale", now, (t) => t.replace("patch_report_data = true", "patch_report_data = false")),
    old: await simulator("old", `${OLD}/dstack-simulator`),
  };
  const v1 = await agent(sock.old, "/v1/Attest", { report_data: "00".repeat(64) });
  proven("dstack 0.6.8's simulator has the new call (/v1/Attest); 0.5.3's does not", `0.5.3 answers HTTP ${v1.status}`);
  await shippedRefuses(sock);
  await verifiers(sock);
  await privatePath(sock, () => registryAndSize(sock.seeded));
}

let failed: Error | null = null;
try {
  await main();
} catch (e) {
  failed = e as Error;
  console.error(`\n${clock()}  FAILED\n${failed.stack}`);
  for (const c of containers) if (c !== "stellar" && c !== "registry") console.error(`\n--- last lines of ${c}\n${logs(c).slice(-3000)}`);
} finally {
  for (const c of [...containers]) end(c);
  for (const p of simulators) p.kill();
}
const summary = [`## Rehearsal ${failed ? "FAILED" : "passed"}`, "", "Nothing here is attested: there is no secure machine in this run.", ...rows, ...(failed ? ["", "```", failed.message.slice(0, 3000), "```"] : [])].join("\n");
writeFileSync(`${WORK}/summary.md`, summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exit(failed ? 1 : 0);
