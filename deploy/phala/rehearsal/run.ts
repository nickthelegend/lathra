/**
 * The whole secure-machine path without a secure machine: the image that ships,
 * dstack's own simulator, and a private Stellar network. Run by
 * .github/workflows/phala.yml on Linux; needs Docker, the stellar program, the
 * two images, and what deploy/phala/dstack.sh builds (in ci/dstack).
 *
 * Part 1 shows that the shipped build and the deployed hub refuse everything a
 * simulator can offer. Part 2 is on a private network, with a hub that trusts a
 * test key made for this run: register, a session of every app, the public
 * server with the machine beside it, players at the page, somebody in the middle
 * who lies, and the machine's end while they play.
 * Nothing here is attested, and nothing is sent to a public network.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { Account, Config, Contract, Keypair, TransactionBuilder, nativeToScVal, rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";
import {
  HUB_ERRORS,
  PriceFeed,
  SequencerClient,
  SessionHub,
  TESTNET,
  checkAttestationKeys,
  connect,
  deploy,
  friendbot,
  hexToBytes,
  keypairSigner,
  logRoot,
  parseTdxQuote,
  type LathraNetwork,
  type SequencerStatus,
} from "../../../packages/sdk/src/index.js";
import { orderKeyBinding } from "../../../packages/sdk/src/orders.js";
import { REGISTERING } from "../checks.js";
import { Middle, Players, lastLooks, lastWords, look, publicServer, stopBeside } from "./beside.js";
import { signerOf } from "./hub.js";
import { REHEARSAL, ROOT, WORK, clock, containers, end, logs, must, part, proven, refused, rows, run, sh, sleep, until } from "./tools.js";

const CI = `${ROOT}ci`;
const TOOLS = `${CI}/dstack`;
const OLD = `${CI}/dstack-0.5.3`;
const SHIPPED = "lathra-sequencer";
const QUICKSTART = "stellar/quickstart@sha256:5c69f3a4d6abb224472606afe5e246c0fbd8685d9724f8b08452c8a2b8123690";
const REGISTRY = "registry@sha256:46faa9a1ae6813194b53921a370f2f4f8c5e1aae228a89bceafef5847a6a3278";
const RPC = "http://localhost:8000/rpc";
const PASSPHRASE = "Standalone Network ; February 2017";
const ADMIN = "rehearsal-admin";
Config.setAllowHttp(true);

const simulators: ChildProcess[] = [];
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
    name: "rehearsal", rpcUrl: RPC, passphrase: PASSPHRASE, explorer: "", friendbot: "http://localhost:8000/friendbot", horizon: "http://localhost:8000", sessionHub: "", practiceHub: "", beacon: "",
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
    practiceHub: deployed(`${WORK}/hub/practice/lathra_session_hub.wasm`, "--admin", admin, "--beacon", beacon),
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
  // the step `round` plays the auction the way testnet has it, on a proof: with the very contract that is there, so its key has to fit the server's.
  // The other auctions here are played without one
  run("stellar", ["contract", "fetch", "--id", TESTNET.provenAuction!, "--rpc-url", TESTNET.rpcUrl, "--network-passphrase", TESTNET.passphrase, "--out-file", `${WORK}/proven.wasm`]);
  const provenAuction = deployed(`${WORK}/proven.wasm`);
  writeFileSync(`${WORK}/network-proven.json`, JSON.stringify({ ...net, provenAuction, sequencer: URL_ }));
  // one core and 2 GB: the smallest machine at Phala
  const start = (more: Record<string, string> = {}) => sequencer({ name: "rehearsal", image: REHEARSAL, port: 8790, sock: sock.seeded, net, env: { LATHRA_PROVEN_AUCTION: provenAuction, ...more }, flags: ["--restart", "unless-stopped", "--cpus", "1", "--memory", "2g", "--memory-swap", "2g"] });
  const seq = start();
  const s = await up("rehearsal", seq);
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
  const round = phala("round", { LATHRA_REHEARSAL: `${WORK}/network-proven.json` });
  if (round.code !== 0) throw new Error(round.all);
  must(round.all.includes("hands@") && round.all.includes("that the contract checked"), "phala.sh round: an auction paid on a proof, a game, a round of perps and an app handed in, each opened, paid in, played with sealed messages and paid out", round.all.split("\n").filter((l) => l.includes(" ok ")).map((l) => l.replace(/^\s*ok\s*/, "")).join("\n"));
  proven("What it took with one core", `${((Date.now() - t0) / 60_000).toFixed(1)} minutes; ${(Number(run("docker", ["exec", "rehearsal", "cat", "/sys/fs/cgroup/memory.peak"]).out) / 1e6).toFixed(0)} MB of memory at most`);

  part("The public server, with the machine beside it");
  const PAGE = "http://localhost:5180";
  const way = new Middle(8781, 8790);
  const server = publicServer(way.url, PAGE);
  const venue = () => new SequencerClient(server.url).status();
  await until("machine beside the public server", async () => (await venue()).machine, 240).catch((e: Error) => { throw new Error(`${e.message}\n${server.said.slice(-2000)}`); });
  proven("Told only the machine's address, it sits its bots there and says so to everybody who asks", server.said.split("\n").filter((l) => l.includes(" machine: ")).join("\n"));
  const player = () => connect(Keypair.random(), { server: server.url, net });
  const one = await player();
  must(one.machine && one.server === `${server.url}/machine` && !one.attested, "A player's SDK checks the machine's proof by itself and plays there. A rehearsal is not called attested", `quote ${one.machine?.quoteHash.slice(0, 16)}…; ${one.warning}`);
  const BID = "12.7654321";
  way.passed = [];
  const bids = await one.open("auction", { players: ["bot", one.address, "bot", "bot"], stake: 20, params: { item: "The Lathra lantern" } });
  const told: string[] = [];
  bids.on("message", (m) => told.push(JSON.stringify(m)));
  await bids.deposit();
  await bids.send({ bid: BID });
  const sold = await bids.settle();
  bids.close();
  must(!sold.refunded && (await hub.getSession(bids.number)).status === "settled", "An auction against three bots, through the public server, paid out by the machine's contract", `${sold.payouts.join(", ")} XLM, ${sold.txHash}`);
  // the guide's app with an empty section at its end: another file, so an app the machine has never seen
  const app = await deploy(new Uint8Array([...readFileSync(`${ROOT}apps/web/public/hands.wasm`), 0, 2, 1, 120]), { name: "hands", server: server.url });
  const [ann, bob] = [await player(), await player()];
  const game = await ann.open(app, { players: [ann.address, "free"], stake: 10 });
  const joined = await bob.open(game.id);
  await Promise.all([game.deposit(), joined.deposit()]);
  await Promise.all([game.send({ hand: "rock" }), joined.send({ hand: "paper" })]);
  const [won] = await Promise.all([game.settle(), joined.settle()]);
  [game, joined].forEach((x) => x.close());
  const { stateRoot } = await hub.getSession(game.number);
  must(ann.machine && won.payouts.join() === "0,20" && stateRoot === logRoot(game.number, won.result!.log, app),
    "An app somebody made, handed to the public server only: the machine gets it from there, two players play it, and the machine's key signs its sha256 with the result", `${app}; ${won.payouts.join(", ")} XLM, ${won.txHash}`);
  // whoever passes the line on, our gate or Phala's: neither the bid nor a length that says something about it
  const spoken = way.passed.filter((x) => x.line && !/^{.*"type":"(challenge|auth)"/.test(x.text));
  const of = (from: string) => spoken.filter((x) => x.from === from).length;
  must(told.some((m) => m.includes(BID)) && of("player") > 0 && of("machine") > 0 && way.passed.every((x) => !x.text.includes(BID)),
    "The machine told the player their own bid again. On the way, where our server and Phala's stand, it is in nothing that passed", `${way.passed.length} requests, answers and pieces; the player heard ${told.join(" ").slice(0, 200)}`);
  must(new Set(spoken.map((x) => x.text.length)).size === 1 && /^[0-9a-f]+$/.test(spoken.map((x) => x.text).join("")),
    "Everything on the lines after the login was sealed, and had one and the same size", `${of("player")} pieces from players and ${of("machine")} from the machine, each ${spoken[0].text.length} characters`);
  const open = new WebSocket(`ws://localhost:8790/apps/auction/sessions/${bids.id}/ws`);
  const unsealed = await new Promise<string>((done) => {
    let last = "";
    open.onmessage = (m) => ((last = String(m.data)), last.includes("challenge") && open.send(JSON.stringify({ type: "auth", address: one.address, signature: "" })));
    open.onclose = () => done(last);
  });
  must(unsealed.includes("sealed lines only"), "A player's program that brings no key for its line is refused, and told why", unsealed);

  // not `sh`: the way to the machine runs in this very program
  const tries = await new Promise<{ code: number | null; all: string }>((done) => {
    const p = spawn("node_modules/.bin/tsx", ["scripts/promises.ts", "--server", server.url], { cwd: ROOT, env: { ...process.env, LATHRA_NET: `${WORK}/network.json` } });
    let all = "";
    for (const out of [p.stdout, p.stderr]) out.on("data", (d) => (all += d));
    p.on("close", (code) => done({ code, all }));
  });
  must(tries.code === 0 && /ok .*The secure machine passes the check/.test(tries.all), "`pnpm promises` finds the machine, checks its proof, and finds every promise kept there", tries.all);

  // somebody on the way with a key of their own, who could then read everything
  const mine = randomBytes(32).toString("hex");
  way.lie = (t) => t.replaceAll(att.orderKey, mine);
  const swapped = await refused(connect(Keypair.random(), { server: way.url, net }));
  must(swapped.includes("its keys are not the ones in its quote"), "Somebody on the way puts in a key of their own: refused in the player's own program, before anything is sealed", swapped);
  const own = Buffer.concat([Buffer.from(bound.reportData, "hex").subarray(0, 32), orderKeyBinding(hexToBytes(mine))]);
  const forged = Buffer.from(await quoteFrom(sock.seeded, own)).toString("hex");
  way.lie = (t) => t.replaceAll(att.orderKey, mine).replaceAll(att.quote, forged);
  const another = await refused(connect(Keypair.random(), { server: way.url, net }));
  must(another.includes("another quote than the one Stellar checked"), "They also bring a quote over that key, signed as well as ours: refused, it is not the one on Stellar", another);
  const safe = await player();
  must(!safe.machine && safe.server === server.url, "Through the public server, such a player simply plays on the public server, and is told what that means", safe.warning);
  way.lie = null;

  const page = await Players.open(server.url, PAGE);
  const desk = await page.at("/trade", true), since = Date.now() / 1000 - 10;
  await desk.getByText("A rehearsal, without a secure machine.").waitFor();
  await desk.getByRole("button", { name: "Start a round" }).and(desk.locator(":not([disabled])")).click();
  await desk.locator(".tk4 .go:not([disabled])").waitFor({ timeout: 240_000 });
  await desk.locator(".tk4 .side").getByText("Long", { exact: true }).click();
  await desk.locator(".tk4 .go").click();
  await desk.locator(".own5 .long").waitFor({ timeout: 600_000 }); // the player's own numbers, after a match on encrypted accounts, on one core
  proven("The trading page at the machine: a round against its bot, an order sealed in Chrome and matched", await look(desk, "trade-1-running"));
  await desk.getByRole("button", { name: "Cash out", exact: true }).click();
  await desk.getByRole("link", { name: "Paid on Stellar" }).waitFor({ timeout: 600_000 });
  const cashed = await look(desk, "trade-2-paid");
  const paid = (await hub.listSessions(5)).find((x) => x.status === "settled" && x.oracle && x.openedAt > since);
  must(paid, "and paid out by the machine's contract", `${cashed}; session ${paid?.id}`);

  part("The machine ends while people play");
  const doomed = await openRound(net, seq, 1200); // it takes no orders in the last 10 minutes
  const before = await until("trading in the second round", async () => {
    const m = await seq.market(doomed.market);
    return m.phase === "trading" && m;
  }, 330);
  proven("A round of perps is in the middle of trading", `phase: ${before.phase}`);
  /** A session at the page against a friend who pays in and then says nothing, so that it is still on when the machine ends. */
  const sits = async (app: "auction" | "rps", wide: boolean) => {
    const p = await page.at(`/demos/${app}`, wide);
    await p.getByText("A friend", { exact: true }).click();
    const first = await look(p, `${app}-1-before`);
    must(first.includes("Not attested") && !first.includes("Attested"), `The page before a move at the ${app}: a rehearsal's machine is not called attested`, first);
    await p.getByRole("button", { name: app === "auction" ? "Seal my bid" : "Rock" }).click();
    await p.waitForURL(/\/demos\/\w+\/[0-9a-f]{16}$/);
    const friend = await player();
    const s = await friend.open(p.url().split("/").at(-1)!);
    await s.deposit();
    await p.getByText(app === "auction" ? "All bids are in" : "Your friend is choosing").waitFor(); // on this network without a proof, the auction's page says so as soon as the stakes are
    must(friend.machine, `The page's ${app} runs at the machine, and waits for the friend`, await look(p, `${app}-2-running`));
    return { app, p, s, friend };
  };
  const tables = [await sits("auction", true), await sits("rps", false)];
  end("rehearsal");
  const gone = Date.now();
  const next = await player();
  must(!next.machine && next.server === server.url, "The machine is gone. The next player lands on the public server at once", `${((Date.now() - gone) / 1000).toFixed(1)} s; ${next.warning}`);
  await until("the public server to notice", async () => !(await venue()).machine, 60);
  proven("The public server has noticed too", `${((Date.now() - gone) / 1000).toFixed(0)} s after the end; ${server.said.trim().split("\n").filter((l) => l.includes(" machine: ")).at(-1)}`);
  const newcomer = await page.at("/demos/rps", false);
  await newcomer.getByRole("button", { name: "Paper" }).click();
  await newcomer.getByText("1 payout").waitFor();
  const paidHere = await look(newcomer, "newcomer-after-the-end");
  const last = (await (await SessionHub.connect({ ...net, sessionHub: net.practiceHub })).listSessions(5)).find((x) => x.status === "settled");
  must(last, "Somebody new at the page plays a whole game there, without doing anything about it", `${paidHere}; session ${last?.id} on the practice contract`);
  for (const { app, p } of tables) {
    await p.getByText("The server went quiet").first().waitFor();
    must(true, `A player who was in the ${app} is told that the server went quiet, and when their stake comes back`, await look(p, `${app}-3-machine-gone`));
  }

  // a new machine from the same image: nobody runs a step for it
  start({ LATHRA_KEYS_SECS: "240" });
  const second = await until("the new start beside the public server", async () => {
    const [x, v] = await Promise.all([seq.status(), venue()]);
    return x.ready && x.enclaveKey !== s.enclaveKey && v.machine ? x : null;
  }, 300);
  must(second.orderKey !== s.orderKey && (await player()).machine, "The machine starts again: new keys, registered by the public server itself, and players go there again", server.said.split("\n").filter((l) => l.includes("its new key")).at(-1));
  for (const { app, p } of tables) {
    await p.getByText("It stopped", { exact: true }).waitFor();
    must(true, `The page of the ${app} says that it stopped: the new start knows nothing of it`, await look(p, `${app}-4-stopped`));
  }
  const third = await until("the machine's own new start", async () => {
    const [x, v] = await Promise.all([seq.status(), venue()]);
    return x.ready && x.enclaveKey !== second.enclaveKey && v.machine ? x : null;
  }, 600);
  // it is away for less than a second, so the public server has to see the new key first: until then a player's check fails, and they play there
  await until("a player at the machine with its new keys", async () => (await player()).machine, 90);
  must(third, "When its keys get old it starts again by itself, at a moment when nobody plays (here after 4 minutes; as it ships after 6 of the 7 days)", `${s.enclaveKey!.slice(0, 16)}…, ${second.enclaveKey!.slice(0, 16)}…, ${third.enclaveKey!.slice(0, 16)}…`);
  const [most, now] = server.megabytes().map((n) => n.toFixed(0));
  proven("What the public server's own program needed for both of its gates and eight bots", `${most} MB at most, ${now} MB now; the container has 256 MB`);

  const soon = phala("refund", env, String(doomed.id));
  must(soon.code !== 0 && soon.all.includes("Not yet"), "The deposits cannot be taken back while a session's time runs", said(soon));
  const left = phala("status", env);
  must(left.code === 0 && left.all.includes(`refund ${doomed.id}`), "phala.sh status names what was lost and how the deposits go back", said({ all: left.all }));
  await meanwhile();

  part("The stakes of those who played");
  for (const { app, p, s: seat, friend } of tables) {
    await p.getByText(app === "auction" ? "Everybody got their money back" : "Sent back").waitFor({ timeout: 900_000 });
    const chain = await hub.getSession(seat.number);
    must(chain.status === "refunded", `The page of the ${app} gave both stakes back by itself, when the time was over`, `${await look(p, `${app}-5-refunded`)}; on Stellar: ${chain.status}`);
    const back = await seat.settle();
    must(back.refunded && back.you === seat.state.stake, `and the friend's program says the same`, `${back.you} XLM to ${friend.address.slice(0, 8)}…, ${back.txHash}`);
  }
  await page.close();
  const timeout = (await hub.getSession(doomed.id)).timeoutAt * 1000;
  await sleep(Math.max(0, timeout - Date.now() + 4000));
  const back = phala("refund", env, String(doomed.id));
  must(back.code === 0, "Perps: when the time is over, anyone returns the deposits", said(back));
  const after = await Promise.all(doomed.players.map((p) => balance(net, p.publicKey())));
  must(after.every((v, i) => v === doomed.before[i]), "and each trader has exactly the deposit back", after.map((v) => `${Number(v) / 1e7} XLM`).join(", "));
  way.close();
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

// ------------------------------------------------------------ the image registry

async function registry() {
  part("The registry");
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
  await privatePath(sock, registry);
}

let failed: Error | null = null;
try {
  await main();
} catch (e) {
  failed = e as Error;
  console.error(`\n${clock()}  FAILED\n${failed.stack}`);
  for (const l of await lastLooks()) console.error(`\n--- a page at the end\n${l}`);
  for (const w of lastWords()) console.error(`\n--- last lines of a program beside\n${w}`);
  for (const c of containers) if (c !== "stellar" && c !== "registry") console.error(`\n--- last lines of ${c}\n${logs(c).slice(-3000)}`);
} finally {
  stopBeside();
  for (const c of [...containers]) end(c);
  for (const p of simulators) p.kill();
}
const summary = [`## Rehearsal ${failed ? "FAILED" : "passed"}`, "", "Nothing here is attested: there is no secure machine in this run.", ...rows, ...(failed ? ["", "```", failed.message.slice(0, 3000), "```"] : [])].join("\n");
writeFileSync(`${WORK}/summary.md`, summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
process.exit(failed ? 1 : 0);
