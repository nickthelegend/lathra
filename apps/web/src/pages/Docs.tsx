import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { BtnLink, Reveal } from "../motion/kit";
import { Link, NavLink, Navigate, useLocation, useParams } from "react-router-dom";
import { Obj, type V2Name } from "../components/Art";
import { PAGES, render } from "../lib/docs";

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
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash || !p) return;
    const target = document.getElementById(hash.slice(1));
    target?.closest("h1,h2,h3,h4,h5,h6")?.scrollIntoView({ block: "start" });
  }, [hash, p]);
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
