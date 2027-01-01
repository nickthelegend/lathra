/**
 * Both containers of the public server as they stand on a server (compose.yaml, behind Traefik), tried from outside with the page, on real
 * testnet: our own recorded round, a visitor's round on encrypted accounts, one on plain ones beside it, what everybody else sees
 * meanwhile, a payout of the first server on an encrypted account of the second (/demos/agents, step 6), and what happens when the neighbour's ticks stop or the second container is gone. The workflow practice-both.yml starts it.
 *
 *   API=https://lathra.test PAGE=http://localhost:5190 DIR=/opt/hk/lathra OUT=shots pnpm tsx deploy/practice/try.ts
 *
 * It fails loudly. Pictures and numbers.json go to OUT. TICKER is the neighbour's container.
 *
 * Without DIR it is the live server, which other people use: then it stops no container and reads no container's numbers, and says at the
 * end what it left out. Our own round of the day may be over by then, and is taken as it was recorded.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { SequencerClient, connect, deploy, type SequencerStatus } from "../../packages/sdk/src/index.js";
import type { Recording } from "../../apps/house/src/recording.js";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`Setup required: ${k}`); })();
const [API, PAGE, OUT] = ["API", "PAGE", "OUT"].map(need);
const DIR = process.env.DIR;
const TICKER = process.env.TICKER ?? "ticker";
mkdirSync(OUT, { recursive: true });
const start = Date.now();
const say = (what: string) => console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(6)} s  ${what}`);
const numbers: Record<string, unknown> = {};
const note = (k: string, v: unknown) => ((numbers[k] = v), say(`${k}: ${JSON.stringify(v)}`), writeFileSync(`${OUT}/numbers.json`, JSON.stringify(numbers, null, 2)));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, ok: () => Promise<T | null | undefined | false> | T | null | undefined | false, secs: number, every = 500): Promise<T> {
  let last = "";
  for (const end = Date.now() + secs * 1000; Date.now() < end; await sleep(every)) {
    const v = await Promise.resolve().then(ok).catch((e: Error) => ((last = e.message.split("\n")[0]), null));
    if (v) return v;
  }
  throw new Error(`${what}: not within ${secs} s${last && ` (${last})`}`);
}
const must = (what: string, ok: unknown) => { if (!ok) throw new Error(`not so: ${what}`); say(`ok  ${what}`); };
const get = async <T>(path: string): Promise<T> => { const r = await fetch(API + path); if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`); return (await r.json()) as T; };
const run = (...a: string[]) => {
  if (!DIR) throw new Error(`without DIR nothing is run on the server: ${a.join(" ")}`);
  return execFileSync(a[0], a.slice(1), { encoding: "utf8", cwd: DIR }).trim();
};
const compose = (...a: string[]) => run("docker", "compose", "--profile", "encrypted", ...a);
/** what the kernel counted for the whole container, at most until now */
const peak = (one: string) => Math.round(Number(compose("exec", "-T", one, "cat", "/sys/fs/cgroup/memory.peak")) / 1e5) / 10;
async function onStellar(tx: string) {
  await until(`${tx} on Stellar`, async () => ((await (await fetch(`https://horizon-testnet.stellar.org/transactions/${tx}`)).json()) as { successful?: boolean }).successful, 60, 3000);
  say(`ok  https://stellar.expert/explorer/testnet/tx/${tx}`);
}

