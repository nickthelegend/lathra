/**
 * Several people at the same time, each in a browser of their own with a new wallet, on real testnet:
 *
 *   ann, bob    play a round each, at the same moment, on a wide screen and on a phone
 *   rita        reloads the page once in every phase of hers
 *   lee         leaves in the middle, with an open position
 *   moe         leaves before paying in, so the round never starts
 *   zoe         locks the phone for 100 s in the middle: the round goes on
 *   kim         has no network for two minutes: the page gives the round up, and takes it back when the network is there again
 *   ned         has a line that is dead without the browser knowing, sends an order into it and cashes out into the next
 *   pia         sends an order and cashes out, and both arrive, but the answers do not
 *   fay, gil    play each other by invite link; neither can read the other's order
 *
 *   BASE=http://localhost:5180 pnpm tsx scripts/strangers.ts [ann bob rita lee moe zoe kim ned pia fay]     needs Google Chrome
 *
 * SHOTS (a folder for screenshots), CHROME (path of another Chrome), PAGE (a folder with a built page: it is shown at BASE without
 * being there, to try a public server before its page is public: deploy/practice/page.sh --check)
 */
import { existsSync, mkdirSync, statSync } from "node:fs";
import { chromium, type Page, type WebSocketRoute } from "playwright-core";
import { SessionHub, TESTNET, practiceNet } from "../packages/sdk/src/index.js";

const BASE = process.env.BASE ?? "http://localhost:5180";
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const asked = process.argv.slice(2);
const start = Date.now();
const say = (who: string, what: string) => console.log(`${((Date.now() - start) / 1000).toFixed(1).padStart(6)} s  ${who.padEnd(5)} ${what}`);
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
const hub = await SessionHub.connect(practiceNet(TESTNET));

