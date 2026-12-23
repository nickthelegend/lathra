/**
 * Opens Lathra in Chrome the way somebody new does, and says what each page showed and how long it took.
 *
 *   pnpm start          in one terminal
 *   pnpm test:pages     in another; needs Google Chrome. Reads only: nothing is sent to Stellar
 *   pnpm test:pages --round     also plays a real round of perps against the bot: start, order, peek, cash out
 *   pnpm test:pages --apps      also bids in a real auction and plays a real hand of rock paper scissors, against bots
 *
 * BASE (default http://localhost:5180), SHOTS (a folder for screenshots), CHROME (path of another Chrome)
 */
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";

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

let failed = 0;
const text = async (sel: string) => (await page.locator(sel).first().innerText()).replace(/\s+/g, " ").trim();
/** Runs one step, prints what it saw and how long that took, and takes a picture. */
async function step(name: string, see: (p: Page) => Promise<string>) {
  const t = Date.now();
  const took = () => `${((Date.now() - t) / 1000).toFixed(1).padStart(6)} s`;
  try {
    const saw = await see(page);
    console.log(`  ok   ${took()}  ${name}: ${saw}`);
  } catch (e) {
    failed++;
    console.log(`  FAIL ${took()}  ${name}: ${(e as Error).message.split("\n")[0]}`);
  }
  if (SHOTS) await page.waitForTimeout(1_000); // what moves has arrived
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name.replace(/\W+/g, "-").toLowerCase()}.png` });
}
const open = (path: string) => page.goto(BASE + path, { waitUntil: "domcontentloaded" });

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
/** The landing's four: the button that works, the one that breaks it, and the only answer that counts as refused. */
const FOUR = [
  ["g-seal", "Open it", "Another key", "Stays shut"], // asks no contract: the browser tries a wrong key
  ["g-tee", "Ask the contract", "Break one bit", "Refused: A signature doesn't match."],
  ["g-sig", "Ask the contract", "Leave one out", "Refused: The post-quantum one is missing."],
  ["g-rand", "Draw 1 to 100", "Cheat", "Refused: Not drand's number for that round."],
] as const;
const press = (p: Page, cell: string, name: string) => p.locator(`.${cell}`).getByRole("button", { name }).and(p.locator(":not([disabled])")).click();
async function works(p: Page, [cell, good]: (typeof FOUR)[number]) {
  await press(p, cell, good);
  await p.locator(`.${cell}.ok`).waitFor();
}
/** Waits for the words, not for the colour: "No answer" is red as well. It is a result of its own, neither passed nor refused, and an error here. */
async function refused(p: Page, [cell, , bad, want]: (typeof FOUR)[number]) {
  await press(p, cell, bad);
  const end = p.locator(`.${cell} .get-say`, { hasText: /^(Refused|Stays shut|No answer)/ });
  await end.waitFor();
  const said = (await end.locator("b, span").allInnerTexts()).join(": ");
  if (said !== want) throw new Error(`${bad}: "${said}" instead of "${want}"`);
  return `${bad}: ${said}`;
}
await step("What an app gets", async (p) => {
  const saw: string[] = [];
  for (const one of FOUR) await works(p, one), saw.push(await refused(p, one));
  return saw.join("; ");
});
await step("The same with Stellar cut off", async (p) => {
  await open("/");
  const saw: string[] = [], rpc = "https://soroban-testnet.stellar.org/**";
  for (const one of FOUR.slice(1)) {
    await works(p, one);
    await p.route(rpc, (r) => r.abort());
    const failed = await refused(p, one).then((said) => `passed (${said})`, (e: Error) => e.message);
    await p.unroute(rpc);
    if (!failed.includes('"No answer')) throw new Error(`a silent node has to fail the check, but: ${failed}`);
    saw.push(`${one[2]}: no answer`);
  }
  return `${saw.join(", ")}. The check above fails on each`;
});
await step("Build", async (p) => {
  await open("/build");
  await p.locator(".code5", { hasText: "settle" }).waitFor();
  const install = await text(".b5-bar code");
  await p.locator(".b5-top").getByText("Your rules", { exact: true }).click();
  await p.locator(".rust", { hasText: "impl App for Hands" }).waitFor();
  return `"${install}", and three functions of rules`;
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
  await step("A real auction", async (p) => {
    await open("/demos/auction");
    await p.getByRole("button", { name: "Seal my bid" }).click();
    await paid(p).waitFor({ timeout: 180_000 });
    return `${await text("h1")}, ${await text(".auc-price")}; ${await text(".auc-l .link4")}, ${await paid(p).getAttribute("href")}`;
  });
  await step("A real hand", async (p) => {
    await open("/demos/rps");
    await p.locator(".rps-pick button").first().click();
    await paid(p).waitFor({ timeout: 180_000 });
    return `${await text("h1")}: ${await text(".rps-say p")}, ${await paid(p).getAttribute("href")}`;
  });
}

if (process.argv.includes("--round")) {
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
  await step("Cash out", async (p) => {
    await p.getByRole("button", { name: "Cash out" }).click();
    await p.locator(".paid-n").waitFor({ timeout: 120_000 });
    await p.waitForTimeout(1500); // the number counts up
    const link = p.getByRole("link", { name: "Paid on Stellar" });
    await link.waitFor(); // if the bot was faster, the page looks its transaction up
    return `${await text(".paid-n")}, paid by ${await link.getAttribute("href")}`;
  });
}

if (errors.length) console.log(`  FAIL errors on the pages: ${errors.join("; ")}`);
await browser.close();
process.exit(failed || errors.length ? 1 : 0);