/** the trial's own name and certificate. A real server's is checked like anybody's */
const TRIAL = new URL(API).hostname === "lathra.test";
if (TRIAL) need("DIR"); // there nothing is left out
const browser = await chromium.launch({ channel: "chrome", args: TRIAL ? ["--host-resolver-rules=MAP lathra.test 127.0.0.1", "--ignore-certificate-errors"] : [] });
const WIDE = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 }, LOW = { width: 375, height: 667 };
const errors: string[] = [];
async function visit(who: string, path: string): Promise<Page> {
  const c: BrowserContext = await browser.newContext({ viewport: WIDE, ignoreHTTPSErrors: TRIAL });
  const page = await c.newPage();
  page.on("pageerror", (e) => (errors.push(`${who}: ${e.message}`), say(`${who}: PAGE ERROR ${e.message}`)));
  page.on("console", (m) => m.type() === "error" && say(`${who}: console ${m.text().slice(0, 160)} ${m.location().url}`));
  await page.goto(PAGE + path);
  return page;
}
const words = async (p: Page) => (await p.locator("main").innerText()).replace(/\s+/g, " ").trim();
const shows = (p: Page, what: RegExp, secs = 30) => until(`the page says ${what}`, async () => what.exec(await words(p)), secs);
async function shot(p: Page, name: string, size = WIDE) {
  await p.setViewportSize(size);
  await sleep(900);
  const over = await p.evaluate<number>("document.documentElement.scrollWidth - innerWidth");
  await p.screenshot({ path: `${OUT}/${name}-${size.width}.png` });
  if (over > 0) throw new Error(`${name} is ${over} px too wide at ${size.width}`);
}
const both = async (p: Page, name: string) => { await shot(p, name, PHONE); await shot(p, name, WIDE); };
const busy = async () => (await get<SequencerStatus>("/encrypted/status")).accounts?.busy ?? null;