interface Person { name: string; page: Page; errors: string[]; market?: string; api?: string; address: string }
async function visit(name: string, phone = false, path = "/trade"): Promise<Person> {
  const c = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: phone, hasTouch: phone });
  if (process.env.PAGE) {
    await c.route(`${BASE}/**`, (r) => {
      const file = process.env.PAGE + new URL(r.request().url()).pathname;
      return r.fulfill({ path: existsSync(file) && statSync(file).isFile() ? file : `${process.env.PAGE}/index.html` });
    });
  }
  const page = await c.newPage();
  const p: Person = { name, page, errors: [], address: "" };
  page.on("pageerror", (e) => p.errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && p.errors.push(`${m.text()} ${m.location().url}`));
  page.on("request", (r) => {
    const m = /^(https?:\/\/[^/]+)\/markets\/([0-9a-f]{16})/.exec(r.url());
    if (m) [p.api, p.market] = [m[1], m[2]];
  });
  await page.goto(BASE + path, { waitUntil: "domcontentloaded" });
  return p;
}
interface Seen { phase: string; say: string; oops: string; held: boolean; paid: string; on: string[] }
/** What is on the screen; null between two pages. As text, because tsx adds helpers to functions that a page does not have. */
const see = (page: Page): Promise<Seen | null> => page.evaluate<Seen>(`(() => {
  const t = (s) => (document.querySelector(s)?.innerText ?? "").replace(/\\s+/g, " ").trim();
  const on = [...document.querySelectorAll("button:not([disabled])")].map((b) => b.innerText.trim());
  return { phase: document.querySelector("main.tr")?.dataset.phase ?? "", say: t(".tr-front .say"), oops: t(".oops span"), held: /Entry/.test(t(".pos4")), paid: t(".paid-n"), on };
})()`).catch(() => null);
const shot = (p: Person, what: string) => SHOTS && p.page.screenshot({ path: `${SHOTS}/${p.name}-${what}.png` });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Plays until paid, by pressing what the screen offers. `reload`: once in every phase. `until`: stops there. */
async function play(p: Person, o: { reload?: boolean; until?: "opened" | "held"; start?: () => Promise<void>; side?: "Long" | "Short"; mayOrder?: () => boolean; mayLeave?: () => boolean } = {}) {
  const { page } = p;
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 5000 }).catch(() => undefined);
  const done = new Set<string>();
  let ordered = 0, last = "", idleSince = 0, started = Date.now();
  for (;;) {
    if (Date.now() - started > 420_000) throw new Error(`${p.name} was not paid after 7 minutes; last seen: ${last}`);
    const s = await see(page);
    if (!s) {
      await wait(120);
      continue;
    }
    const at = s.phase === "trading" ? (s.held ? "trading, with a position" : "trading") : [s.phase, s.say].filter(Boolean).join(": ");
    if (at !== last) say(p.name, `${at}${s.oops ? ` [${s.oops}]` : ""}`);
    if (at !== last) idleSince = Date.now();
    last = at;
    if (o.reload && s.phase && !done.has(at) && s.phase !== "idle") {
      done.add(at);
      if (s.phase === "paid") await wait(1500);
      say(p.name, `  reloads there`);
      await page.reload({ waitUntil: "domcontentloaded" });
      idleSince = Date.now();
      last = "";
      continue;
    }
    if (o.until === "opened" && s.phase === "starting" && s.say.startsWith("Depositing")) return;
    if (s.phase === "paid") {
      await wait(1500);
      await shot(p, "paid");
      const link = await page.getByRole("link", { name: "On chain" }).getAttribute("href");
      const id = link!.split("/").at(-1)!;
      const x = await hub.getSession(BigInt(id));
      say(p.name, `PAID ${(await see(page))!.paid}, session ${id} on chain: ${x.status}, ${x.payouts.map((v) => (Number(v) / 1e7).toFixed(2)).join(" / ")}`);
      if (x.status !== "settled" || !x.players.includes(await address(p))) throw new Error(`${p.name}: that is not a settled round of theirs`);
      return id;
    }
    if (s.phase === "idle" || s.phase === "lost") {
      if (Date.now() - idleSince < (o.reload ? 4000 : 0)) { /* the page is still finding out about an earlier round */ }
      else if (s.on.includes("Back to it")) await click("Back to it");
      else if (s.phase === "lost") throw new Error(`${p.name}: "${s.say}"`);
      else if (o.start) await o.start();
      else if (s.on.includes("Start a round")) await click("Start a round"), await wait(300);
    } else if (s.phase === "join" && s.on.includes("Join with 100 USDC")) await click("Join with 100 USDC"), await wait(300);
    else if (s.phase === "trading") {
      if (s.held && o.until === "held") return;
      if (s.held) { if (!(o.mayLeave?.() ?? true)) { /* the other one has to wait */ } else if (!o.reload || done.has("trading, with a position")) await shot(p, "trading"), await click("Cash out"), await wait(500); }
      else if (Date.now() - ordered > 25_000 && (o.mayOrder?.() ?? true)) {
        ordered = Date.now();
        const side = o.side ?? "Long";
        // on a phone the ticket opens from the bar at the bottom
        if (!(await page.locator(".tk4 .go").isVisible().catch(() => false))) await click(side);
        else await page.locator(".tk4 .side").getByText(side, { exact: true }).click().catch(() => undefined);
        await page.locator(".tk4 .go:not([disabled])").click({ timeout: 5000 }).catch(() => (ordered = 0));
      }
    }
    await wait(120);
  }
}
const address = async (p: Person) => (p.address ||= await p.page.evaluate<string>(`document.querySelector(".wallet4")?.href.split("/").at(-1) ?? localStorage.getItem("lathra.funded") ?? ""`));

/** Closes the page for good and waits until the round is over on Stellar without them. */
async function ends(p: Person, as: "settled" | "refunded") {
  const { market, api, name } = p;
  await p.page.context().close();
  for (;;) {
    const m = await (await fetch(`${api}/markets/${market}`, { headers: { origin: BASE } })).json() as { sessionId: string };
    const x = await hub.getSession(BigInt(m.sessionId));
    if (x.status !== "open") {
      say(name, `their round is over without them, session ${m.sessionId}: ${x.status}, paid in ${x.deposited.join(" / ")}, paid out ${x.payouts.map((v) => (Number(v) / 1e7).toFixed(2)).join(" / ")}`);
      if (x.status !== as) throw new Error(`${name}'s round is ${x.status}, not ${as}`);
      return p;
    }
    await wait(10_000);
  }
}

