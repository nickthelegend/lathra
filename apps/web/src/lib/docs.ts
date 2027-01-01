import { marked } from "marked";
import vrf from "../../../../docs/VRF.md?raw";
import fhe from "../../../../docs/FHE.md?raw";
import zk from "../../../../docs/ZK.md?raw";
import phala from "../../../../docs/PHALA.md?raw";
import lock from "../../../../docs/OPEN-TENDER.md?raw";
import build from "../../../../docs/BUILD.md?raw";
import run from "../../../../docs/RUN.md?raw";
import architecture from "../../../../docs/ARCHITECTURE.md?raw";
import sdk from "../../../../docs/SDK.md?raw";
import mcp from "../../../../docs/MCP.md?raw";
import security from "../../../../docs/SECURITY.md?raw";
import comparison from "../../../../docs/COMPARISON.md?raw";
import testing from "../../../../TESTING.md?raw";

export const PAGES = [
  { slug: "build", title: "Build an app", file: "BUILD.md", md: build },
  { slug: "sdk", title: "SDK", file: "SDK.md", md: sdk },
  { slug: "fhe", title: "Encrypted accounts", file: "FHE.md", md: fhe },
  { slug: "machine", title: "Secure machine", file: "PHALA.md", md: phala },
  { slug: "zk", title: "Zero-knowledge", file: "ZK.md", md: zk },
  { slug: "time-lock", title: "Time lock", file: "OPEN-TENDER.md", md: lock },
  { slug: "vrf", title: "Random numbers", file: "VRF.md", md: vrf },
  { slug: "architecture", title: "Architecture", file: "ARCHITECTURE.md", md: architecture },
  { slug: "security", title: "Security", file: "SECURITY.md", md: security },
  { slug: "mcp", title: "AI agents", file: "MCP.md", md: mcp },
  { slug: "comparison", title: "Comparison", file: "COMPARISON.md", md: comparison },
  { slug: "run", title: "Run it", file: "RUN.md", md: run },
  { slug: "testing", title: "Testing", file: "TESTING.md", md: testing },
];

const slugify = (t: string) => t.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Each cell carries its column's name, so a phone can stack the row and still say what each value is. */
function nameCells(table: string) {
  const heads = [...table.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").replace(/"/g, "&quot;"));
  return table.replace(/<tr>[\s\S]*?<\/tr>/g, (row) => {
    let i = 0;
    return row.replace(/<td/g, () => `<td data-name="${heads[i++] ?? ""}"`);
  });
}

const REPO = "https://github.com/nickthelegend/lathra/blob/main/";
/** Links between the docs open here, any other file of the repo on GitHub; h2s get ids for the on-page TOC. */
export function render(md: string, from: string) {
  const used = new Set<string>();
  const toc: { id: string; text: string }[] = [];
  let html = marked.parse(md, { async: false }) as string;
  html = html
    .replace(/(href|src)="(?!https?:|#|\/)([^"#]+)(#[^"]*)?"/g, (_all, at: string, path: string, hash = "") => {
      const url = new URL(path, REPO + from);
      const p = PAGES.find((x) => url.href === `${REPO}${x.file === "TESTING.md" ? "" : "docs/"}${x.file}`);
      return p ? `href="/docs/${p.slug}${hash}"` : `${at}="${url}${hash}"`;
    })
    .replace(/<a href="http/g, '<a target="_blank" rel="noreferrer" href="http')
    .replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_all, level: string, inner: string) => {
      const text = inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#(?:39|x27);|&apos;/gi, "'");
      const base = slugify(text.replace(/['’]/g, ""));
      let id = base;
      for (let i = 1; used.has(id); i++) id = base + "-" + i;
      used.add(id);
      if (level === "2") toc.push({ id, text });
      const legacy = slugify(inner);
      const alias = level === "2" && legacy !== id && !used.has(legacy) ? `<span id="${legacy}"></span>` : "";
      if (alias) used.add(legacy);
      return `<h${level} id="${id}">${alias}${inner}</h${level}>`;
    })
    .replace(/<pre><code(?: class="language-([a-z]+)")?>/g, (_all, lang?: string) => `<div class="code"><div class="code-head"><span>${lang ?? "text"}</span><button class="copy" type="button">Copy</button></div><pre><code>`)
    .replace(/<\/code><\/pre>/g, "</code></pre></div>")
    .replace(/<table>[\s\S]*?<\/table>/g, (table) => `<div class="table-scroll">${nameCells(table)}</div>`);
  return { html, toc };
}