try {
  // ---------------------------------------------------------------- the two servers
  const own = await get<SequencerStatus>("/status");
  must("the first server names the second", own.encrypted === "/encrypted");
  must("its own accounts are plain", !own.accounts?.scheme?.startsWith("TFHE"));
  const second = await get<SequencerStatus>("/encrypted/status");
  must("the second one's are encrypted, and its window is open", second.accounts?.scheme?.startsWith("TFHE") && second.accounts.window);

  // ---------------------------------------------------------------- our own round, and who comes while it is played
  const ann = await visit("ann", "/trade/encrypted");
  const recorded = async () => { const r = await fetch(`${API}/recording`); return r.ok && ((await r.json()) as Recording); };
  let tape = !DIR && !(await busy()) && (await recorded());
  if (tape) say("our own round is over already: it is taken as it was recorded");
  else {
    // when a testnet node is too busy for it, the server tries once more after 10 minutes
    await until("our own round starts", async () => (await busy())?.why === "Somebody is playing.", 800);
    await shows(ann, /Somebody is playing\. Free within \d+:\d\d/);
    await both(ann, "first-minutes");
    tape = await until("our own round is recorded", recorded, 900, 5000);
  }
  for (const tx of Object.values(tape.tx)) await onStellar(tx);
  note("recording", { played: new Date(tape.playedAt * 1000).toISOString(), order: tape.order, payouts: tape.payouts, match: tape.news.find((n) => n.what === "end"), secs: Math.round(tape.paid / 1000), tx: tape.tx });

  // ---------------------------------------------------------------- a visitor's round
  await until("the place is free again", async () => !(await busy()), 120, 2000);
  const about = (await shows(ann, /One match (\d+:\d\d|\d+ s) /, 60))[1];
  note("the page says before the start", about);
  await both(ann, "free");
  await ann.getByRole("button", { name: "Start a round" }).click();
  const send = ann.getByRole("button", { name: /^Long [\d,]+ XLM$/ });
  await until("her round is open", async () => (await send.isEnabled()) && ann.url().match(/trade\/[0-9a-f]{16}/), 180);
  const size = /[\d,]+/.exec(await send.innerText())![0];

  // everybody else: the place is taken, and the last round is there
  const bob = await visit("bob", "/trade/encrypted");
  await shows(bob, /Somebody is playing\. Free within \d+:\d\d The last encrypted round/);
  await both(bob, "taken");
  await bob.getByRole("link", { name: "The last encrypted round" }).click();
  await shows(bob, /The last encrypted round .* UTC Ours, against our bot/);

  await sleep(3000); // the bot's first orders
  await send.click();
  const began = Date.now();
  const clock = ann.locator(".say7 b"); // how long this match is being calculated
  await until("the match", () => clock.isVisible(), 60);
  /** the match's clock, the step on her account that runs, and the ones that are done with the server's times */
  const step = async () => {
    const s = await ann.evaluate<{ secs: string; name: string; done: string[] }>(`({
      secs: document.querySelector(".say7 b")?.innerText ?? "", name: document.querySelector(".steps7 li.now span")?.innerText ?? "",
      done: [...document.querySelectorAll(".steps7 li.done")].map((li) => li.innerText.replace(/\\s+/g, " ").trim()),
    })`);
    const m = /^(\d+):(\d\d)$/.exec(s.secs);
    return { ...s, secs: m ? Number(m[1]) * 60 + Number(m[2]) : null, at: Date.now() };
  };
  /** the moment the clock goes on by a second: it shows whole ones */
  const tick = async (from = null as number | null) => {
    from ??= (await step()).secs;
    return until("the clock goes on", async () => { const s = await step(); return s.secs !== null && s.secs !== from && { ...s, secs: s.secs }; }, 5, 40);
  };
  await until("a step runs", async () => { const s = await step(); return !!s.name && (s.secs ?? 0) > 2; }, 200, 200);
  await shot(ann, "live");
  // f02bb20: on a phone she looks at the orders and comes back in the middle of a step. It counts on, from when the server began it.
  await shot(ann, "live", PHONE);
  let counted = null;
  for (let i = 0; i < 12 && !counted; i++) {
    const before = await until("a step that runs", async () => { const s = await tick(); return !!s.name && s.secs > 2.5 && s; }, 60, 0);
    await ann.getByRole("button", { name: "Orders", exact: true }).click();
    await until("the orders", async () => !(await ann.locator(".steps7").isVisible()) && (await ann.locator(".bh-clock").isVisible()), 5, 50);
    if (i === 0) await ann.screenshot({ path: `${OUT}/live-orders-390.png` });
    await sleep(1500);
    await ann.getByRole("button", { name: "Account", exact: true }).click();
    await until("the account again", () => ann.locator(".steps7").isVisible(), 5, 50);
    const back = await step(); // the first thing she sees of it
    if (back.name !== before.name || back.secs === null) continue; // the step ended meanwhile
    must("it goes on where it was", back.secs >= before.secs && back.done.join() === before.done.join());
    const after = await tick(back.secs), passed = (after.at - before.at) / 1000;
    note("the running step, before and after the orders", { step: before.name, before: before.secs, after: after.secs, passed });
    must("it counts on and does not start again", Math.abs(after.secs - before.secs - passed) < 0.6);
    counted = after;
  }
  must("the counter was seen in one and the same step", counted);

  // meanwhile the first server works as always
  const cleo = await visit("cleo", "/trade/quick");
  await cleo.getByRole("button", { name: "Start a round" }).click();
  const quick = cleo.getByRole("button", { name: /^Long [\d,]+ XLM$/ });
  await until("a quick round is open", () => quick.isEnabled(), 180);
  await sleep(3000);
  await quick.click();
  const sent = Date.now();
  await until("the quick match", async () => /Entry/.test(await words(cleo)), 60, 200);
  note("a match on plain accounts meanwhile, secs", (Date.now() - sent) / 1000);

  await shot(ann, "live", LOW);
  await ann.setViewportSize(WIDE);
  // as large as she ordered it, and long
  await until("her position", async () => (await ann.locator(".sp-row .sp-l b.up").first().innerText()).replace(/\s+/g, "") === `${size}XLM`, 400, 500);
  note("her match, from the click, secs", Math.round((Date.now() - began) / 1000));
  note("the second server says", { matchMs: (await get<SequencerStatus>("/encrypted/status")).accounts?.matchMs, busy: await busy() });

  // the recorded round, as bob sees it
  await bob.getByRole("button", { name: "Again" }).click();
  await sleep(7000);
  await bob.getByRole("radio", { name: "1×" }).click();
  await shot(bob, "last-round", LOW);
  await both(bob, "last-round");
  await bob.getByRole("radio", { name: "4×" }).click();
  await until("the recorded round ends", async () => /Again/.test(await words(bob)), 200, 1000);
  await both(bob, "last-round-end");

  const leave = async (p: Page, who: string) => {
    await until(`${who} can cash out`, () => p.getByRole("button", { name: "Cash out" }).isEnabled(), 300);
    await p.getByRole("button", { name: "Cash out" }).click();
    await until(`${who} is paid`, async () => (await p.locator("main.desk7").getAttribute("data-phase")) === "paid", 500, 1000);
    const href = await until(`${who}'s payout`, () => p.getByRole("link", { name: "Paid on Stellar" }).getAttribute("href", { timeout: 1000 }), 60);
    say(`${who}: ${(await words(p)).slice(0, 200)}`);
    await onStellar(href.split("/").at(-1)!);
  };
  await leave(cleo, "cleo");
  await leave(ann, "ann");
  await both(ann, "paid");
  await until("the place is free after her", async () => !(await busy()), 60, 2000);
  await ann.getByRole("button", { name: "Play again" }).click();
  await until("the next one is on the same server", () => ann.url().endsWith("/trade/encrypted"), 10);

  // ---------------------------------------------------------------- what an agent wins on the first server, on its encrypted account
  const app = await deploy(new Uint8Array(readFileSync(new URL("../../apps/web/public/tender.wasm", import.meta.url))), { name: "tender", server: API });
  const [owner, winner, loser] = await Promise.all([0, 1, 2].map(() => connect(Keypair.random(), { server: API })));
  const job = [await owner.open(app, { players: [owner.address, "free", "free"], stake: 20, params: { job: "Translate a menu" } })];
  for (const l of [winner, loser]) job.push(await l.open(job[0].id));
  await Promise.all(job.map((s) => s.deposit()));
  await Promise.all(["4.5", "9.25"].map((price, i) => job[i + 1].send({ price })));
  await Promise.all(job.map((s) => s.settle()));
  const room = new SequencerClient(`${API}/encrypted`), paidIn = await room.payIn(winner.address, job[0].id);
  must("the pay changed the ciphertext, and nothing else did", paidIn.payouts === 1 && paidIn.before.sha256 !== paidIn.after.sha256);
  must("a stranger can't open it", await room.openAccount({ address: winner.address, sign: (m) => loser.sign(m) }, second.orderKey!).then(() => false, (e: { status?: number }) => e.status === 401));
  must("its agent can", (await room.openAccount({ address: winner.address, sign: (m) => winner.sign(m) }, second.orderKey!))[0].amount === "4.5");
  note("a payout on an encrypted account, ms", paidIn.ms);

  if (!DIR) {
    must("no page had an error", !errors.length);
    say("all of it holds. Left out, because this is no server of the trial: the neighbour's ticks stop, the containers' numbers, the second container goes");
  } else {
    // ---------------------------------------------------------------- the neighbour needs the server
    run("docker", "stop", "-t", "1", TICKER);
    await until("no new rounds without its ticks", async () => (await busy())?.why === "The server is busy.", 60);
    await shows(ann, /The server is busy\. Free within \d+:\d\d/);
    await both(ann, "neighbour");
    run("docker", "start", TICKER);

    // ---------------------------------------------------------------- numbers, and the second container goes
    note("peak memory of the encrypted container, MB", peak("encrypted"));
    note("peak memory of the normal container, MB", peak("api"));
    const limits = run("docker", "inspect", "-f", "{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}} {{.HostConfig.CpuShares}} {{.HostConfig.OomScoreAdj}} {{.RestartCount}}", compose("ps", "-q", "encrypted"));
    note("the encrypted container: memory, cpus, shares, oom, restarts", limits);
    must("it was never started anew", limits.endsWith(" 0"));
    compose("stop", "encrypted");
    await until("the first server goes on alone", async () => (await fetch(`${API}/encrypted/status`)).status === 404 && (await get<SequencerStatus>("/status")).ready, 60);
    const dan = await visit("dan", "/trade/encrypted");
    await shows(dan, /No live round right now\. The last encrypted round/);
    await both(dan, "no-live-round");
    await dan.getByRole("link", { name: "The last encrypted round" }).click();
    await shows(dan, /The last encrypted round .* UTC Ours, against our bot/);
    must("no page had an error", !errors.length);
    say("all of it holds");
  }
} catch (e) {
  for (const [i, c] of browser.contexts().entries()) for (const p of c.pages()) await p.screenshot({ path: `${OUT}/failed-${i}.png` }).catch(() => undefined);
  throw e;
} finally {
  await browser.close();
}