/** Lets the test cut this page's line to the venue, as a phone does when it is locked. A new line takes 1.5 s, as from far away. */
async function line(p: Person) {
  let cut = false, first = true;
  const dead = new Set<WebSocketRoute>(), deaf = new Set<WebSocketRoute>();
  const sockets = new Set<WebSocketRoute>();
  await p.page.route(/\/(status|markets(\/[0-9a-f]{16}(\/\w+)?)?)$/, (r) => (cut ? r.abort("internetdisconnected") : r.fallback()));
  await p.page.routeWebSocket(/\/markets\/[0-9a-f]{16}\/ws$/, async (s) => {
    if (cut) return void s.close();
    if (!first) await wait(1500);
    first = false;
    const venue = s.connectToServer();
    s.onMessage((m) => void (dead.has(s) || venue.send(m)));
    venue.onMessage((m) => void (dead.has(s) || deaf.has(s) || s.send(m)));
    sockets.add(s);
  });
  await p.page.reload({ waitUntil: "domcontentloaded" }); // a page keeps the sockets it had before
  return {
    cut: async () => {
      cut = true;
      for (const s of sockets) await s.close();
      sockets.clear();
    },
    mend: () => void (cut = false),
    /** nothing gets through any more, and nobody tells the browser */
    die: () => sockets.forEach((s) => dead.add(s)),
    /** what the page sends arrives, the answers do not */
    deafen: () => sockets.forEach((s) => deaf.add(s)),
  };
}

