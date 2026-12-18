import { useEffect, useMemo, useState } from "react";
import { BtnLink, Indicator } from "../motion/kit";
import { Link, NavLink, Navigate, useParams } from "react-router-dom";
import { marked } from "marked";
import { More, type MoreName } from "../components/Art";
import architecture from "../../../../docs/ARCHITECTURE.md?raw";
import sdk from "../../../../docs/SDK.md?raw";
import security from "../../../../docs/SECURITY.md?raw";
import comparison from "../../../../docs/COMPARISON.md?raw";
import testing from "../../../../TESTING.md?raw";

const PAGES = [
  { slug: "architecture", title: "Architecture", group: "Get started", file: "ARCHITECTURE.md", md: architecture, blurb: "What runs where: contract, enclave, beacon, oracle." },
  { slug: "sdk", title: "SDK", group: "Build", file: "SDK.md", md: sdk, blurb: "Hub, beacon, hybrid signatures, oracle and sealed orders." },
  { slug: "security", title: "Security", group: "Trust", file: "SECURITY.md", md: security, blurb: "What the contract enforces, and what it does not." },
  { slug: "comparison", title: "Comparison", group: "Trust", file: "COMPARISON.md", md: comparison, blurb: "Against dark pools, TEEs and randomness projects on Stellar." },
  { slug: "testing", title: "Testing", group: "Trust", file: "TESTING.md", md: testing, blurb: "122 tests, on-chain costs and FHE timings." },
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

export function Docs() {
  const { page = "architecture" } = useParams();
  const idx = PAGES.findIndex((x) => x.slug === page);
  const p = PAGES[idx];
  const doc = useMemo(() => (p ? render(p.md) : { html: "", toc: [] }), [p]);
  const ids = useMemo(() => doc.toc.map((t) => t.id), [doc]);
  const active = useActiveHeading(ids);
  if (!p) return <Navigate to="/docs" replace />;
  const prev = PAGES[idx - 1];
  const next = PAGES[idx + 1];
  return (
    <main className="docs">
      <nav className="docs-side" aria-label="Docs">
        {GROUPS.map((g) => (
          <div className="docs-group" key={g}>
            <span className="docs-group-label">{g}</span>
            {PAGES.filter((x) => x.group === g).map((x) => (
              <NavLink key={x.slug} to={`/docs/${x.slug}`} aria-current={x.slug === page ? "page" : undefined}>{({ isActive }) => <>{isActive && <Indicator group="docs-active" />}{x.title}</>}</NavLink>
            ))}
          </div>
        ))}
        <div className="docs-card">
          <img src="/art/kit/st-lantern.png" width={44} height={57} alt="" aria-hidden="true" />
          <p>Every doc here is the repo's own markdown, rendered as is.</p>
        </div>
      </nav>
      <div className="docs-main">
        <div className="docs-top">
          <div className="docs-crumb mono"><span>Docs</span> / <span>{p.group}</span></div>
          <More key={p.slug} name={`doc-${p.slug}` as MoreName} size={96} className="docs-spot" eager />
        </div>
        <article className="prose" dangerouslySetInnerHTML={{ __html: doc.html }} />
        <nav className="docs-pager" aria-label="Previous and next page">
          {prev ? (
            <BtnLink to={`/docs/${prev.slug}`} className="pager prev"><span className="label">Previous</span><b>{prev.title}</b><span className="dim small">{prev.blurb}</span></BtnLink>
          ) : <span />}
          {next ? (
            <BtnLink to={`/docs/${next.slug}`} className="pager next"><span className="label">Next</span><b>{next.title}</b><span className="dim small">{next.blurb}</span></BtnLink>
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
