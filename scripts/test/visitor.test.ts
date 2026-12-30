import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import ts from "typescript";
import { PAGES, render } from "../../apps/web/src/lib/docs.js";
import { plain } from "../../apps/web/src/lib/plain.js";
import { archive, merged } from "../../apps/web/src/lib/transactions.js";

it("resolves every internal fragment in the rendered guides and page links without a browser", () => {
  const pages = new Map(PAGES.map((p) => ["/docs/" + p.slug, render(p.md, p.file === "TESTING.md" ? p.file : "docs/" + p.file)]));
  const links: string[] = [];
  for (const [path, { html, toc }] of pages) {
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size, path).toBe(ids.length);
    for (const h of toc) links.push(path + "#" + h.id);
    for (const [, href] of html.matchAll(/href="([^"]*#[^"]+)"/g)) {
      const url = new URL(href, "https://lathra-stellar.vercel.app" + path);
      if (url.origin === "https://lathra-stellar.vercel.app") links.push(url.pathname + url.hash);
    }
  }
  const src = "apps/web/src";
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file)) continue;
    const code = readFileSync(join(src, file), "utf8");
    for (const [link] of code.matchAll(/\/docs\/[\w-]+#[\w-]+/g)) links.push(link);
  }
  links.push("/docs/security#the-auction-39-s-proof", "/docs/security#the-auctions-proof", "/docs/sdk#limits");
  expect(links.filter((link) => {
    const [path, id] = link.split("#");
    return !pages.get(path)?.html.includes(` id="${decodeURIComponent(id)}"`);
  })).toEqual([]);
});

it("compiles the landing's perps source against the current SDK", () => {
  const file = "apps/web/src/lib/perps-example.ts";
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { "@lathra/sdk": ["./packages/sdk/src/index.ts"] }, strict: true, skipLibCheck: true, noEmit: true,
  });
  expect(ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))).toEqual([]);
  expect(readFileSync("apps/web/src/components/Run.tsx", "utf8")).toContain("perps-example.ts?raw");
}, 30_000);

it("keeps the newest event once and retains saved entries without hashes", () => {
  const rows = archive([{ tx: "a", at: "2026-01-02", label: "deposit" }, { tx: null, at: "2026-01-01", label: "setup" }]);
  const draw = "03369a13cccfe5dae12dd1ff7d3df86abf22235f9cc54a646d92b3133896aef8";
  expect(archive([{ tx: "c", at: "2026-12-26", label: "vrf draw, by a server", result: draw }])[0])
    .toMatchObject({ kind: "beacon", name: "Draw", draw });
  const latest = { ...rows[0], tx: "b", at: rows[0].at + 10 };
  expect(merged(rows, [latest, latest, rows[0]]).map((r) => r.tx)).toEqual(["b", "a", null]);
});

it("keeps connection details out of visitor errors without hiding a contract refusal", () => {
  for (const message of ["https://server.example does not answer: Failed to fetch", "Error at https://server.example/path", "NetworkError", "Load failed", "fetch failed", "Our server doesn’t answer."])
    expect(plain(message)).toBe("Not connected");
  expect(plain("the session failed")).toBe("This round stopped.");
});