const people: Record<string, () => Promise<unknown>> = {
  ann: async () => {
    const p = await visit("ann");
    await play(p);
    return p;
  },
  bob: async () => {
    const p = await visit("bob", true);
    await play(p, { side: "Short" });
    return p;
  },
  rita: async () => {
    const p = await visit("rita");
    await play(p, { reload: true });
    return p;
  },
  lee: async () => {
    const p = await visit("lee");
    await play(p, { until: "held" });
    say("lee", "leaves, with an open position");
    return ends(p, "settled");
  },
  moe: async () => {
    const p = await visit("moe", true);
    await play(p, { until: "opened" });
    say("moe", "leaves before paying in");
    return ends(p, "refunded");
  },
  zoe: async () => {
    const p = await visit("zoe", true);
    const net = await line(p);
    await play(p, { until: "held" });
    // A stop in the debugger holds everything on the page while the clock goes on. Chrome does not freeze a page that is in view.
    const phone = await p.page.context().newCDPSession(p.page);
    await phone.send("Debugger.enable");
    say("zoe", "locks the phone");
    await p.page.evaluate("ticks = 0; setInterval(() => ticks++, 100)");
    const before = (await p.page.evaluate("ticks")) as number;
    const held = new Promise((r) => phone.once("Debugger.paused", r));
    void phone.send("Runtime.evaluate", { expression: "debugger; document.dispatchEvent(new Event('visibilitychange'))" }).catch(() => undefined);
    await held;
    void net.cut(); // the page hears of it when it wakes up
    await wait(100_000);
    net.mend();
    say("zoe", "unlocks it");
    await phone.send("Debugger.resume");
    const ran = ((await p.page.evaluate("ticks")) as number) - before;
    if (ran > 20) throw new Error(`the page was not asleep: it ran ${ran / 10} s of the 100`);
    await play(p);
    return { ...p, errors: [] }; // the browser itself reports each request that found no network
  },
  kim: async () => {
    const p = await visit("kim");
    const net = await line(p);
    await play(p, { until: "held" });
    say("kim", "has no network");
    await net.cut();
    const cut = Date.now();
    await p.page.getByText("Connection lost. Trying again.").waitFor({ timeout: 30_000 });
    await p.page.getByRole("button", { name: "Close", exact: true }).click();
    await p.page.getByText("Nothing was sent").waitFor({ timeout: 2000 });
    await shot(p, "no-network");
    await p.page.getByText("Your round stopped.").waitFor({ timeout: 180_000 });
    const after = (Date.now() - cut) / 1000;
    say("kim", `the page gave the round up after ${after.toFixed(0)} s`);
    if (after < 90) throw new Error("that was too early");
    net.mend();
    await p.page.evaluate(`window.dispatchEvent(new Event("online"))`);
    say("kim", "has network again");
    await p.page.locator(".pos4", { hasText: "Entry" }).waitFor({ timeout: 20_000 });
    await play(p);
    return { ...p, errors: [] };
  },
  ned: async () => {
    const p = await visit("ned", true);
    const net = await line(p);
    await play(p, { until: "held" });
    say("ned", "has a line on which nothing gets through, and closes the position into it");
    net.die();
    await p.page.getByRole("button", { name: "Close", exact: true }).click();
    await p.page.getByText("Your order has not arrived.").waitFor({ timeout: 45_000 });
    say("ned", "reads that the order has not arrived");
    await shot(p, "not-arrived");
    if (!(await p.page.getByRole("button", { name: "Close", exact: true }).isVisible())) throw new Error("the position is gone");
    say("ned", "cashes out into another one");
    net.die();
    await play(p);
    return p;
  },
  pia: async () => {
    const p = await visit("pia", true);
    const net = await line(p);
    await play(p, { until: "held" });
    say("pia", "hears no answers any more, and closes the position");
    net.deafen();
    await p.page.getByRole("button", { name: "Close", exact: true }).click();
    let claimed = false;
    void p.page.getByText(/has not arrived|Nothing was sent/).waitFor({ timeout: 45_000 }).then(() => (claimed = true), () => undefined);
    await p.page.locator(".pos4:not(:has-text('Entry'))").waitFor({ timeout: 45_000 });
    await wait(3000);
    if (claimed) throw new Error("the page said that an order did not arrive, and it did");
    say("pia", "sees the closed position, and cashes out without hearing the answer");
    net.deafen();
    await p.page.getByRole("button", { name: "Cash out", exact: true }).click();
    await play(p);
    return p;
  },
  fay: async () => {
    const [fay, gil] = await Promise.all([visit("fay"), visit("gil", true)]);
    await gil.page.locator(".wallet4").waitFor();
    const friend = await address(gil);
    let invited = false;
    const both = play(fay, {
      side: "Long",
      start: async () => {
        await fay.page.getByRole("button", { name: "Play a friend" }).click({ timeout: 5000 }).catch(() => undefined);
        await fay.page.getByLabel("Friend's address").fill(friend).catch(() => undefined);
        await fay.page.getByRole("button", { name: "Invite" }).and(fay.page.locator(":not([disabled])")).click({ timeout: 8000 }).catch(() => undefined);
        await wait(500);
      },
    });
    const other = (async () => {
      while (!/\/trade\/[0-9a-f]{16}/.test(fay.page.url())) await wait(300);
      invited = true;
      say("gil", "opens the invite link");
      await gil.page.goto(fay.page.url(), { waitUntil: "domcontentloaded" });
      // Fay's order waits for a counterpart; Gil peeks before answering it
      let peeked = false;
      const peek = (async () => {
        await gil.page.locator(".book4").waitFor({ timeout: 240_000 });
        await gil.page.getByRole("button", { name: "Peek" }).click();
        const them = gil.page.locator(".bk-seen li", { hasText: "Them" }).first();
        await them.waitFor({ timeout: 90_000 });
        const row = (await them.innerText()).replace(/\s+/g, " ");
        say("gil", `peeks and sees "${row}"`);
        await shot(gil, "peek");
        if (!/^Them Operator only$/.test(row)) throw new Error("Gil could read Fay's order");
        peeked = true;
      })();
      // Gil does not cash out before Fay has read when she is paid without him
      let told = false;
      const patience = fay.page.getByText(/^Paid when the round ends, in \d+:\d\d$/).waitFor({ timeout: 300_000 }).then(async () => {
        say("fay", `reads "${await fay.page.locator(".tr-front .say").innerText()}"`);
        await shot(fay, "without-gil");
        await fay.page.setViewportSize({ width: 390, height: 844 });
        await shot(fay, "without-gil-390");
        await fay.page.setViewportSize({ width: 1440, height: 900 });
        told = true;
      });
      await Promise.all([peek, patience, play(gil, { side: "Short", mayOrder: () => peeked, mayLeave: () => told })]);
    })();
    await Promise.all([both, other]);
    if (!invited) throw new Error("no invite");
    return fay;
  },
};

const who = asked.length ? asked : Object.keys(people);
const unknown = who.filter((n) => !Object.hasOwn(people, n));
if (unknown.length) {
  console.error(`Nobody here is called ${unknown.join(" or ")}. There are: ${Object.keys(people).join(" ")} (gil comes with fay)`);
  process.exit(2);
}
const results = await Promise.allSettled(who.map((n) => people[n]()));
let bad = 0;
results.forEach((r, i) => {
  if (r.status === "rejected") bad++, say(who[i], `FAIL ${(r.reason as Error).message.split("\n")[0]}`);
  else if ((r.value as Person).errors.length) say(who[i], `errors in the console: ${[...new Set((r.value as Person).errors)].join(" | ")}`);
});
const markets = results.flatMap((r) => (r.status === "fulfilled" ? [(r.value as Person).market] : []));
if (new Set(markets).size !== markets.length) bad++, say("all", "FAIL two people were in the same round");
await browser.close();
console.log(bad ? `${bad} of ${who.length} went wrong` : `All ${who.length} went well.`);
process.exit(bad ? 1 : 0);
