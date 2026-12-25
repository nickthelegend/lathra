/**
 * Opens Lathra in Chrome the way somebody new does, and says what each page showed and how long it took.
 *
 *   pnpm start          in one terminal
 *   pnpm test:pages     in another; needs Google Chrome. Reads only: nothing is sent to Stellar
 *   pnpm test:pages --round     also plays a real round of perps against the bot: start, order, peek, cash out
 *   pnpm test:pages --apps      also bids in a real auction and plays a real hand of rock paper scissors, against bots; once more with
 *                               a wallet that stands in for the extension, and a key made here
 *
 * BASE (default http://localhost:5180), SHOTS (a folder for screenshots), CHROME (path of another Chrome)
 */
import { mkdirSync } from "node:fs";
import { Keypair, TransactionBuilder, hash } from "@stellar/stellar-sdk";
import { chromium, type Page } from "playwright-core";
import { SessionHub, TESTNET, fetchRound, practiceNet, roundAt } from "../packages/sdk/src/index.js";

const BASE = process.env.BASE ?? "http://localhost:5180";
const SHOTS = process.env.SHOTS;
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

await step("Home", async (p) => {
  await open("/");
  await p.locator("h1").first().waitFor();
  const bid = p.getByRole("slider", { name: "Your bid in XLM" }), sealed = p.locator(".h5-side.net .line");
  const before = await sealed.innerText();
  await bid.fill("7.5");
  await p.locator(".snip .lit", { hasText: 'bid: "7.5"' }).waitFor();
  await p.waitForFunction((was) => document.querySelector(".h5-side.net .line")?.textContent !== was, before);
  return `${await text("h1")} A bid of 7.5 is in the code and the network gets other bytes`;
});
/** The landing's tiles: the button that works, the one that breaks it, and the only answer that counts as refused. */
const TILES = [
  ["g-seal", "Open it", "Another key", "Stays shut"], // asks no contract: the browser tries a wrong key
  ["g-tee", "Ask the contract", "Break one bit", "Refused: A signature doesn't match."],
  ["g-sig", "Ask the contract", "Leave one out", "Refused: The post-quantum one is missing."],
] as const;
const press = (p: Page, cell: string, name: string) => p.locator(`.${cell}`).getByRole("button", { name }).and(p.locator(":not([disabled])")).click();
async function works(p: Page, [cell, good]: (typeof TILES)[number]) {
  await press(p, cell, good);
  await p.locator(`.${cell}.ok`).waitFor();
}
/** Waits for the words, not for the colour: "No answer" is red as well. It is a result of its own, neither passed nor refused, and an error here. */
async function refused(p: Page, [cell, , bad, want]: (typeof TILES)[number]) {
  await press(p, cell, bad);
  const end = p.locator(`.${cell} .get-say`, { hasText: /^(Refused|Stays shut|No answer)/ });
  await end.waitFor();
  const said = (await end.locator("b, span").allInnerTexts()).join(": ");
  if (said !== want) throw new Error(`${bad}: "${said}" instead of "${want}"`);
  return `${bad}: ${said}`;
}
/** The first screen's number: one that drand hasn't made when the button is pressed. */
async function drawn(p: Page) {
  await p.getByRole("button", { name: /^Draw (1 to 100|again)$/ }).click();
  const why = p.locator(".said5 [role=status] span", { hasText: "drand no." });
  await why.waitFor();
  const coming = Number((await why.innerText()).replace(/\D/g, "")), now = roundAt(Math.floor(Date.now() / 1000));
  if (coming <= now) throw new Error(`drand no. ${coming} was public already, the newest is ${now}`);
  await p.locator(".said5.ok b", { hasText: /^Checked$/ }).waitFor();
  const link = await p.locator(".said5 a").innerText(), n = Number(await p.locator(".roll").innerText());
  if (Number(link.replace(/\D/g, "")) !== coming) throw new Error(`asked for ${coming} and got ${link}`);
  if (n !== Number(BigInt(`0x${(await fetchRound(coming)).randomness}`) % 100n) + 1) throw new Error(`${n} is not what drand's number gives`);
  return `${n}, from ${link}, which was not out when it was asked for`;
}
async function oneBit(p: Page) {
  await p.getByRole("button", { name: "Change one bit" }).click();
  const end = p.locator(".said5.no [role=status]");
  await end.waitFor();
  const said = (await end.locator("b, span").allInnerTexts()).join(": ");
  if (said !== "Refused: One bit was wrong.") throw new Error(`"${said}" instead of "Refused"`);
  return said;
}
await step("A number", async (p) => `${await drawn(p)}. One bit changed: ${await oneBit(p)}`);
await step("What an app gets", async (p) => {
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
  for (const one of TILES.slice(1)) await works(p, one), await cut(one[2], () => refused(p, one));
  await drawn(p);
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
  const links = p.locator(".built-in a");
  await links.first().waitFor();
  return (await links.allInnerTexts()).join(", ");
});
await step("Auction", async (p) => {
  await open("/demos/auction");
  await p.getByRole("button", { name: "Seal my bid" }).waitFor();
  return `${await text("h1")} "${await text(".auc-trust")}"`;
});
await step("Rock paper scissors", async (p) => {
  await open("/demos/rps");
  await p.locator(".rps-pick button").nth(2).waitFor();
  return `${await text("h1")}. "${await text(".rps-trust")}"`;
});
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
await step("Addresses that lead nowhere", async () => {
  const saw: string[] = [];
  for (const path of ["/demos/auction/0123456789abcdef", "/demos/rps/0123456789abcdef", "/demos/rps/nonsense", "/trade/0123456789abcdef"]) {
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

if (process.argv.includes("--apps")) {
  const paid = (p: Page) => p.locator('a[href*="/tx/"]', { hasText: "1 payout" });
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
  const outcome = (p: Page) => p.evaluate<string>(`[document.querySelector("main").className.trim(), ...[...document.querySelectorAll("main h1, .auc-price, .rps-say p, .bids strong, .bids b, .rps-duel img, main a[href*='/tx/']")].map((x) => x.alt ?? x.innerText)].join(" | ").replace(/\\s+/g, " ")`);
  /** A session against bots. Somebody else opens its address meanwhile, and the player reloads it when it is over. */
  const demo = async (name: string, app: "auction" | "rps", go: (p: Page) => Promise<void>, theirs: RegExp) => {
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
      other = await stranger(new URL(p.url()).pathname);
      const busy = other.getByRole("heading", { name: "Already running", exact: true });
      await busy.waitFor({ timeout: 15_000 }).catch(() => undefined);
      meanwhile = await screen(other);
      await reach(other);
      await picture(other, `${name}-stranger-meanwhile`);
      await p.locator(".trail a").first().waitFor(); // and the player's own page, with the first transaction on it
      await reach(p);
      await paid(p).waitFor({ timeout: 180_000 });
      href = await paid(p).getAttribute("href");
      await p.waitForTimeout(1_000);
      before = await outcome(p);
      look = await p.locator("main").getAttribute("class") ?? "";
      return `${before}, ${href}`;
    });
    await step(`Somebody else at the ${name}`, async () => {
      if (!other || !href) throw new Error(`there was no ${name}`);
      if (meanwhile !== "Already running Another one") throw new Error(`while it ran, the page said "${meanwhile}"`);
      // nobody touches the page: it sees the end by itself
      await other.locator("main h1", { hasText: theirs }).waitFor();
      await there(other, "after the end");
      if (await other.locator(`${FORMS}, .bids`).count()) throw new Error("the page offers to play, or shows who bid");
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
