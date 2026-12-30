import "./lib/polyfill";
import "@fontsource-variable/inclusive-sans/wght.css";
import "@fontsource/maple-mono/400.css";
import "@fontsource/maple-mono/600.css";
import "./styles.css";
import "./veil.css";
import "./rooms.css";
import "./infra.css";
import "./behind.css";
import "./random.css";
import "./cheat.css";
import "./agents.css";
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
import { LastRound } from "./components/Replay";
import { Docs } from "./pages/Docs";
import { Build } from "./pages/Build";
import { AgentsPage } from "./pages/Agents";
import { Demos } from "./pages/Demos";
import { Auction } from "./pages/Auction";
import { Rps } from "./pages/Rps";
import { OpenTenderPage } from "./pages/OpenTender";
import { TenderPage } from "./pages/Tender";
import { Random } from "./pages/Random";
import { Cheat } from "./pages/Cheat";

function ScrollTop() {
  const pathname = room(useLocation().pathname);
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

/** A demo gets its session's id in the address while it runs: the same page, so nothing fades. Nor does it between the trading servers. */
const room = (path: string) => /^\/demos\/(auction|rps|tender)/.exec(path)?.[0] ?? path.replace(/^\/trade\/(quick|encrypted)$/, "/trade");

function Pages() {
  const loc = useLocation();
  return (
    <RouteFade id={room(loc.pathname)}>
      <Routes location={loc}>
        <Route path="/" element={<Landing />} />
        <Route path="/random" element={<Random />} />
        <Route path="/cheat" element={<Cheat />} />
        <Route path="/explorer" element={<Explorer />} />
        <Route path="/explorer/verify" element={<VerifyPage />} />
        <Route path="/explorer/attestation" element={<Navigate to="/explorer?tab=attestations" replace />} />
        <Route path="/explorer/attestation/:hash" element={<AttestationPage />} />
        <Route path="/explorer/session/:id" element={<SessionPage />} />
        <Route path="/trade" element={<Trade />} />
        <Route path="/trade/quick" element={<Trade room="quick" />} />
        <Route path="/trade/encrypted" element={<Trade room="encrypted" />} />
        <Route path="/trade/encrypted/last" element={<LastRound />} />
        <Route path="/trade/:marketId" element={<Trade />} />
        <Route path="/build" element={<Build />} />
        <Route path="/demos" element={<Demos />} />
        <Route path="/demos/agents" element={<AgentsPage />} />
        <Route path="/demos/auction/:id?" element={<Auction />} />
        <Route path="/demos/open-tender" element={<OpenTenderPage />} />
        <Route path="/demos/tender/:id?" element={<TenderPage />} />
        <Route path="/demos/rps/:id?" element={<Rps />} />
        <Route path="/demos/perps" element={<Navigate to="/trade" replace />} />
        <Route path="/proof" element={<ProofPage />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/docs/:page" element={<Docs />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      {!/^\/(cheat|trade|demos\/)/.test(loc.pathname) && <Footer big={loc.pathname === "/"} />}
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
