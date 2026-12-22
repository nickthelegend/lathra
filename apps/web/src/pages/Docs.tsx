import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { BtnLink, Indicator, TapLink } from "../motion/kit";
import { Link, NavLink, Navigate, useParams } from "react-router-dom";
import { marked } from "marked";
import { Obj, type V2Name } from "../components/Art";
import { Reveal } from "../components/Kit";
import run from "../../../../docs/RUN.md?raw";
import architecture from "../../../../docs/ARCHITECTURE.md?raw";
import sdk from "../../../../docs/SDK.md?raw";
import security from "../../../../docs/SECURITY.md?raw";
import comparison from "../../../../docs/COMPARISON.md?raw";
import testing from "../../../../TESTING.md?raw";

const PAGES = [
  { slug: "run", title: "Run it", group: "Get started", file: "RUN.md", md: run, blurb: "One command, one round, test money." },
  { slug: "architecture", title: "Architecture", group: "Get started", file: "ARCHITECTURE.md", md: architecture, blurb: "What runs where: contract, enclave, beacon, oracle." },
  { slug: "sdk", title: "SDK", group: "Build", file: "SDK.md", md: sdk, blurb: "Hub, beacon, hybrid signatures, oracle and sealed orders." },
  { slug: "security", title: "Security", group: "Trust", file: "SECURITY.md", md: security, blurb: "What the contract enforces, and what it does not." },
  { slug: "comparison", title: "Comparison", group: "Trust", file: "COMPARISON.md", md: comparison, blurb: "Against dark pools, TEEs and randomness projects on Stellar." },
  { slug: "testing", title: "Testing", group: "Trust", file: "TESTING.md", md: testing, blurb: "152 tests, on-chain costs and FHE timings." },
];
const GROUPS = ["Get started", "Build", "Trust"];

