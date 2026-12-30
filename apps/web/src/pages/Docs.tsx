import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { BtnLink, Reveal } from "../motion/kit";
import { Link, NavLink, Navigate, useParams } from "react-router-dom";
import { marked } from "marked";
import { Obj, type V2Name } from "../components/Art";
import vrf from "../../../../docs/VRF.md?raw";
import build from "../../../../docs/BUILD.md?raw";
import run from "../../../../docs/RUN.md?raw";
import architecture from "../../../../docs/ARCHITECTURE.md?raw";
import sdk from "../../../../docs/SDK.md?raw";
import mcp from "../../../../docs/MCP.md?raw";
import security from "../../../../docs/SECURITY.md?raw";
import comparison from "../../../../docs/COMPARISON.md?raw";
import testing from "../../../../TESTING.md?raw";

const PAGES = [
  { slug: "vrf", title: "Random numbers", file: "VRF.md", md: vrf },
  { slug: "build", title: "Build an app", file: "BUILD.md", md: build },
  { slug: "sdk", title: "SDK", file: "SDK.md", md: sdk },
  { slug: "mcp", title: "AI agents", file: "MCP.md", md: mcp },
  { slug: "architecture", title: "Architecture", file: "ARCHITECTURE.md", md: architecture },
  { slug: "security", title: "Security", file: "SECURITY.md", md: security },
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
function render(md: string, from: string) {
  const toc: { id: string; text: string }[] = [];
  let html = marked.parse(md, { async: false }) as string;
  html = html
    .replace(/(href|src)="(?!https?:|#|\/)([^"#]+)(#[^"]*)?"/g, (_all, at: string, path: string, hash = "") => {
      const url = new URL(path, REPO + from);
      const p = PAGES.find((x) => url.href === `${REPO}${x.file === "TESTING.md" ? "" : "docs/"}${x.file}`);
      return p ? `href="/docs/${p.slug}${hash}"` : `${at}="${url}${hash}"`;
    })
    .replace(/<a href="http/g, '<a target="_blank" rel="noreferrer" href="http')
    .replace(/<h2>([\s\S]*?)<\/h2>/g, (_all, inner: string) => {
      const id = slugify(inner);
      toc.push({ id, text: inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'") });
      return `<h2 id="${id}">${inner}</h2>`;
    })
    .replace(/<pre><code(?: class="language-([a-z]+)")?>/g, (_all, lang?: string) => `<div class="code"><div class="code-head"><span>${lang ?? "text"}</span><button class="copy" type="button">Copy</button></div><pre><code>`)
    .replace(/<\/code><\/pre>/g, "</code></pre></div>")
    .replace(/<table>[\s\S]*?<\/table>/g, (table) => `<div class="table-scroll">${nameCells(table)}</div>`);
  return { html, toc };
}

function useActiveHeading(ids: string[]) {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!("IntersectionObserver" in window) || !ids.length) return;
    const io = new IntersectionObserver(
      (es) => {
        const vis = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (vis[0]) setActive(vis[0].target.id);
      },
      { rootMargin: "-80px 0px -70% 0px" },
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, [ids]);
  return active;
}

const ART: Record<string, V2Name> = { vrf: "feat-beacon", build: "feat-tee", run: "head-trade", architecture: "doc-architecture", sdk: "doc-sdk", mcp: "head-verify", security: "doc-security", comparison: "doc-comparison", testing: "doc-testing" };

/** Copy buttons in rendered code blocks (event delegation: the markdown is plain HTML). */
async function onCopy(e: MouseEvent<HTMLElement>) {
  const b = (e.target as HTMLElement).closest("button.copy");
  if (!b) return;
  const code = b.closest(".code")?.querySelector("code")?.textContent ?? "";
  try {
    await navigator.clipboard.writeText(code);
    b.textContent = "Copied";
  } catch {
    b.textContent = "Copy failed";
  }
  setTimeout(() => { b.textContent = "Copy"; }, 1600);
}

function Side({ page }: { page: string }) {
  const nav = useRef<HTMLElement>(null);
  // on a phone this row scrolls sideways; keep the open page in sight
  useEffect(() => { nav.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [page]);
  return (
    <nav ref={nav} className="docs-side" aria-label="Docs">
      {PAGES.map((x) => (
        <NavLink key={x.slug} to={`/docs/${x.slug}`} className={({ isActive }) => (isActive ? "on" : "")}>{x.title}</NavLink>
      ))}
    </nav>
  );
}

/** Glass spines on a shelf; the one you reach for opens. */
function DocsIndex() {
  return (
    <main className="shelf4">
      <h1>Docs</h1>
      <nav className="spines4" aria-label="All docs">
        {PAGES.map((x) => <Link key={x.slug} to={`/docs/${x.slug}`} className="spine4"><Obj name={ART[x.slug]} size={220} alt="" eager /><b>{x.title}</b></Link>)}
      </nav>
    </main>
  );
}

export function Docs() {
  const { page } = useParams();
  const idx = PAGES.findIndex((x) => x.slug === page);
  const p = PAGES[idx];
  const doc = useMemo(() => (p ? render(p.md, p.file === "TESTING.md" ? p.file : `docs/${p.file}`) : { html: "", toc: [] }), [p]);
  const ids = useMemo(() => doc.toc.map((t) => t.id), [doc]);
  const active = useActiveHeading(ids);
  if (!page) return <DocsIndex />;
  if (!p) return <Navigate to="/docs" replace />;
  const prev = PAGES[idx - 1];
  const next = PAGES[idx + 1];
  return (
    <main className="docs">
      <Side page={page} />
      <div className="docs-main">
        <Reveal className="docs-hero" key={p.slug}>
          <h1>{p.title}</h1>
          <Obj name={ART[p.slug]} size={220} alt="" eager />
        </Reveal>
        <article className="prose" onClick={onCopy} dangerouslySetInnerHTML={{ __html: doc.html }} />
        <nav className="docs-pager" aria-label="Previous and next page">
          {prev ? <BtnLink to={`/docs/${prev.slug}`} className="prev">← {prev.title}</BtnLink> : <span />}
          {next && <BtnLink to={`/docs/${next.slug}`} className="next">{next.title} →</BtnLink>}
        </nav>
      </div>
      <aside className="docs-toc" aria-label="On this page">
        {doc.toc.map((t) => (
          <a key={t.id} href={`#${t.id}`} className={active === t.id ? "on" : ""} onClick={(e) => { e.preventDefault(); document.getElementById(t.id)?.scrollIntoView({ block: "start" }); history.replaceState(null, "", `#${t.id}`); }}>{t.text}</a>
        ))}
      </aside>
    </main>
  );
}
