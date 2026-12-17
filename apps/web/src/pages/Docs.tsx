import { useMemo } from "react";
import { NavLink, Navigate, useParams } from "react-router-dom";
import { marked } from "marked";
import architecture from "../../../../docs/ARCHITECTURE.md?raw";
import sdk from "../../../../docs/SDK.md?raw";
import security from "../../../../docs/SECURITY.md?raw";
import comparison from "../../../../docs/COMPARISON.md?raw";
import testing from "../../../../TESTING.md?raw";

const PAGES = [
  { slug: "architecture", title: "Architecture", file: "ARCHITECTURE.md", md: architecture },
  { slug: "sdk", title: "SDK", file: "SDK.md", md: sdk },
  { slug: "security", title: "Security", file: "SECURITY.md", md: security },
  { slug: "comparison", title: "Comparison", file: "COMPARISON.md", md: comparison },
  { slug: "testing", title: "Testing", file: "TESTING.md", md: testing },
];

/** Repo-relative .md links become in-app links. */
function render(md: string) {
  const html = marked.parse(md, { async: false }) as string;
  return html.replace(/href="([^"]*?)([A-Z_]+\.md)(#[^"]*)?"/g, (all, _dir, file: string, hash = "") => {
    const p = PAGES.find((x) => x.file === file);
    return p ? `href="/docs/${p.slug}${hash}"` : all;
  }).replace(/<a href="http/g, '<a target="_blank" rel="noreferrer" href="http');
}

export function Docs() {
  const { page = "architecture" } = useParams();
  const p = PAGES.find((x) => x.slug === page);
  const html = useMemo(() => (p ? render(p.md) : ""), [p]);
  if (!p) return <Navigate to="/docs" replace />;
  return (
    <main className="wrap docs">
      <nav className="docs-side" aria-label="Docs">
        {PAGES.map((x) => (
          <NavLink key={x.slug} to={`/docs/${x.slug}`} aria-current={x.slug === page ? "page" : undefined}>{x.title}</NavLink>
        ))}
      </nav>
      <article className="prose" dangerouslySetInnerHTML={{ __html: html }} />
    </main>
  );
}