const slugify = (t: string) => t.toLowerCase().replace(/<[^>]+>/g, "").replace(/&[a-z]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Repo-relative .md links become in-app links; h2s get ids for the on-page TOC. */
function render(md: string) {
  const toc: { id: string; text: string }[] = [];
  let html = marked.parse(md, { async: false }) as string;
  html = html
    .replace(/href="([^"]*?)([A-Z_]+\.md)(#[^"]*)?"/g, (all, _dir, file: string, hash = "") => {
      const p = PAGES.find((x) => x.file === file);
      return p ? `href="/docs/${p.slug}${hash}"` : all;
    })
    .replace(/<a href="http/g, '<a target="_blank" rel="noreferrer" href="http')
    .replace(/<h2>([\s\S]*?)<\/h2>/g, (_all, inner: string) => {
      const id = slugify(inner);
      toc.push({ id, text: inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'") });
      return `<h2 id="${id}">${inner}</h2>`;
    })
    .replace(/<pre><code(?: class="language-([a-z]+)")?>/g, (_all, lang?: string) => `<div class="code"><div class="code-head"><span>${lang ?? "text"}</span><button class="copy" type="button">Copy</button></div><pre><code>`)
    .replace(/<\/code><\/pre>/g, "</code></pre></div>")
    .replace(/<table>/g, '<div class="table-scroll"><table>')
    .replace(/<\/table>/g, "</table></div>");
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

const ART: Record<string, V2Name> = { run: "head-trade", architecture: "doc-architecture", sdk: "doc-sdk", security: "doc-security", comparison: "doc-comparison", testing: "doc-testing" };
const titleOf = (md: string) => /^# (.+)$/m.exec(md)?.[1] ?? "";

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

function Side({ page }: { page?: string }) {
  return (
    <nav className="docs-side" aria-label="Docs">
      <div className="docs-group">
        <span className="docs-group-label">Overview</span>
        <NavLink to="/docs" end aria-current={!page ? "page" : undefined}>{({ isActive }) => <>{isActive && <Indicator group="docs-active" />}<Obj name="head-docs" size={22} alt="" />All docs</>}</NavLink>
      </div>
      {GROUPS.map((g) => (
        <div className="docs-group" key={g}>
          <span className="docs-group-label">{g}</span>
          {PAGES.filter((x) => x.group === g).map((x) => (
            <NavLink key={x.slug} to={`/docs/${x.slug}`} aria-current={x.slug === page ? "page" : undefined}>{({ isActive }) => <>{isActive && <Indicator group="docs-active" />}<Obj name={ART[x.slug]} size={22} alt="" />{x.title}</>}</NavLink>
          ))}
        </div>
      ))}
      <div className="docs-src">
        <b>Straight from the repo</b>
        Every page is the repo's own markdown, rendered as is.
      </div>
    </nav>
  );
}

function DocsIndex() {
  return (
    <main className="docs">
      <Side />
      <div className="docs-main">
        <div className="docs-banner">
          <img src="/art/v2/docs-banner.webp" width={1600} height={1067} alt="" aria-hidden="true" />
          <div>
            <span className="eyebrow">Documentation</span>
            <h1>Build private sessions on Stellar.</h1>
          </div>
        </div>
        <p className="muted" style={{ maxWidth: "62ch", marginTop: 20, fontSize: 16 }}>
          How Lathra splits work between Soroban and an attested enclave, the TypeScript SDK, what the contract enforces, how it
          compares, and every test with its on-chain cost.
        </p>
        <div className="docs-index-grid">
          {PAGES.map((x, i) => (
            <TapLink key={x.slug} i={i} to={`/docs/${x.slug}`} className="doc-card">
              <Obj name={ART[x.slug]} size={88} alt="" />
              <span><span className="label">{x.group}</span><b>{x.title}</b><span>{x.blurb}</span></span>
            </TapLink>
          ))}
        </div>
      </div>
      <aside className="docs-toc" aria-label="Quick links">
        <span className="docs-group-label">Quick links</span>
        <Link to="/docs/sdk">Install the SDK</Link>
        <Link to="/explorer/verify">Verify a TDX quote</Link>
        <Link to="/trade">Open the terminal</Link>
      </aside>
    </main>
  );
}

export function Docs() {
  const { page } = useParams();
  const idx = PAGES.findIndex((x) => x.slug === page);
  const p = PAGES[idx];
  const doc = useMemo(() => (p ? render(p.md) : { html: "", toc: [] }), [p]);
  const ids = useMemo(() => doc.toc.map((t) => t.id), [doc]);
  const active = useActiveHeading(ids);
  if (!page) return <DocsIndex />;
  if (!p) return <Navigate to="/docs" replace />;
  const prev = PAGES[idx - 1];
  const next = PAGES[idx + 1];
  const words = p.md.split(/\s+/).length;
  return (
    <main className="docs">
      <Side page={page} />
      <div className="docs-main">
        <Reveal className="docs-hero" key={p.slug}>
          <div>
            <div className="docs-crumb"><Link to="/docs">Docs</Link><span aria-hidden="true">/</span><b>{p.group}</b></div>
            <h1>{titleOf(p.md) || p.title}</h1>
            <p className="lede">{p.blurb}</p>
            <div className="docs-tools">
              <span>{Math.max(1, Math.round(words / 230))} min read</span>
              <span className="mono">{p.file}</span>
              <span>{doc.toc.length} sections</span>
            </div>
          </div>
          <Obj name={ART[p.slug]} size={150} alt="" eager float />
        </Reveal>
        <article className="prose" onClick={onCopy} dangerouslySetInnerHTML={{ __html: doc.html }} />
        <nav className="docs-pager" aria-label="Previous and next page">
          {prev ? (
            <BtnLink to={`/docs/${prev.slug}`} className="pager prev"><Obj name={ART[prev.slug]} size={56} alt="" /><span className="label">Previous</span><b>{prev.title}</b><span className="dim small">{prev.blurb}</span></BtnLink>
          ) : <span />}
          {next ? (
            <BtnLink to={`/docs/${next.slug}`} className="pager next"><Obj name={ART[next.slug]} size={56} alt="" /><span className="label">Next</span><b>{next.title}</b><span className="dim small">{next.blurb}</span></BtnLink>
          ) : <span />}
        </nav>
      </div>
      <aside className="docs-toc" aria-label="On this page">
        <span className="docs-group-label">On this page</span>
        {doc.toc.map((t) => (
          <a key={t.id} href={`#${t.id}`} className={active === t.id ? "on" : ""} onClick={(e) => { e.preventDefault(); document.getElementById(t.id)?.scrollIntoView({ block: "start" }); history.replaceState(null, "", `#${t.id}`); }}>{t.text}</a>
        ))}
      </aside>
    </main>
  );
}
