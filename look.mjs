import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
const out = process.argv[2]; mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: "chrome", headless: true });
const words = `(() => { const m = document.querySelector("main"); const t = m.innerText.replace(/[{}"\\[\\]:,]/g, " "); const big = t.split(/\\s+/).filter((w) => /[A-Za-z]/.test(w) && w.length < 24); return big.length; })()`;
const small = `[...document.querySelectorAll("main *")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) > 0 && parseFloat(getComputedStyle(e).fontSize) < 13).map((e) => e.className + ":" + e.textContent.slice(0, 20))`;
async function play(w, h, name, opts = {}) {
  const c = await b.newContext({ viewport: { width: w, height: h }, ...opts }), p = await c.newPage(), t0 = Date.now();
  const log = (...a) => console.log(name, ((Date.now() - t0) / 1000).toFixed(0) + "s", ...a);
  p.on("pageerror", (e) => log("PAGEERROR", e.message.slice(0, 300)));
  p.on("console", (m) => m.type() === "error" && log("console", m.text().slice(0, 160)));
  const pic = async (n) => {
    await p.screenshot({ path: `${out}/${name}-${n}.png` });
    const o = await p.evaluate("[document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]");
    log(n, "|", (await p.innerText(".ag h1")).replace(/\n/g, " "), "| words", await p.evaluate(words), o[0] > 0 ? "OVERFLOW " + o[0] : "", o[1] > 0 ? "scroll " + o[1] : "", (await p.evaluate(small)).join("; "));
  };
  const pull = async (n) => { await p.click(".pull"); await p.waitForTimeout(1500); await pic(n); await p.click(".pull"); await p.waitForTimeout(700); };
  try {
    await p.goto("http://localhost:5180/demos/agents", { waitUntil: "domcontentloaded" });
    await p.waitForSelector(".ag h1"); await p.waitForTimeout(2500); await pic("0");
    const press = () => p.click(".ag-foot .hot");
    const ready = (n) => p.waitForFunction((n) => document.querySelector(".ag")?.dataset.at === n && !document.querySelector(".ag-foot .hot.busy"), String(n), { timeout: 150000 });
    await press(); await p.waitForTimeout(1500); await pic("1-busy"); await ready(1); await p.waitForTimeout(900); await pic("1"); await pull("1-behind");
    await press(); await p.waitForTimeout(700); await pic("2-busy"); await ready(2); await p.waitForTimeout(900); await pic("2");
    await press(); await p.waitForTimeout(900); await pic("3-busy"); await ready(3); for (const ms of [600, 600, 700, 700, 900]) { await p.waitForTimeout(ms); await p.screenshot({ path: `${out}/${name}-3-burn-${Date.now() % 100000}.png` }); } await p.waitForTimeout(1500); await pic("3"); await pull("3-behind");
    if (w === 1440) { await p.setViewportSize({ width: 1440, height: 660 }); await p.waitForTimeout(900); await p.screenshot({ path: `${out}/low-3.png` }); await p.setViewportSize({ width: 1040, height: 900 }); const st = await p.addStyleTag({ content: ".ag-rail, .ag-foot { visibility: hidden !important }" }); await p.waitForTimeout(900); await p.screenshot({ path: `${out}/tile.png`, clip: { x: 0, y: 78, width: 1040, height: 790 } }); await st.evaluate((e) => e.remove()); await p.setViewportSize({ width: 1440, height: 900 }); await p.waitForTimeout(500); }
    await p.click(".ag-rail li:nth-child(2) button"); await p.waitForTimeout(700); await pull("2-behind"); await press(); await p.waitForTimeout(600); await pic("3-again");
    await press(); await ready(4); await p.waitForTimeout(900); await pic("4"); await p.click("text=Lie: name another winner"); await p.waitForSelector(".ag-lie", { timeout: 80000 }); await p.waitForTimeout(500); await pic("4-lie"); await pull("4-behind");
    await press(); await p.waitForTimeout(4000); await pic("5-busy"); await ready(5); await p.waitForTimeout(1500); await pic("5"); await pull("5-behind");
    await press(); await ready(6); await p.waitForTimeout(900); if (process.env.ENC) { await p.waitForSelector(".ag-purse", { timeout: 40000 }); await p.waitForTimeout(1300); await pic("6-purse"); await p.click("text=Open it"); await p.waitForSelector(".ag-peek", { timeout: 30000 }); await p.waitForTimeout(400); } await pic("6"); await pull("6-behind");
    await press(); await p.waitForTimeout(1500); await pic("7"); await pull("7-behind");
    await press(); await p.waitForTimeout(1500); await pic("8");
    log("links", JSON.stringify(await p.evaluate("[...document.querySelectorAll('.ag-receipt a')].map((a) => a.previousSibling.textContent + ' ' + a.href.split('/').pop())")));
    await p.reload(); await p.waitForTimeout(2500); await pic("8-reload");
  } catch (e) { log("FAILED", e.message.split("\n")[0]); await p.screenshot({ path: `${out}/${name}-failed.png` }); process.exitCode = 1; }
  await c.close();
}
async function auto(w, h, name, opts) {
  const c = await b.newContext({ viewport: { width: w, height: h }, ...opts }), p = await c.newPage(), t0 = Date.now();
  await p.goto("http://localhost:5180/demos/agents"); await p.waitForTimeout(1500); await p.click("text=Play it all");
  let last = "";
  while (Date.now() - t0 < 240000) { const s = await p.evaluate("document.querySelector('.ag').dataset.at + (document.querySelector('.ag').dataset.open ? ' behind' : '')"); if (s !== last) console.log(name, ((Date.now() - t0) / 1000).toFixed(0) + "s", (last = s), await p.innerText(".ag h1")); if (s.startsWith("8")) break; await p.waitForTimeout(250); }
  await p.waitForTimeout(1500); await p.screenshot({ path: `${out}/${name}.png` }); await c.close();
}
await Promise.all([play(1440, 900, "1440"), play(390, 844, "390", { deviceScaleFactor: 2, isMobile: true, hasTouch: true })]);
await auto(1366, 650, "auto-1366", { reducedMotion: "reduce" });
for (const [w, h] of [[1440, 900], [390, 844]]) { const p = await b.newPage({ viewport: { width: w, height: h } }); for (const [n, path] of [["demos", "/demos"], ["home", "/"]]) { await p.goto("http://localhost:5180" + path); await p.waitForTimeout(2500); if (n === "home") await p.locator(".built5").scrollIntoViewIfNeeded(); await p.waitForTimeout(1500); await p.screenshot({ path: `${out}/${n}-${w}.png` }); } await p.close(); }
await b.close();
