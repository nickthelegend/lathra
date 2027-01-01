import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { BtnLink, Reveal } from "../motion/kit";
import { Link, NavLink, Navigate, useLocation, useParams } from "react-router-dom";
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

/** The ways in, the five parts, and the rest. */
const SHELVES = [["Start", ["build", "sdk"]], ["Privacy", ["fhe", "machine", "zk", "time-lock", "vrf"]], ["Reference", ["architecture", "security", "mcp", "comparison", "run", "testing"]]] as const;
function DocsIndex() {
  const title = (slug: string) => PAGES.find((x) => x.slug === slug)!.title;
  return (
    <main className="shelf7">
      <h1>Docs</h1>
      <nav aria-label="All docs">
        {SHELVES.map(([name, slugs]) => (
          <section key={name}>
            <h2>{name}</h2>
            {slugs.map((slug) => <Link key={slug} to={`/docs/${slug}`}><b>{title(slug)}</b></Link>)}
            {name === "Start" && <><Link to="/proof"><b>Proof on Stellar</b></Link><Link to="/cheat"><b>Attack it</b></Link></>}
          </section>
        ))}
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
