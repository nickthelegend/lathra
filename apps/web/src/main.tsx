import "./lib/polyfill";
import "@fontsource-variable/inclusive-sans/wght.css";
import "@fontsource/maple-mono/400.css";
import "@fontsource/maple-mono/600.css";
import "./styles.css";
import "./veil.css";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { MotionRoot, RouteFade } from "./motion/kit";
import { Footer, Nav } from "./components/Chrome";
import { Obj } from "./components/Art";
import { BtnLink } from "./motion/kit";
import { Landing } from "./pages/Landing";
import { ProofPage } from "./pages/Proof";
import { Explorer, VerifyPage } from "./pages/Explorer";
import { AttestationDetail, SessionDetail } from "./pages/Detail";
import { Trade } from "./pages/Trade";
import { Docs } from "./pages/Docs";

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function NotFound() {
  const { pathname } = useLocation();
  return (
    <main className="wrap nf">
      <div className="state empty center">
        <Obj name="lost-404" size={160} className="st-art lg" eager float alt="An unlit lantern standing alone" />
        <span className="tag">404</span>
        <h4 style={{ fontSize: 28, letterSpacing: "-0.02em" }}>Nothing behind this veil</h4>
        <p>There is no page at <code>{pathname}</code>. Sessions and attestations live under the explorer.</p>
        <div className="st-act"><BtnLink className="btn primary" to="/">Back home</BtnLink></div>
      </div>
      <nav className="nf-links" aria-label="Where to go">
        <Link to="/trade"><Obj name="head-trade" size={48} alt="" /><span><b>Trade</b><span>XLM-PERP, sealed</span></span></Link>
        <Link to="/explorer"><Obj name="head-explorer" size={48} alt="" /><span><b>Explorer</b><span>Read SessionHub live</span></span></Link>
        <Link to="/docs"><Obj name="head-docs" size={48} alt="" /><span><b>Docs</b><span>Architecture to tests</span></span></Link>
      </nav>
    </main>
  );
}

function Pages() {
  const loc = useLocation();
  return (
    <RouteFade id={loc.pathname}>
      <Routes location={loc}>
        <Route path="/" element={<Landing />} />
        <Route path="/explorer" element={<Explorer />} />
        <Route path="/explorer/verify" element={<VerifyPage />} />
        <Route path="/explorer/attestation" element={<Navigate to="/explorer?tab=attestations" replace />} />
        <Route path="/explorer/attestation/:hash" element={<AttestationDetail />} />
        <Route path="/explorer/session/:id" element={<SessionDetail />} />
        <Route path="/trade" element={<Trade />} />
        <Route path="/trade/:marketId" element={<Trade />} />
        <Route path="/proof" element={<ProofPage />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/docs/:page" element={<Docs />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      {!loc.pathname.startsWith("/trade") && <Footer big={loc.pathname === "/"} />}
    </RouteFade>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionRoot>
      <BrowserRouter>
        <ScrollTop />
        <Nav />
        <Pages />
      </BrowserRouter>
    </MotionRoot>
  </StrictMode>,
);
