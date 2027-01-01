/**
 * Opens Lathra in Chrome the way somebody new does, and says what each page showed and how long it took.
 *
 *   pnpm start          in one terminal
 *   pnpm test:pages     in another; needs Google Chrome. Reads only: nothing is sent to Stellar
 *   pnpm test:pages --random    also draws random numbers on testnet, from /random and from the landing. The server needs its key for that
 *   pnpm test:pages --round     also plays a real round of perps against the bot: start, order, peek, cash out
 *   pnpm test:pages --cheat     also sends the five lies of /cheat to testnet, and looks each refusal up on the ledger
 *   pnpm test:pages --apps      also bids in a real auction, offers in a real tender and tries to steal its money, gives three bots a job
 *                               (/demos/agents), and plays a real hand of rock paper scissors; once more with a wallet that stands in for the extension, and a key made here
 *
 * BASE (default http://localhost:5180), SHOTS (a folder for screenshots), CHROME (path of another Chrome),
 * ONLY (a pattern: runs just the steps it matches, to look at one of them. Some go on where the one before them stopped)
 */
import { mkdirSync } from "node:fs";
import { Keypair, TransactionBuilder, hash } from "@stellar/stellar-sdk";
import { chromium, type Page } from "playwright-core";
import { SessionHub, TESTNET, checkRandom, practiceNet, roundTime } from "../packages/sdk/src/index.js";

const BASE = process.env.BASE ?? "http://localhost:5180";
const SHOTS = process.env.SHOTS;
const ONLY = process.env.ONLY && new RegExp(process.env.ONLY);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
/** From docs/PROOF.md: a buyer at 10x, liquidated, and the round still paid out. */
const PAST = { id: "15896274022484011017", paid: ["162.23", "37.77"] };

const browser = await chromium
  .launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" })
  .catch((e: Error) => (console.error(`Setup required: Google Chrome. ${e.message.split("\n")[0]}`), process.exit(1)));
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(60_000);
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(`${new URL(page.url()).pathname}: ${e.message}`));

/**
 * Whatever can be pressed gets the press itself: in its middle and just inside its four corners. A picture that lies over a button
 * looks like nothing and swallows the click. In low windows, as two laptops and a small phone have them; what is further down is scrolled to.
 */
const LOW = [{ width: 1536, height: 800 }, { width: 1366, height: 650 }, { width: 375, height: 667 }];
const COVERED = `(() => {
  const bad = [], open = [...document.querySelectorAll("[aria-modal=true]")].pop() ?? document; // behind an open sheet nothing is meant to be pressed
  let n = 0;
  for (const el of open.querySelectorAll("a[href], button:not([disabled]), summary, input:not([disabled]), select, [role=button], [role=tab], [role=radio], [role=switch]")) {
    if (el.closest("[inert]") || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const boxes = () => [...el.getClientRects()].filter((r) => r.width > 8 && r.height > 8);
    if (!boxes().length) continue;
    n++;
    const missed = (block) => {
      el.scrollIntoView({ block, inline: "nearest", behavior: "instant" });
      const corner = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, over = new Set();
      boxes().forEach((_, i) => {
        for (const [x, y] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) {
          const point = () => {
            const r = boxes()[i], inset = 3 + 0.3 * Math.min(corner, r.width / 2, r.height / 2);
            return [r.left + inset + x * (r.width - 2 * inset), r.top + inset + y * (r.height - 2 * inset)];
          };
          let at = point();
          if (at[1] < 0 || at[1] >= innerHeight) scrollBy({ top: at[1] - innerHeight / 2, behavior: "instant" }), at = point();
          const hit = document.elementFromPoint(at[0], at[1]);
          if (!el.contains(hit)) over.add(hit ? hit.tagName.toLowerCase() + (typeof hit.className === "string" && hit.className ? "." + hit.className.trim().split(/\\s+/).join(".") : "") : "outside the window");
        }
      });
      return over;
    };
    const over = missed("nearest").size ? missed("center") : new Set();
    if (over.size) bad.push('"' + (el.getAttribute("aria-label") || el.innerText || el.tagName).replace(/\\s+/g, " ").trim().slice(0, 40) + '" under ' + [...over].join(", "));
  }
  scrollTo({ top: 0, behavior: "instant" });
  return { n, bad };
})()`;
let pressed = 0;
async function reach(p: Page) {
  const was = p.viewportSize()!, bad: string[] = [];
  for (const size of LOW) {
    await p.setViewportSize(size);
    await p.waitForTimeout(700); // what moves has arrived
    let saw = await p.evaluate<{ n: number; bad: string[] }>(COVERED);
    for (let i = 0; saw.bad.length && i < 2; i++) { // a picture on its way past a button is none that lies there
      await p.waitForTimeout(700);
      const still = await p.evaluate<{ n: number; bad: string[] }>(COVERED);
      saw = { n: still.n, bad: still.bad.filter((b) => saw.bad.includes(b)) };
    }
    pressed += saw.n;
    bad.push(...saw.bad.map((b) => `${size.width}x${size.height}: ${b}`));
  }
  await p.setViewportSize(was);
  if (bad.length) throw new Error(`can't be pressed: ${bad.join("; ")}`);
}

