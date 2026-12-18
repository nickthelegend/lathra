import "./lib/polyfill";
import "@fontsource-variable/inclusive-sans/wght.css";
import "@fontsource/maple-mono/400.css";
import "@fontsource/maple-mono/600.css";
import "./styles.css";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { MotionRoot, RouteFade } from "./motion/kit";
import { Footer, Nav } from "./components/Chrome";
import { More } from "./components/Art";
import { Landing } from "./pages/Landing";
import { Explorer } from "./pages/Explorer";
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
  return (
    <main className="wrap" style={{ padding: "96px 20px" }}>
      <div className="state empty center">
        <More name="lantern-404" size={128} eager />
        <span className="tag">404</span>
        <h4>Nothing behind this veil</h4>
        <p>That page does not exist.</p>
      </div>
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
        <Route path="/explorer/attestation/:hash" element={<AttestationDetail />} />
        <Route path="/explorer/session/:id" element={<SessionDetail />} />
        <Route path="/trade" element={<Trade />} />
        <Route path="/trade/:marketId" element={<Trade />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/docs/:page" element={<Docs />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <Footer />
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
