/** With the web dev server running. Sends test XLM from fresh browser wallets. */
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { TESTNET, bytesToHex, fromStroops, readTender } from "../packages/sdk/src/index.js";

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
try {
  const wide = process.env.WIDE;
  const page = await browser.newPage({ viewport: wide ? { width: 1440, height: 900 } : { width: 390, height: 844 } });
  let n = 0;
  const picture = async () => process.env.SHOTS && (await page.waitForTimeout(700), await page.screenshot({ path: `${process.env.SHOTS}/${wide ? "wide" : "phone"}-${n++}.png` }));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto((process.env.BASE ?? "http://localhost:5180") + "/demos");
  await page.getByRole("link", { name: /Nobody can look early/ }).click();
  await page.getByRole("heading", { name: "Nobody opens it early" }).waitFor();
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await fits();
  await picture();
  await page.getByRole("slider", { name: "Your price" }).press("Home");
  await page.getByRole("button", { name: "Seal my price" }).click();
  const book = page.locator(".quick-book");
  await book.locator(".slip3-more summary", { hasText: /^1 Stellar transaction$/ }).waitFor({ timeout: 150_000 });
  const sealed = book.locator("[data-sealed]");
  await sealed.nth(2).waitFor({ state: "attached", timeout: 150_000 });
  assert.match(await page.locator("[data-clock]").innerText(), /[1-9]/);
  assert.equal(await book.locator("summary").filter({ hasText: "XLM" }).count(), 0);
  const id = BigInt((await book.getAttribute("data-id"))!);
  const receipt = await book.locator("a").evaluateAll((nodes) => nodes.map((a) => (a as HTMLAnchorElement).href));
  await page.reload();
  await sealed.nth(2).waitFor({ state: "attached", timeout: 30_000 });
  assert.equal(await book.getAttribute("data-id"), String(id));
  assert.deepEqual(await book.locator("a").evaluateAll((nodes) => nodes.map((a) => (a as HTMLAnchorElement).href)), receipt);
  assert.equal(await page.getByRole("slider").count(), 0);
  const before = await readTender(id);
  assert.equal(before.bids.length, 3);
  assert.deepEqual(await sealed.allTextContents(), before.bids.map((b) => [b.u, b.v, b.w].map(bytesToHex).join("")));
  await picture();
  await book.locator("summary").first().click();
  await fits();
  await book.locator("summary").first().click();
  await book.locator("strong").filter({ hasText: "XLM" }).nth(2).waitFor({ timeout: 250_000 });
  await picture();
  await page.locator('[data-paid="true"]').waitFor({ timeout: 250_000 });
  await fits();
  await picture();
  const after = await readTender(id);
  assert.ok(after.settled && after.winner === before.bids[0].bidder && !after.owed.length);
  assert.deepEqual(await book.locator("strong").allTextContents(), after.bids.map((b) => fromStroops(b.price!) + " XLM"));
  const links = await book.locator("a").evaluateAll((nodes) => nodes.map((a) => (a as HTMLAnchorElement).href));
  assert.ok(new Set(links).size >= 8 && links.every((href) => href.startsWith(TESTNET.explorer + "/tx/") && /[0-9a-f]{64}$/.test(href)));
  assert.deepEqual(errors, []);
  console.log("Three sealed prices opened and the winner was paid.", id, links);
} finally {
  await browser.close();
}