let failed = 0;
const text = async (sel: string) => (await page.locator(sel).first().innerText()).replace(/\s+/g, " ").trim();
/** Runs one step, prints what it saw and how long that took, and takes a picture. */
async function step(name: string, see: (p: Page) => Promise<string>) {
  if (ONLY && !ONLY.test(name)) return;
  const t = Date.now();
  const took = () => `${((Date.now() - t) / 1000).toFixed(1).padStart(6)} s`;
  try {
    const saw = await see(page);
    await reach(page);
    console.log(`  ok   ${took()}  ${name}: ${saw}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${took()}  ${name}: ${(e as Error).message.split("\n")[0]}`);
  }
  if (SHOTS) await page.waitForTimeout(1_000); // what moves has arrived
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replace(/\W+/g, "-").toLowerCase()}.png` });
}
const open = (path: string) => page.goto(BASE + path, { waitUntil: "domcontentloaded" });
/** Everything on the screen, without what only a screen reader hears. */
const screen = async (p: Page) => (await p.locator("main").innerText()).replace(/\s+/g, " ").trim();
/** The same address in somebody else's browser: another wallet, or none. */
async function stranger(path: string): Promise<Page> {
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  p.on("pageerror", (e) => errors.push(`${path}, a stranger: ${e.message}`));
  await p.goto(BASE + path, { waitUntil: "domcontentloaded" });
  return p;
}
/** What a visitor plays with. None of it may show up, not even for a moment, on an address where there is nothing to play. */
const FORMS = ".auc-slip, .rps-pick";
const watchForms = (p: Page) => p.addInitScript(`new MutationObserver(() => { if (document.querySelector("${FORMS}")) window.sawForm = true; }).observe(document, { childList: true, subtree: true })`);
const noForm = async (p: Page, when: string) => {
  if (await p.evaluate("window.sawForm === true")) throw new Error(`${when}: the page offered to play`);
};
/** On a phone too, for the eye. */
async function phone(p: Page, name: string) {
  if (!SHOTS) return;
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(1_000);
  await p.screenshot({ path: `${SHOTS}/${name}-390.png` });
  await p.setViewportSize({ width: 1440, height: 900 });
}
const picture = async (p: Page, name: string) => void (SHOTS && (await p.waitForTimeout(1_000), await p.screenshot({ path: `${SHOTS}/${name}.png` })));

/** A button in one tile, once it can be pressed. */
const press = (p: Page, cell: string, name: string) => p.locator(`.${cell}`).getByRole("button", { name }).and(p.locator(":not([disabled])")).click();

await step("Home", async (p) => {
  await open("/");
  await p.locator("h1").first().waitFor();
  const code = (await p.locator("#fhe .code5 li").allInnerTexts()).join("\n");
  for (const call of ["fhe.encrypt(4200)", "fhe.encrypt(900)", "fhe.add(salary, bonus)", "fhe.decrypt(total)"]) if (!code.includes(call)) throw new Error(`the code has no ${call}`);
  // what is typed is sealed as it stands, and only its key opens it
  const sealed = p.locator(".g-seal .get-bytes > span"), before = await sealed.innerText();
  if (!/^[0-9a-f]{40,}$/.test(before)) throw new Error(`"${before.slice(0, 40)}" is not what sealed bytes look like`);
  await p.getByLabel("Your secret").fill("My bid is 7.5");
  await p.waitForFunction((was) => document.querySelector(".g-seal .get-bytes > span")?.textContent !== was, before);
  await press(p, "g-seal", "Open it");
  await p.locator(".g-seal .get-bytes p", { hasText: /^My bid is 7\.5$/ }).waitFor();
  return `${await text("h1")} Four calls on encrypted numbers, and "My bid is 7.5" is other bytes until its key opens it`;
});
/** What the server itself says about its engine, read beside the page. */
const engineThere = async (p: Page, go: () => Promise<unknown>) => {
  const [r] = await Promise.all([p.waitForResponse((r) => r.request().resourceType() === "fetch" && r.request().method() === "GET" && /\/fhe$/.test(new URL(r.url()).pathname)), go()]);
  return r.ok() && !!((await r.json()) as { key?: object }).key;
};
/** The examples of /fhe, what each has to answer, and how many numbers it makes. */
const FHE = [["Encrypt and decrypt", "4200", 1], ["Add", "5100", 3], ["Compare", "yes", 3], ["Average", "4500", 5], ["Can I afford it?", "yes", 5]] as const;
await step("Code on encrypted numbers", async (p) => {
  const there = await engineThere(p, () => open("/fhe"));
  const go = p.locator(".fx-dock").getByRole("button", { name: /^Run/ }), rows = p.locator(".fx-row:not(.rest)");
  await p.locator(".cm-content").waitFor();
  const names = await p.locator(".fx-tabs button").allInnerTexts();
  if (names.join() !== FHE.map(([n]) => n).join()) throw new Error(`the examples are ${names.join(", ")}`);
  if (!there) {
    await p.getByText("Not on this server yet", { exact: true }).waitFor();
    for (const [name] of FHE) {
      await p.locator(".fx-tabs").getByRole("button", { name, exact: true }).click();
      await p.locator(".cm-content", { hasText: "Fhe.connect(me)" }).waitFor();
      if ((await go.count()) && (await go.isEnabled())) throw new Error(`${name}: there is no engine, and it can be run`);
      if ((await rows.count()) || (await p.locator(".fx-out b, .fx-bytes").count())) throw new Error(`${name}: an answer, and nobody calculated`);
    }
    await open("/");
    await p.locator("#fhe").getByRole("link", { name: "Open the editor" }).waitFor();
    if (await p.locator("#fhe").getByRole("button", { name: "Run it" }).count()) throw new Error("the landing offers to run it");
    return "this server has no engine. Both pages say so and run nothing";
  }
  const saw: string[] = [], answer = p.locator(".fx-out b");
  for (const [name, want, numbers] of FHE) {
    await p.locator(".fx-tabs").getByRole("button", { name, exact: true }).click();
    await go.and(p.locator(":not([disabled])")).click();
    await p.locator(".fx-out :is(b, span)").first().waitFor({ timeout: 300_000 });
    const said = await text(".fx-out");
    if (said !== want) throw new Error(`${name}: "${said}" instead of ${want}`);
    await p.locator(".fx-row.open", { hasText: "Signed by you" }).waitFor();
    if ((await rows.count()) !== numbers || (await p.locator(".fx-row.open").count()) !== 1) throw new Error(`${name}: ${await rows.count()} numbers, ${await p.locator(".fx-row.open").count()} of them opened`);
    // the relayer and the engine had bytes of each number, and not the same ones
    for (let i = 0; i < numbers; i++) {
      const [carried, held] = await rows.nth(i).locator(".fx-bytes .cells7").allInnerTexts();
      if (!carried || !held || carried === held) throw new Error(`${name}, number ${i + 1}: the relayer carried "${carried}", the engine holds "${held}"`);
    }
    saw.push(`${name}: ${await answer.innerText()}`);
  }
  await p.locator(".cm-content").fill("const fhe = await Fhe.connect(me);\nawait fhe.add(nobody, 1);");
  await go.and(p.locator(":not([disabled])")).click();
  const bad = p.locator(".fx-out.bad span", { hasText: "nobody" });
  await bad.waitFor();
  if ((await bad.locator("i").innerText()) !== "Line 2") throw new Error(`a mistake in line 2: ${await bad.innerText()}`);
  await open("/");
  await p.locator("#fhe").getByRole("button", { name: "Run it" }).click();
  await p.locator("#fhe .fx-row.open b", { hasText: /^5,100$/ }).waitFor({ timeout: 300_000 });
  return `${saw.join(", ")}. A mistake is shown at its line. 5,100 on the first page too`;
});
/** Changes one bit in the signature of the quote on the page: the picture has a place for every byte, and says what part it belongs to. */
async function breakQuote(p: Page) {
  const plate = p.locator(".b-tee .qp4");
  await plate.scrollIntoViewIfNeeded();
  const r = (await plate.boundingBox())!;
  for (let y = 0.1; y < 0.3; y += 0.01) {
    const at = { x: r.width / 2, y: r.height * y };
    await plate.hover({ position: at });
    if (!(await plate.locator(".qp-spot b", { hasText: /^Signature$/ }).count())) continue;
    await plate.click({ position: at });
    return p.locator(".b-tee").getByRole("button", { name: "Repair it" }).waitFor();
  }
  throw new Error("no byte of the quote belongs to its signature");
}
/** The landing's tiles: the button that works, what breaks it, and the only answer that counts as refused. */
const TILES: readonly { cell: string; good: string; bad: string; lie: (p: Page) => Promise<void>; want: string }[] = [
  { cell: "g-seal", good: "Open it", bad: "Another key", lie: (p) => press(p, "g-seal", "Another key"), want: "Stays shut" }, // asks no contract: the browser tries a wrong key
  { cell: "b-tee", good: "Ask Stellar", bad: "One bit of the quote", lie: breakQuote, want: "Refused: A signature doesn't match." },
  { cell: "b-zk", good: "Ask Stellar", bad: "Another winner", lie: (p) => p.locator(".b-zk [role=radio][aria-checked=false]:not([disabled])").first().click(), want: "Refused: The proof says no." },
  { cell: "g-sig", good: "Ask the contract", bad: "Leave one out", lie: (p) => press(p, "g-sig", "Leave one out"), want: "Refused: The post-quantum one is missing." },
];
async function works(p: Page, { cell, good }: (typeof TILES)[number]) {
  await press(p, cell, good);
  await p.locator(`.${cell}.ok, .${cell} .ans7.ok`).waitFor();
}
/** Waits for the words, not for the colour: "No answer" is red as well. It is a result of its own, neither passed nor refused, and an error here. */
async function refused(p: Page, { cell, bad, lie, want }: (typeof TILES)[number]) {
  await lie(p);
  const end = p.locator(`.${cell} :is(.get-say, .ans7)`, { hasText: /^(Refused|Stays shut|No answer)/ });
  await end.waitFor();
  const said = (await end.locator("b, span").allInnerTexts()).join(": ");
  if (said !== want) throw new Error(`${bad}: "${said}" instead of "${want}"`);
  return `${bad}: ${said}`;
}
/** /random: the recorded draw, or the visitor's own. */
const RECORDED = "60";
const number = (p: Page) => p.locator(".orb-n").last();
const says = (p: Page) => p.locator(".rn-say [role=status] p").last();
/** The live contract is asked about the proof as it is, then about the same one with its last bit changed. */
async function oneBit(p: Page) {
  await p.getByRole("button", { name: "Change one bit" }).click();
  await p.locator(".bit").getByRole("button", { name: /^(Put it back|Try again)$/ }).waitFor();
  const said = `${await says(p).innerText()} ${(await p.locator(".bit p span").allInnerTexts()).join(", ")}`;
  if (said !== "One bit changed. Refused. As it was: accepted, Changed: refused") throw new Error(`"${said}" instead of a refusal`);
  const mark = p.locator(".piece", { hasText: "Our proof" }).locator("header i path");
  const cross = await mark.getAttribute("d");
  await p.getByRole("button", { name: "Put it back" }).click();
  await p.getByRole("button", { name: "Change one bit" }).waitFor();
  if ((await mark.getAttribute("d")) === cross) throw new Error("the proof looks the same, refused or not");
  return said;
}
await step("Random numbers", async (p) => {
  await open("/random");
  await p.getByRole("button", { name: "Change one bit" }).waitFor(); // once Stellar and drand have said the same as the recorded draw
  if ((await number(p).innerText()) !== RECORDED) throw new Error(`the recorded draw is ${RECORDED}, the page has ${await number(p).innerText()}`);
  if (!(await text(".rn-clock")).endsWith("Dec 25")) throw new Error("the page doesn't say when it was drawn");
  const links = await p.locator(".piece header a[href*='/tx/']").count();
  if (links !== 3) throw new Error(`${links} transactions instead of 3`);
  return `${RECORDED}, ${await text(".rn-clock")}, with its ${links} transactions. ${await oneBit(p)}`;
});
await step("The raffle behind it", async (p) => {
  const won = p.locator(".rn-raffle .won");
  await won.waitFor();
  const paid = await p.locator(".rn-raffle").getByRole("link", { name: "Paid out" }).getAttribute("href");
  // the two calls and the ten tickets are one screen
  for (const [width, height] of [[1440, 900], [1366, 768], [390, 844]] as const) {
    if (!SHOTS) break;
    await p.setViewportSize({ width, height });
    await p.evaluate(`scrollTo({ top: document.querySelector("${width > 1100 ? ".rn-duo" : ".rn-raffle"}").getBoundingClientRect().top + scrollY - 61, behavior: "instant" })`);
    await picture(p, `random-raffle-${width}`);
  }
  await p.setViewportSize({ width: 1440, height: 900 });
  return `"${await text(".rn-raffle h2")}" ${await text(".rn-raffle footer p")}, ${paid}`;
});
/** Says what the page says with other answers of the server than it gives now. Only here: on the page nothing stands in for anything. */
const answers = (p: Page, path: RegExp, status: number, json: object) => p.route(path, (r) => r.fulfill({ status, json, headers: { "access-control-allow-origin": "*" } }));
const ASKED = /\/vrf$/, DRAWN = /\/vrf\/[0-9a-f]{64}$/;
const READY = { ready: true, contract: TESTNET.vrf };
const drawButton = (p: Page) => p.locator("main").getByRole("button", { name: "Draw 1 to 100" });
await step("A server that draws no numbers now", async () => {
  // as in crates/sequencer/src/vrf.rs
  const reason = "This server has spent today's fees for random numbers. It proves no more draws before 00:00 UTC.", saw: string[] = [];
  const p = await stranger("/build");
  await answers(p, ASKED, 200, { ready: false, contract: TESTNET.vrf, reason, freeIn: 43_200 });
  for (const path of ["/random", "/"]) {
    await p.goto(BASE + path, { waitUntil: "domcontentloaded" });
    await p.locator(".rn-why", { hasText: reason }).waitFor();
    if (await drawButton(p).isEnabled()) throw new Error(`${path}: the button can be pressed`);
    if ((await number(p).innerText()) !== RECORDED) throw new Error(`${path}: the recorded draw is gone`);
    saw.push((await p.locator(".rn-why b").innerText()).trim());
    await reach(p);
  }
  await p.goto(`${BASE}/random`, { waitUntil: "domcontentloaded" });
  const bit = await oneBit(p);
  await picture(p, "random-not-ready");
  await p.context().close();
  return `"${reason}" and ${saw[0]} on both pages, the button is off. The recorded draw stays: ${bit}`;
});
await step("A server that has had enough", async () => {
  const p = await stranger("/build");
  await answers(p, ASKED, 200, READY);
  // a draw that this browser waits for. Stellar doesn't know it, so nobody but the server could go on with it
  await p.evaluate(`localStorage.setItem("lathra.random", ${JSON.stringify(JSON.stringify({ seed: "00".repeat(32), caller: Keypair.random().publicKey(), since: Date.now(), id: "ab".repeat(32), txs: { draw: null, prove: null, finish: null } }))})`);
  const often = "This caller has had 120 numbers in this hour. The next one is proved in the next hour, if you ask again.";
  await answers(p, DRAWN, 429, { error: often, freeIn: 6 });
  await p.goto(`${BASE}/random`, { waitUntil: "domcontentloaded" });
  const why = p.locator(".rn-why"), again = p.getByRole("button", { name: "Ask again" });
  await why.filter({ hasText: often }).waitFor();
  const left = await why.locator("b").innerText();
  if (await again.isEnabled()) throw new Error("it can be asked before it is worth it");
  await picture(p, "random-429");
  await phone(p, "random-429");
  await p.unroute(DRAWN);
  const silent = "Stellar's node does not answer. Ask again in a minute.";
  await answers(p, DRAWN, 503, { error: silent });
  await again.and(p.locator(":not([disabled])")).click({ timeout: 15_000 });
  await why.filter({ hasText: silent }).waitFor();
  if (await number(p).count()) throw new Error("there is a number, and nobody drew one");
  await reach(p);
  await p.context().close();
  return `429: "${often}" ${left}, then it can be asked again. 503: "${silent}"`;
});
await step("A faucet that doesn't answer", async () => {
  const p = await stranger("/build"), saw: string[] = [];
  await answers(p, ASKED, 200, READY);
  await p.route(/friendbot/, (r) => r.abort());
  let sent = 0;
  await p.route("https://soroban-testnet.stellar.org/**", (r) => (r.request().postData()?.includes("sendTransaction") && sent++, r.continue()));
  for (const path of ["/random", "/"]) {
    await p.goto(BASE + path, { waitUntil: "domcontentloaded" });
    await drawButton(p).and(p.locator(":not([disabled])")).click();
    await p.getByText(/^Making your test wallet\.?$/).locator("visible=true").first().waitFor();
    await p.locator(".rn-why", { hasText: "Testnet’s faucet doesn’t answer, so there is no test wallet yet." }).waitFor({ timeout: 60_000 });
    if (!(await p.getByRole("button", { name: "Try again" }).isEnabled())) throw new Error("there is no way to try again");
    if (await p.locator(".rn-wallet").count()) throw new Error("the page shows a wallet that isn't there");
    saw.push(await p.locator(".rn-why").innerText());
    await reach(p);
  }
  await picture(p, "random-no-faucet");
  if (sent) throw new Error(`${sent} transactions were sent`);
  await p.context().close();
  return `"${saw[0]}" Try again. On both pages`;
});
/** What a thumb has to hit, and nothing beside the window. Links in a sentence are as large as its line. */
await step("Random numbers on every screen", async () => {
  const p = await stranger("/random"), bad: string[] = [];
  await p.locator(".rn-raffle .won").waitFor();
  for (const [width, height] of [[1440, 900], [1366, 768], [1024, 768], [390, 844], [375, 667]] as const) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(500);
    bad.push(...(await p.evaluate<string[]>(`(() => {
      const bad = [], wide = document.documentElement.scrollWidth - innerWidth;
      if (wide > 0) bad.push(wide + " px too wide");
      for (const el of document.querySelectorAll("main a[href], main button")) {
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        const r = el.getBoundingClientRect();
        if (r.height < 43.5 || r.width < 43.5) bad.push('"' + (el.getAttribute("aria-label") || el.innerText).trim().slice(0, 30) + '" is ' + Math.round(r.width) + "x" + Math.round(r.height));
        if (r.left < -0.5 || r.right > innerWidth + 0.5) bad.push('"' + el.innerText.trim().slice(0, 30) + '" leaves the window');
      }
      return bad;
    })()`)).map((b) => `${width}x${height}: ${b}`));
  }
  if (bad.length) throw new Error(bad.join("; "));
  // with a keyboard: the button is reached, can be seen to be, and the raffle's links are after it
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.evaluate("scrollTo(0, 0)");
  const seen: string[] = [];
  for (let i = 0; i < 34; i++) {
    await p.keyboard.press("Tab");
    const [name, ring] = await p.evaluate<[string, boolean]>(`(() => { const e = document.activeElement, s = getComputedStyle(e); return [(e.getAttribute("aria-label") || e.innerText || "").replace(/\\s+/g, " ").trim(), s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2]; })()`);
    if (!ring) throw new Error(`nobody sees that "${name}" has the focus`);
    seen.push(name);
  }
  for (const want of ["Change one bit", "What it can’t do", "Copy", "The contract"]) if (!seen.includes(want)) throw new Error(`a keyboard doesn't get to "${want}": ${seen.join(", ")}`);
  await p.context().close();
  return "44 px for every finger, nothing beside the window, and a keyboard gets to all of it";
});
await step("What an app gets", async (p) => {
  await open("/");
  const saw: string[] = [];
  for (const one of TILES) await works(p, one), saw.push(await refused(p, one));
  return saw.join("; ");
});
await step("The same with Stellar cut off", async (p) => {
  await open("/");
  const saw: string[] = [], rpc = "https://soroban-testnet.stellar.org/**";
  const cut = async (name: string, no: () => Promise<string>) => {
    await p.route(rpc, (r) => r.abort());
    const failed = await no().then((said) => `passed (${said})`, (e: Error) => e.message);
    await p.unroute(rpc);
    if (!failed.includes('"No answer')) throw new Error(`a silent node has to fail the check, but: ${failed}`);
    saw.push(`${name}: no answer`);
  };
  for (const one of TILES.slice(1)) await works(p, one), await cut(one.bad, () => refused(p, one));
  await open("/random");
  await p.getByRole("button", { name: "Change one bit" }).waitFor();
  await cut("Change one bit", () => oneBit(p));
  return `${saw.join(", ")}. The check above fails on each`;
});
await step("Build", async (p) => {
  await open("/build");
  await p.locator(".code5", { hasText: "settle" }).waitFor();
  const install = await text(".b5-bar code");
  await p.locator(".b5-top").getByText("Your rules", { exact: true }).click();
  await p.locator(".rust", { hasText: "impl App for Tender" }).waitFor();
  await p.locator(".b5-top").getByText("Deploy", { exact: true }).click();
  await p.getByRole("button", { name: "Try our example" }).waitFor();
  return `"${install}", three functions of rules, and "${await text(".b5-bar code")}"`;
});
await step("Demos", async (p) => {
  await open("/demos");
  const links = p.locator(".demos7 a");
  await links.first().waitFor();
  const names = await links.locator("b").allInnerTexts();
  if (names.length < 8) throw new Error(`only ${names.join(", ")}`);
  return names.join(", ");
});
await step("Auction", async (p) => {
  await open("/demos/auction");
  await p.getByRole("button", { name: "Seal my bid" }).waitFor();
  return `${await text("h1")} "${await text(".auc-trust")}"`;
});
await step("Tender", async (p) => {
  await open("/demos/tender");
  await p.getByRole("button", { name: "Seal my offer" }).waitFor();
  return `${await text(".auc-l .c4")}: ${await text("h1")} "${await text(".auc-trust")}"`;
});
await step("Rock paper scissors", async (p) => {
  await open("/demos/rps");
  await p.locator(".rps-pick button").nth(2).waitFor();
  return `${await text("h1")}. "${await text(".rps-trust")}"`;
});
/** The ledger's own word on a transaction that a page calls refused. */
async function failedOnStellar(url: string) {
  const hash = url.split("/").pop()!, horizon = `https://horizon-testnet.stellar.org/transactions/${hash}`;
  let r = await fetch(horizon);
  for (let i = 0; i < 15 && r.status === 404; i++) r = (await new Promise((ok) => setTimeout(ok, 1_000)), await fetch(horizon));
  if (!r.ok) throw new Error(`Horizon answers ${r.status} about ${hash}`);
  if (((await r.json()) as { successful: boolean }).successful) throw new Error(`Stellar says that ${hash} went through`);
}
/** Sold on Dec 23 on the public server. The one behind this page has never heard of it, but Stellar has. */
const SOLD = { id: "447b444ee54f7e63", price: "14.46" };
await step("An auction the server has forgotten", async () => {
  const p = await stranger(`/demos/auction/${SOLD.id}`);
  await p.locator("main h1", { hasText: /^Sold$/ }).waitFor();
  await p.locator(".auc-price", { hasText: SOLD.price }).waitFor();
  const link = await p.locator("main").getByRole("link", { name: /payout/ }).getAttribute("href");
  await p.getByRole("button", { name: "Another one" }).waitFor();
  if (await p.locator(FORMS).count()) throw new Error("the page offers to bid");
  const saw = await screen(p);
  await reach(p);
  await p.context().close();
  return `${saw}, ${link}`;
});
const LIES = ["Winner", "Price", "Proof", "Round", "Pot"];
const IDS: Record<string, string> = { Winner: "winner", Price: "price", Proof: "bit", Round: "round", Pot: "pot" };
await step("Try to cheat", async (p) => {
  await open("/cheat");
  const saw: string[] = [];
  for (const lie of LIES) {
    await p.locator(".lies button", { hasText: lie }).click();
    saw.push(await text(".cheat legend"));
  }
  if (await p.locator(".verdict").count()) throw new Error("a verdict before anything was sent");
  return saw.join(", ");
});
await step("Try to cheat with Stellar cut off", async (p) => {
  const off = /soroban-testnet\.stellar\.org|friendbot\.stellar\.org|horizon-testnet\.stellar\.org/;
  await p.route(off, (r) => r.abort());
  await open("/cheat");
  await p.getByRole("button", { name: "Send it to Stellar" }).click();
  const v = p.locator(".verdict");
  await v.waitFor({ timeout: 100_000 });
  const said = await text(".verdict");
  await p.unroute(off);
  if (!said.startsWith("No answer") || (await v.locator("a").count())) throw new Error(`a silent node has to be called silent, but: ${said}`);
  return said;
});
await step("Addresses that lead nowhere", async () => {
  const saw: string[] = [];
  for (const path of ["/demos/auction/0123456789abcdef", "/demos/tender/0123456789abcdef", "/demos/rps/0123456789abcdef", "/demos/rps/nonsense", "/trade/0123456789abcdef"]) {
    const p = await stranger(path);
    await p.getByText("Not found", { exact: true }).waitFor();
    await reach(p);
    await p.getByRole("button", { name: "Another one" }).click();
    await p.locator(path.startsWith("/trade") ? ".big-price" : FORMS).waitFor();
    saw.push(path);
    await p.context().close();
  }
  return `Not found, and a way on: ${saw.join(", ")}`;
});
await step("Trade", async (p) => {
  await open("/trade");
  await p.getByRole("button", { name: "Start a round" }).and(p.locator(":not([disabled])")).waitFor();
  return `${await text(".big-price")}, "${await text(".fee4")}", "${await text(".unattested")}"`;
});
await step("Explorer", async (p) => {
  await open("/explorer");
  await p.locator(".rl li").first().waitFor();
  return `${await p.locator(".rl li").count()} rounds on the first screen; ${(await text(".ex-tabs")).toLowerCase()}`;
});
await step("A past round", async (p) => {
  await open(`/explorer/session/${PAST.id}`);
  await p.locator(".stamp", { hasText: "Settled" }).waitFor();
  for (const x of PAST.paid) await p.locator(".tkt-pay", { hasText: x }).waitFor();
  await p.getByRole("button", { name: "On chain" }).click();
  const links = p.locator('[role="dialog"] a[href*="/tx/"]');
  await links.first().waitFor();
  return `paid ${PAST.paid.join(" / ")} USDC, ${await links.count()} transactions to open`;
});
await step("Verify", async (p) => {
  await open("/explorer/verify");
  const say = p.locator(".vf-say p");
  const saw: string[] = [];
  for (const [button, whose] of [[null, "Our machine, Dec 23, since deleted"], ["Intel sample", "Intel sample, not our machine"]] as const) {
    if (button) await p.getByRole("button", { name: button, exact: true }).click();
    await p.locator(".vf-key .c4", { hasText: whose }).waitFor();
    await p.getByRole("button", { name: "Ask the contract" }).and(p.locator(":not([disabled])")).click();
    await say.filter({ hasText: /^Real$/ }).waitFor();
    await p.getByRole("button", { name: "Break one bit" }).click();
    await say.filter({ hasText: /^Refused$/ }).waitFor();
    saw.push(`"${whose}": Real; one bit changed: Refused. ${await text(".vf-say span")}`);
    await p.getByRole("button", { name: "Repair it" }).click();
  }
  return saw.join(" ");
});
await step("Proof", async (p) => {
  await open("/proof");
  const rows = p.locator(".pf-list li");
  await rows.first().waitFor();
  return `${await rows.count()} claims, ${await p.locator('.pf-list a[href*="/tx/"]').count()} with a transaction`;
});
await step("Docs", async (p) => {
  await open("/docs/run");
  await p.locator("h1").first().waitFor();
  return text("h1");
});

