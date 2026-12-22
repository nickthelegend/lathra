import "./lib/polyfill";
import "@fontsource-variable/inclusive-sans/wght.css";
import "@fontsource/maple-mono/400.css";
import "@fontsource/maple-mono/600.css";
import "./styles.css";
import "./veil.css";
import "./rooms.css";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { MotionRoot, RouteFade } from "./motion/kit";
import { Footer, Nav } from "./components/Chrome";
import { BtnLink } from "./motion/kit";
import { Landing } from "./pages/Landing";
import { ProofPage } from "./pages/Proof";
import { Explorer } from "./pages/Explorer";
import { VerifyPage } from "./pages/Verify";
import { AttestationPage } from "./pages/Attestation";
import { SessionPage } from "./pages/Session";
import { Trade } from "./pages/Trade";
import { Docs } from "./pages/Docs";

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** The lantern is out: one line, one way back. */
function NotFound() {
  return (
    <main className="lost4">
      <img src="/art/v3/scene-lost.webp" alt="An unlit lantern beside a curtain" width={1536} height={1024} />
      <h1>Nothing back here.</h1>
      <BtnLink className="btn4 hot xl" to="/">Back to the light</BtnLink>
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
        <Route path="/explorer/attestation/:hash" element={<AttestationPage />} />
        <Route path="/explorer/session/:id" element={<SessionPage />} />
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
