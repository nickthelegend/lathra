/**
 * Several people at the same time, each in a browser of their own with a new wallet, on real testnet:
 *
 *   ann, bob    play a round each, at the same moment, on a wide screen and on a phone
 *   rita        reloads the page once in every phase of hers
 *   lee         leaves in the middle, with an open position
 *   moe         leaves before paying in, so the round never starts
 *   fay, gil    play each other by invite link; neither can read the other's order
 *
 *   BASE=http://localhost:5180 pnpm tsx scripts/strangers.ts [ann bob rita lee moe fay]     needs Google Chrome
 *
 * SHOTS (a folder for screenshots), CHROME (path of another Chrome), PAGE (a folder with a built page: it is shown at BASE without
 * being there, to try a public server before its page is public: deploy/practice/page.sh --check)
 */
import { existsSync, mkdirSync, statSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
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
async function play(p: Person, o: { reload?: boolean; until?: "opened" | "held"; start?: () => Promise<void>; side?: "Long" | "Short"; mayOrder?: () => boolean } = {}) {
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
      if (s.held) { if (!o.reload || done.has("trading, with a position")) await shot(p, "trading"), await click("Cash out"), await wait(500); }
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
      await Promise.all([peek, play(gil, { side: "Short", mayOrder: () => peeked })]);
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