if (process.argv.includes("--random")) {
  /** Every step of the draw the page went through, in its order. */
  const watchSteps = (p: Page) => p.addInitScript(`addEventListener("DOMContentLoaded", () => { window.steps = []; new MutationObserver(() => { const s = document.querySelector(".orb")?.dataset.step; if (s && s !== window.steps.at(-1)) window.steps.push(s); }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-step"] }); })`);
  const went = async (p: Page, want: string) => {
    const saw = (await p.evaluate<string[]>("window.steps.splice(0)")).filter((s) => s !== "rest").join(", ");
    if (saw !== want) throw new Error(`the steps were ${saw}, not ${want}`);
    return saw;
  };
  const kept = (p: Page) => p.evaluate<{ id: string; caller: string }>('JSON.parse(localStorage.getItem("lathra.random"))');
  const go = (p: Page) => p.locator("main").getByRole("button", { name: /^Draw (1 to 100|again)$/ }).and(p.locator(':not([disabled], [aria-disabled="true"])')).click();
  const atStep = (p: Page, name: string) => p.locator(`.orb[data-step="${name}"]`).waitFor({ timeout: 90_000 });
  /** The page's number, and the same one worked out here from Stellar and drand, without the page and its server. */
  const same = async (p: Page) => {
    await p.locator("main").getByRole("button", { name: "Draw again" }).and(p.locator(':not([aria-disabled="true"])')).waitFor({ timeout: 120_000 });
    const { id, caller } = await kept(p), d = await checkRandom(id, { min: 1, max: 100 }), shown = await number(p).innerText();
    if (d.caller !== caller) throw new Error("somebody else drew it");
    if (String(d.number) !== shown) throw new Error(`the page shows ${shown}, Stellar and drand give ${d.number}`);
    return { ...d, shown };
  };
  let asked = 0;
  const p = await stranger("/build");
  await watchSteps(p);
  await p.route(/friendbot/, (r) => (asked++, r.continue()));
  await step("A real random number", async () => {
    await p.goto(`${BASE}/random`, { waitUntil: "domcontentloaded" });
    await p.waitForTimeout(3_000);
    if (asked) throw new Error("the page made a wallet for somebody who hasn't pressed anything");
    await go(p);
    await atStep(p, "making");
    await atStep(p, "waiting");
    const left = Number(await p.locator(".rn-clock.live dd").innerText()), round = Number((await p.locator(".rn-no a").innerText()).replace(/\D/g, ""));
    if (roundTime(round) * 1000 <= Date.now()) throw new Error(`drand no. ${round} was public already`);
    if (await number(p).count()) throw new Error("there is a number before drand's round");
    await reach(p);
    const d = await same(p), links = await p.locator(".piece header a[href*='/tx/']").count();
    if (d.round !== round || links !== 3) throw new Error(`${links} transactions, and round ${d.round} instead of ${round}`);
    const steps = await went(p, "making, sending, proving, waiting, checking");
    await picture(p, "random-number");
    return `${d.shown}, ${await p.locator(".rn-clock").innerText()}: ${steps}. drand no. ${round} was ${left} s away. ${await oneBit(p)}`.replace(/\s+/g, " ");
  });
  await step("The page closed in the middle of a draw", async () => {
    await go(p);
    await atStep(p, "waiting");
    const { id } = await kept(p), before = await went(p, "sending, proving, waiting"); // the wallet is there already
    await p.reload({ waitUntil: "domcontentloaded" });
    const d = await same(p);
    if (d.id !== id) throw new Error("another draw came back");
    if (await p.locator(".piece header a[href*='/tx/']").count() !== 3) throw new Error("a transaction is missing after the reload");
    return `${before}, reload, and ${d.shown} came for the same draw`;
  });
  await step("The server gone after its proof", async () => {
    await go(p);
    await atStep(p, "waiting");
    await p.route(DRAWN, (r) => r.abort());
    const d = await same(p);
    await p.unroute(DRAWN);
    // the server is only out of this page's reach: if it was faster on Stellar, the page has no link to its transaction
    const own = p.locator(".piece.drand header a[href*='/tx/']");
    return `${d.shown} came all the same. ${(await own.count()) ? `This wallet sent \`finish\`: ${await own.getAttribute("href")}` : "Somebody else's `finish` was first on Stellar"}`;
  });
  await p.context().close();
  await step("A real number on the first screen", async () => {
    const p = await stranger("/build");
    await watchSteps(p);
    await p.goto(BASE, { waitUntil: "domcontentloaded" });
    await go(p);
    // the button says where the draw is, on a phone too
    await p.locator(".b-rnd .btn4 .at", { hasText: "Making your test wallet" }).waitFor();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.locator(".b-rnd .btn4 .at", { hasText: /^drand’s number\d+ s$/ }).waitFor({ timeout: 90_000 });
    await p.setViewportSize({ width: 1440, height: 900 });
    const d = await same(p), links = await p.locator(".mix7 li.done a[href*='/tx/']").count();
    if (links !== 3) throw new Error(`${links} transactions instead of 3`);
    const steps = await went(p, "making, sending, proving, waiting, checking");
    // its name, three rows and the buttons: all of it in the card, and nothing on top of anything
    const out = await p.evaluate<string[]>(`(() => {
      const card = document.querySelector(".b-rnd"), c = card.getBoundingClientRect();
      const words = [...card.querySelectorAll("h3, .chips7 a, .mix7 li, footer .btn4")].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return [e.innerText.replace(/\\s+/g, " ").trim(), r.getBoundingClientRect()]; });
      return words.flatMap(([say, r], i) => [
        ...(r.top < c.top + 8 || r.bottom > c.bottom - 8 || r.left < c.left + 8 || r.right > c.right - 8 ? ['"' + say + '" leaves its card'] : []),
        ...words.slice(i + 1).filter(([, q]) => r.left < q.right && q.left < r.right && r.top < q.bottom - 1 && q.top < r.bottom - 1).map(([other]) => '"' + say + '" lies on "' + other + '"'),
      ]);
    })()`);
    if (out.length) throw new Error(out.join("; "));
    await reach(p);
    await picture(p, "home-number");
    // the same draw is on /random
    await p.locator(".b-rnd .chips7 a", { hasText: "Your draw" }).click();
    await p.waitForURL(/\/random$/);
    if ((await number(p).innerText()) !== d.shown) throw new Error("/random has another number");
    await p.context().close();
    return `${d.shown}: ${steps}. The same one on /random`;
  });
}

if (process.argv.includes("--cheat")) {
  await step("Five lies to Stellar", async (p) => {
    await open("/cheat");
    await p.getByRole("button", { name: "Send all five" }).click();
    await p.locator(".cheat:not([data-busy]) .lies b").nth(LIES.length - 1).waitFor({ timeout: 300_000 });
    const words = await p.locator(".lies b").allInnerTexts();
    if (!words.every((w) => w === "Refused")) throw new Error(words.join(", "));
    const saw: string[] = [];
    for (const lie of LIES) {
      await p.locator(".lies button", { hasText: lie }).click();
      const verdict = p.locator(`.verdict[data-lie="${IDS[lie]}"]`); // the one before it may still be on its way out
      const tx = (await verdict.locator("a").getAttribute("href"))!;
      await failedOnStellar(tx);
      saw.push(`${lie}: ${await verdict.locator("code").innerText()}, ${tx}`);
    }
    if (new Set(saw.map((x) => x.split("/").pop())).size !== LIES.length) throw new Error(`two lies share a transaction: ${saw.join("; ")}`);
    return saw.join("; ");
  });
}
if (process.argv.includes("--apps")) {
  // an auction's payout is under its proof
  const paid = (p: Page) => p.locator('a[href*="/tx/"]', { hasText: "1 payout" }).or(p.locator('.zk a[href*="/tx/"]')).first();
  /** After a round the calls carry links and times. All of it, and the bar below it, lies inside the panel, which is as tall as its neighbour. */
  const WINDOWS = [[1920, 1000], [1440, 900], [1440, 810], [1366, 768], [1280, 720], [390, 844], [375, 667]].map(([width, height]) => ({ width: width!, height: height! }));
  const CUT = `(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect(), panel = box(".b5-code"), next = box(".table5"), bad = [];
    for (const el of document.querySelectorAll(".b5-top, .b5-bar, .b5-code :is(button, a, li, .code-out)")) {
      const r = el.getBoundingClientRect(), out = Math.max(panel.top - r.top, r.bottom - panel.bottom, r.right - panel.right);
      if (out > 0.5) bad.push('"' + el.innerText.replace(/\\s+/g, " ").trim().slice(0, 30) + '" is cut by ' + Math.round(out) + " px");
    }
    if (innerWidth > 1100 && Math.abs(panel.bottom - next.bottom) > 0.5) bad.push("the two panels end at different heights");
    if (innerWidth >= 1440 && panel.bottom > innerHeight) bad.push("the panel ends below the window");
    return bad;
  })()`;
  const whole = async (p: Page) => {
    const was = p.viewportSize()!, bad: string[] = [];
    for (const size of WINDOWS) {
      await p.setViewportSize(size);
      await p.waitForTimeout(400);
      await p.evaluate("scrollTo(0, 0)");
      bad.push(...(await p.evaluate<string[]>(CUT)).map((b) => `${size.width}x${size.height}: ${b}`));
    }
    await p.setViewportSize(was);
    if (bad.length) throw new Error(`the code panel: ${bad.join("; ")}`);
  };
  await step("A real app, handed in on the page", async (p) => {
    await open("/build");
    await p.locator(".b5-top").getByText("Deploy", { exact: true }).click();
    // something else first, dropped the way a file is
    await p.locator(".drop5 input").setInputFiles({ name: "notes.wasm", mimeType: "application/wasm", buffer: Buffer.from("not a program") });
    const no = await p.locator(".drop5 [role=alert]").innerText();
    await p.getByRole("button", { name: "Try our example" }).click();
    const bar = p.locator(".b5-bar code", { hasText: /^tender@[0-9a-f]{64}$/ });
    await bar.waitFor();
    await p.getByRole("button", { name: "Seal it" }).click();
    const pay = p.locator('.counts a[href*="/tx/"]');
    await pay.waitFor({ timeout: 240_000 });
    const word = p.locator(".t-word", { hasText: /^(The job is yours|Somebody asked less)$/ });
    await word.waitFor();
    await p.locator(".code5 li.done").nth(4).waitFor();
    await whole(p);
    return `${await bar.innerText()}: ${await word.innerText()}, ${await pay.getAttribute("href")}. The whole code panel to be seen at ${WINDOWS.length} window sizes. A file that is no app: "${no}"`;
  });
  /** Who won and what, in words and by the colour of the page, as this player sees it. */
  const outcome = (p: Page) => p.evaluate<string>(`[document.querySelector("main").className.trim(), ...[...document.querySelectorAll("main h1, .auc-price, .rps-say p, .bids strong, .bids b, .rps-duel img, main a[href*='/tx/']:not(.verdict a)")].map((x) => x.alt ?? x.innerText)].join(" | ").replace(/\\s+/g, " ")`);
  /** A session against bots. Somebody else opens its address meanwhile, and the player reloads it when it is over. */
  const demo = async (name: string, app: "auction" | "rps" | "tender", go: (p: Page) => Promise<void>, theirs: RegExp, beforePaid?: (p: Page) => Promise<string>) => {
    let other: Page | undefined, meanwhile = "", before = "", look = "", href: string | null = null;
    const there = async (p: Page, when: string) => {
      const link = p.locator('main a[href*="/tx/"]').first();
      await link.waitFor();
      await p.waitForTimeout(1_000);
      await noForm(p, when);
      if ((await link.getAttribute("href")) !== href) throw new Error(`${when}: another payout, ${await link.getAttribute("href")}`);
      await p.getByRole("button", { name: "Another one" }).waitFor();
    };
    await step(`A real ${name}`, async (p) => {
      await open(`/demos/${app}`);
      await go(p);
      await p.waitForURL(/\/demos\/\w+\/[0-9a-f]{16}$/);
      await p.locator(".trail a").first().waitFor(); // every seat is taken: until then somebody else could have one
      other = await stranger(new URL(p.url()).pathname);
      const busy = other.getByRole("heading", { name: "Already running", exact: true });
      await busy.waitFor({ timeout: 15_000 }).catch(() => undefined);
      meanwhile = await screen(other);
      await reach(other);
      await picture(other, `${name}-stranger-meanwhile`);
      await reach(p); // and the player's own page, with the first transaction on it
      const lied = await beforePaid?.(p);
      await paid(p).waitFor({ timeout: 180_000 });
      href = await paid(p).getAttribute("href");
      await p.waitForTimeout(1_000);
      before = await outcome(p);
      look = await p.locator("main").getAttribute("class") ?? "";
      return `${lied ? `${lied}, then ` : ""}${before}, ${href}`;
    });
    if (app === "auction") await step("Two lies about that auction", async (p) => {
      if (!href) throw new Error("there was no auction");
      const said: string[] = [];
      for (const lie of ["Name another winner", "Change the price"]) {
        const button = p.locator(".zk button", { hasText: lie }), at = await p.locator(".zk button").allInnerTexts().then((all) => all.findIndex((t) => t.includes(lie)));
        await button.click();
        const answer = p.locator(".zk button").nth(at);
        await answer.locator("b", { hasText: /^(Refused|Accepted)$/ }).waitFor();
        said.push((await answer.innerText()).replace(/\s+/g, " "));
      }
      if (said.length !== 2 || !said.every((x) => / Refused ProofRefused$/.test(x))) throw new Error(said.join("; "));
      await picture(p, "two-lies");
      return said.join("; ");
    });
    await step(`Somebody else at the ${name}`, async () => {
      if (!other || !href) throw new Error(`there was no ${name}`);
      if (meanwhile !== "Already running Another one") throw new Error(`while it ran, the page said "${meanwhile}"`);
      // nobody touches the page: it sees the end by itself
      await other.locator("main h1", { hasText: theirs }).waitFor();
      await there(other, "after the end");
      if (await other.locator(FORMS).count()) throw new Error("the page offers to play");
      // the seats that bid are on Stellar; what each of them bid, or that one is this visitor, is not for the page to say
      const bids = await other.locator(".bids li").allInnerTexts(), told = await other.locator(".bids li:not(.top) strong").count(); // the winner's price is what was paid
      if (told || bids.some((b) => /\bYou\b/.test(b))) throw new Error(`the page shows who bid what: ${bids.join("; ")}`);
      await picture(other, `${name}-stranger-after`);
      const saw = await screen(other);
      await reach(other);
      await other.context().close();
      return `"${meanwhile}", then "${saw}"`;
    });
    await step(`The ${name} after a reload`, async (p) => {
      if (!href) throw new Error(`there was no ${name}`);
      await watchForms(p);
      await p.reload({ waitUntil: "domcontentloaded" });
      await there(p, "after the reload");
      const after = await outcome(p);
      if (after !== before) throw new Error(`"${before}" became "${after}"`);
      await phone(p, `the-${name}-after-a-reload`);
      return after;
    });
    await step(`The ${name} when the server has forgotten it`, async (p) => {
      if (!href) throw new Error(`there was no ${name}`);
      const one = /\/sessions\/[0-9a-f]{16}$/;
      await p.route(one, (r) => r.fulfill({ status: 404, json: { error: "unknown session" } })); // what it answers after a new start
      await p.reload({ waitUntil: "domcontentloaded" });
      await there(p, "with a new server");
      await p.unroute(one);
      if ((await p.locator("main").getAttribute("class")) !== look) throw new Error("the page says another outcome");
      return outcome(p);
    });
    await page.getByRole("button", { name: "Another one" }).click({ timeout: 5_000 }).catch(() => undefined);
  };
  await demo("auction", "auction", (p) => p.getByRole("button", { name: "Seal my bid" }).click(), /^Sold$/);
  await demo("tender", "tender", (p) => p.getByRole("button", { name: "Seal my offer" }).click(), /^Lowest offer won$/, async (p) => {
    await p.getByRole("button", { name: "Try to cheat" }).click({ timeout: 180_000 });
    await p.locator(".verdict").waitFor({ timeout: 100_000 });
    const said = await text(".verdict"), tx = await p.locator(".verdict a").getAttribute("href");
    if (!said.includes("Cheat attempt") || !said.includes("Refused") || !said.includes("InvalidInput")) throw new Error(`the theft: ${said}`);
    await failedOnStellar(tx!);
    await picture(p, "tender-theft");
    await phone(p, "tender-theft");
    await p.locator(".steal .hot").click();
    return `${said}, ${tx}`;
  });
  await step("Three bots and a job, in seven steps", async (p) => {
    await open("/demos/agents");
    const main = p.locator(".ag-foot .hot"), lie = p.getByRole("button", { name: "Lie: name another winner" });
    const next = async (at: number) => {
      await main.click();
      await p.locator(`.ag[data-at="${at}"]:not(:has(.hot.busy))`).waitFor({ timeout: 180_000 });
      const why = p.locator(".ag-why");
      if (await why.count()) throw new Error(`step ${at}: ${await why.innerText()}`);
    };
    /** Every amount this browser holds or shows about the job follows from the winner's: nothing here knows what the other two asked. */
    const amounts = async (price: number) => {
      const held = await p.evaluate<string>(`JSON.stringify([sessionStorage.getItem("lathra.agents"), sessionStorage.getItem("lathra.play.agents"), document.querySelector(".ag").innerText])`);
      const saw = [...new Set(held.match(/\d+\.\d+/g))], known = [price, 20 - price, 20 + price].map((x) => x.toFixed(7));
      const odd = saw.filter((x) => !known.includes(Number(x).toFixed(7)));
      if (!saw.length || odd.length) throw new Error(`this page knows of ${odd.join(", ") || "no amount at all"}`);
    };
    for (const at of [1, 2, 3]) await next(at);
    const won = await text(".env-card"), price = parseFloat(won);
    if ((await p.locator('.env[data-is="burnt"]').count()) !== 2) throw new Error("two envelopes have to be gone");
    await amounts(price);
    await picture(p, "agents-winner");
    await phone(p, "agents-winner");
    await next(4);
    await p.locator(".ag-say h1", { hasText: /Stellar checked another auction.s proof .*Dec 26/ }).waitFor();
    await lie.click();
    await p.locator(".ag-lie strong", { hasText: "Refused" }).waitFor({ timeout: 100_000 });
    await p.locator(".ag-lie strong", { hasText: "Cheat attempt" }).waitFor();
    for (const at of [5, 6]) await next(at);
    await amounts(price);
    for (const at of [7, 8]) await next(at);
    const txs = await p.evaluate<[string, string][]>(`[...document.querySelectorAll(".ag-receipt li")].map((x) => [x.firstChild.innerText, x.querySelector("a").href])`);
    if (txs.length !== 7) throw new Error(`the receipt has ${txs.length} transactions`);
    for (const [what, tx] of txs) {
      if (what === "Lie refused") await failedOnStellar(tx);
      else if (!((await (await fetch(`https://horizon-testnet.stellar.org/transactions/${tx.split("/").pop()}`)).json()) as { successful: boolean }).successful) throw new Error(`${what} is not on Stellar: ${tx}`);
    }
    await phone(p, "agents-receipt");
    return `${won} to the lowest, the other two offers nowhere in this page; ${txs.map((t) => t.join(" ")).join(", ")}`;
  });
  await demo("hand", "rps", (p) => p.locator(".rps-pick button").first().click(), /^(It’s over|A draw)$/);
  await step("A hand with a friend: the link", async (p) => {
    await open("/demos/rps");
    await p.getByRole("radio", { name: "A friend" }).click();
    await p.locator(".rps-pick button").first().click();
    const copy = p.locator(".friend button"), link = p.getByLabel("Link for your friend");
    await copy.waitFor();
    await p.evaluate("navigator.clipboard.writeText = async (t) => void (window.copied = t)"); // not the clipboard of whoever runs this
    await reach(p);
    await copy.click({ timeout: 10_000 });
    await copy.getByText("Copied", { exact: true }).waitFor();
    const copied = await p.evaluate<string>("window.copied");
    if (copied !== (await link.inputValue()) || !/\/demos\/rps\/[0-9a-f]{16}$/.test(copied)) throw new Error(`copied "${copied}"`);
    return `${await text("h1")}, and the link can be copied`;
  });
  await step("A hand with a wallet of my own", async () => {
    const p = await stranger("/"), kp = Keypair.random(), me = kp.publicKey();
    const asked: string[] = [];
    // Stands in for the extension. The page's package, the real one, asks it by window messages, and the first time it says no.
    const networkDetails = { network: "TESTNET", networkUrl: TESTNET.horizon, networkPassphrase: TESTNET.passphrase };
    await p.exposeFunction("extension", (q: { type: string; blob: string; transactionXdr: string; networkPassphrase: string }) => {
      if (!q.type.startsWith("SUBMIT_")) return { isConnected: true, isAllowed: true, publicKey: me, networkDetails };
      if (asked.push(q.type) === 1) return { apiError: { code: -4, message: "The user rejected this request." } };
      if (q.type === "SUBMIT_BLOB") return { signedBlob: Buffer.from(kp.sign(hash(Buffer.from(`Stellar Signed Message:\n${q.blob}`)))).toString("base64"), signerAddress: me };
      const tx = TransactionBuilder.fromXDR(q.transactionXdr, q.networkPassphrase);
      tx.sign(kp);
      return { signedTransaction: tx.toXDR(), signerAddress: me };
    });
    await p.addInitScript(`addEventListener("message", async ({ data: q }) => q?.source === "FREIGHTER_EXTERNAL_MSG_REQUEST" && postMessage({ ...(await extension(q)), source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: q.messageId }, "*"))`);
    await p.goto(`${BASE}/demos/rps`, { waitUntil: "domcontentloaded" });
    const line = p.locator(".purse"), hand = p.locator(".rps-pick button").first();
    await line.getByText("You have a throwaway wallet.").waitFor();
    await line.getByRole("button", { name: "Use my wallet" }).click();
    await line.getByText(`You play as ${me.slice(0, 4)}…${me.slice(-4)}.`).waitFor();
    await picture(p, "own-wallet");
    await phone(p, "own-wallet");
    await reach(p);
    await hand.click();
    await p.getByText("The user rejected this request.").waitFor();
    await p.getByRole("button", { name: "Back" }).click();
    await hand.click();
    await paid(p).waitFor({ timeout: 240_000 });
    const s = await (await SessionHub.connect(practiceNet(TESTNET))).getSession(BigInt(`0x${p.url().split("/").at(-1)}`));
    if (s.players[0] !== me || !s.deposited[0] || s.status !== "settled") throw new Error("on Stellar it was not this wallet that played");
    await p.context().close();
    return `it said no once, then signed ${asked.length - 1} times and played; on Stellar the player is ${me.slice(0, 4)}…${me.slice(-4)}`;
  });
}

