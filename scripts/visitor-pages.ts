/** Read-only Chrome checks against pnpm start. No wallet or transaction needed. */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { TESTNET, txUrl } from "../packages/sdk/src/index.js";

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const open = async (path: string) => {
    await page.goto((process.env.BASE ?? "http://localhost:5180") + path, { waitUntil: "domcontentloaded" });
    await page.locator("footer.foot4").getByRole("link", { name: /GitHub/ }).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path);
  };
  const titles = new Set<string>();
  for (const path of ["/", "/fhe", "/build", "/demos", "/demos/auction", "/demos/tender", "/demos/open-tender", "/demos/rps", "/demos/agents", "/trade", "/cheat", "/proof", "/explorer", "/random", "/docs", "/docs/sdk", "/docs/security"]) {
    await open(path);
    const title = await page.title();
    assert.ok(title.includes("Lathra") && !titles.has(title), title);
    titles.add(title);
    if (path === "/build") await page.locator("main").getByRole("link", { name: /GitHub/ }).waitFor();
  }
  await page.getByRole("button", { name: "Menu" }).click();
  await page.waitForTimeout(500);
  // nothing of the page shines through the open menu
  assert.equal(await page.locator(".nav-links").evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(10, 5, 9)");
  await page.getByRole("button", { name: "Menu" }).click();
  for (const anchor of ["security#the-auctions-proof", "security#the-auction-39-s-proof", "sdk#limits"]) {
    await open("/docs/" + anchor);
    await page.waitForFunction(() => {
      const rect = document.getElementById(location.hash.slice(1))?.closest("h2,h3")?.getBoundingClientRect();
      return rect && rect.top >= 58 && rect.top < innerHeight;
    });
  }
  await open("/docs");
  for (const width of [1280, 1440, 1728]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(700);
    assert.deepEqual(await page.locator(".spine4 b").evaluateAll((labels) =>
      labels.filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent)), []);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await open("/demos");
  // every picture is drawn whole
  assert.deepEqual(await page.locator(".demos7 a").evaluateAll((all) => all.filter((a) => {
    const r = a.querySelector("svg")?.getBoundingClientRect();
    return !r || r.width < 40 || r.height < 24 || r.left < -1 || r.right > innerWidth + 1;
  }).map((a) => (a as HTMLElement).innerText)), []);
  await open("/");
  await page.locator("#fhe .code5 li", { hasText: "fhe.add(salary, bonus)" }).waitFor();
  await page.locator("#calls .code5", { hasText: "send" }).waitFor();
  assert.ok(!/older client|SequencerClient/.test(await page.locator("main").innerText()));
  await page.setViewportSize({ width: 390, height: 844 });
  await open("/random");
  await page.getByRole("button", { name: "Change one bit" }).click();
  await page.locator(".cells .bent.red").waitFor();
  await page.waitForTimeout(500);
  assert.ok(await page.locator(".cells .bent.red").evaluate((el) => el.getBoundingClientRect().right + 10 <= innerWidth));
  for (const path of ["/random", "/"]) {
    await page.route(/\/vrf$/, (r) => r.abort());
    await open(path);
    await page.locator(".rn-why", { hasText: "Not connected" }).waitFor();
    assert.doesNotMatch(await page.locator(".rn-why").innerText(), /https?:|failed to fetch/i);
    await page.unroute(/\/vrf$/);
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await page.getByRole("button", { name: "Draw 1 to 100" }).waitFor();
  }
  await open("/build");
  await page.locator('.b5-top [data-v="app"]').click();
  let attempts = 0, usedExample = false;
  await page.route(/\/apps$/, (r) => {
    if (r.request().method() !== "POST") return r.continue();
    attempts++;
    return r.abort();
  });
  page.on("request", (r) => { if (r.url().endsWith("/tender.wasm")) usedExample = true; });
  await page.locator(".drop5 input").setInputFiles("apps/web/public/tender.wasm");
  const offline = page.locator(".drop5 [role=alert]", { hasText: "Not connected" });
  await offline.waitFor();
  await page.locator(".drop5").getByRole("button", { name: "Try again" }).click();
  await offline.waitFor();
  assert.equal(attempts, 2);
  assert.equal(usedExample, false);
  await page.unroute(/\/apps$/);
  await open("/explorer?tab=txs");
  await page.locator(".tx4", { hasText: "Saved list to" }).waitFor();
  const input = page.getByRole("search").locator("input");
  const hash = "b8d96b6076ea2d23110ce8e7105b05af2027ac13e5e8a059a35025b23daa3fe7";
  await input.fill(hash);
  await input.press("Enter");
  const result = page.locator(".ex-search [role=status]");
  await result.filter({ hasText: /draw/i }).waitFor();
  assert.equal(await result.locator("a").getAttribute("href"), txUrl(TESTNET, hash));
  await input.fill("0".repeat(64));
  await input.press("Enter");
  await page.getByText("Not found here").waitFor();
  assert.equal(await page.locator("main").getByRole("link", { name: /Stellar Expert/ }).getAttribute("href"), txUrl(TESTNET, "0".repeat(64)));
  assert.deepEqual(errors, []);
  console.log("Checked titles, source links, anchors, layout, retries and transaction search.");
} finally {
  await browser.close();
}
