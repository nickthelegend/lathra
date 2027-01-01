import "./lib/polyfill";
import "@fontsource-variable/inclusive-sans/wght.css";
import "@fontsource/maple-mono/400.css";
import "@fontsource/maple-mono/600.css";
import "./styles.css";
import "./veil.css";
import "./infra.css";
import "./random.css";
import "./ui.css";
import "./desk.css";
import "./play.css";
import "./data.css";
import "./code.css";
import { StrictMode, Suspense, lazy, useEffect } from "react";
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
import { PAGES } from "./lib/docs";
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
import { SHOWN } from "./lib/ends";
import { NumberField, weave } from "./ui/cells";

/** With its editor, so nobody else loads it. */
const Fhe = lazy(() => import("./pages/Fhe"));

weave(SHOWN.proof);

const TITLES: Record<string, string> = {
  "/": "Privacy infrastructure for Stellar", "/fhe": "Run code on encrypted numbers", "/random": "Random numbers", "/cheat": "Attack it",
  "/build": "Build with Lathra", "/demos": "Demos", "/demos/agents": "Bots bid for a job",
  "/demos/auction": "Sealed auction", "/demos/open-tender": "Open tender", "/demos/tender": "Sealed tender",
  "/demos/rps": "Rock paper scissors", "/trade": "Private perps", "/trade/quick": "Quick perps",
  "/trade/encrypted": "Encrypted perps", "/trade/encrypted/last": "Last encrypted round",
  "/explorer": "Explorer", "/explorer/verify": "Verify a quote", "/proof": "Proof", "/docs": "Docs",
  ...Object.fromEntries(PAGES.map((p) => ["/docs/" + p.slug, p.title + " · Docs"])),
};
function pageTitle(path: string) {
  const base = path.replace(/\/$/, "") || "/";
  if (TITLES[base]) return TITLES[base];
  const id = base.split("/").at(-1)!;
  if (base.startsWith("/explorer/session/")) return "Round " + id;
  if (base.startsWith("/explorer/attestation/")) return "Quote " + id.slice(0, 8);
  if (base.startsWith("/trade/")) return "Private perps · " + id;
  return TITLES[room(base)] ? TITLES[room(base)] + " · " + id : "Page not found";
}

function ScrollTop() {
  const loc = useLocation();
  const pathname = room(loc.pathname);
  useEffect(() => {
    document.title = pageTitle(loc.pathname) + " · Lathra";
  }, [loc.pathname]);
  useEffect(() => {
    if (!loc.hash) window.scrollTo(0, 0);
  }, [pathname, loc.hash]);
  return null;
}

/** One line, one way back. */
function NotFound() {
  return (
    <main className="lost4">
      <NumberField number={404} step={null} hex={SHOWN.proof} cols={innerWidth < 861 ? 19 : 33} rows={innerWidth < 861 ? 25 : 13} />
      <h1>Nothing here.</h1>
      <BtnLink className="btn4 hot xl" to="/">Back</BtnLink>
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
        <Route path="/fhe" element={<Suspense fallback={<main className="fx" />}><Fhe /></Suspense>} />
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
      <Footer big={loc.pathname === "/"} />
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