if (process.argv.includes("--round")) {
  let other: Page | undefined, before = "";
  const result = async (p: Page) => `${await text(".paid-n")}, ${await p.getByRole("link", { name: "Paid on Stellar" }).getAttribute("href")}`;
  await step("Start a round", async (p) => {
    await open("/trade");
    await p.getByRole("button", { name: "Start a round" }).and(p.locator(":not([disabled])")).waitFor();
    const fee = await text(".fee4");
    await p.getByRole("button", { name: "Start a round" }).click();
    await p.locator(".tk4 .go:not([disabled])").waitFor({ timeout: 240_000 });
    return `both sides deposited 100 USDC. ${fee}`;
  });
  await step("Long", async (p) => {
    await p.locator(".tk4 .side").getByText("Long", { exact: true }).click();
    const order = await text(".tk4 .go");
    await p.locator(".tk4 .go").click();
    await p.locator(".pos4", { hasText: "Entry" }).waitFor();
    return `"${order}" matched: ${(await text(".pos4")).replace(/ Close Cash out$/, "")}`;
  });
  await step("Peek", async (p) => {
    await p.getByRole("button", { name: "Peek" }).click();
    await p.locator("#peek, .book4 header").getByText("Network", { exact: true }).first().click();
    await p.locator(".net4").waitFor();
    return `the network sees ${await text(".wire4")}`;
  });
  await step("Somebody else at the running round", async (p) => {
    other = await stranger(new URL(p.url()).pathname);
    await other.getByText("Already running", { exact: true }).waitFor();
    await other.getByRole("button", { name: "Another one" }).waitFor();
    await picture(other, "round-stranger-meanwhile");
    await reach(other);
    return "Already running";
  });
  await step("Cash out", async (p) => {
    await p.getByRole("button", { name: "Cash out" }).click();
    await p.locator(".paid-n").waitFor({ timeout: 120_000 });
    await p.waitForTimeout(1500); // the number counts up
    const link = p.getByRole("link", { name: "Paid on Stellar" });
    await link.waitFor(); // if the bot was faster, the page looks its transaction up
    before = await result(p);
    return before;
  });
  await step("The round after a reload", async (p) => {
    await p.reload({ waitUntil: "domcontentloaded" });
    await p.getByRole("link", { name: "Paid on Stellar" }).waitFor();
    await p.waitForTimeout(1500);
    const after = await result(p);
    if (after !== before) throw new Error(`"${before}" became "${after}"`);
    await phone(p, "the-round-after-a-reload");
    return after;
  });
  await step("The round when the server has forgotten it", async (p) => {
    const one = /\/markets\/[0-9a-f]{16}$/;
    await p.route(one, (r) => r.fulfill({ status: 404, json: { error: "unknown market" } }));
    await p.reload({ waitUntil: "domcontentloaded" });
    await p.getByRole("link", { name: "Paid on Stellar" }).waitFor();
    await p.waitForTimeout(1500);
    await p.unroute(one);
    const after = await result(p);
    if (after !== before) throw new Error(`"${before}" became "${after}"`);
    return after;
  });
  await step("Somebody else after the round", async () => {
    if (!other) throw new Error("nobody was there");
    const p = other;
    await p.getByText("This round is over", { exact: true }).waitFor();
    const link = p.getByRole("link", { name: "Paid on Stellar" });
    await link.waitFor();
    if (!before.endsWith((await link.getAttribute("href"))!)) throw new Error("another payout");
    await picture(p, "round-stranger-after");
    const saw = await screen(p);
    await reach(p);
    await p.context().close();
    return saw;
  });
}

console.log(`  ${pressed} times a button or a link was looked for under the pointer, at ${LOW.map((s) => `${s.width}x${s.height}`).join(" and ")}`);
if (errors.length) console.log(`  FAIL errors on the pages: ${errors.join("; ")}`);
await browser.close();
process.exit(failed || errors.length ? 1 : 0);
