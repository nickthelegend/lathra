/** What Lathra gives a Stellar app: random numbers with a proof, then secrets, then everything around them. */
import { useEffect, useState } from "react";
import { APPS, DEMOS, START, Theirs, Yours, useSealed, useTurns, type App, type Demo, type Said } from "../components/Minis";
import { Draw, Press } from "../components/Draw";
import { useRandom } from "../lib/random";
import { Gets } from "../components/Gets";
import { CheckLink, Code, Snippet, tenderRows } from "../components/Run";
import { Asking } from "../components/Tender";
import { usePlace } from "../lib/place";
import { MACHINE } from "../lib/machines";
import { NET, txUrl } from "../lib/net";
import { TENDER } from "../lib/hosted";
import { priceOf, useTender } from "../lib/tender";
import { Switch } from "../components/Veil";
import { AnimatePresence, BtnLink, EASE, TapLink, motion, usePulse, useReducedMotion } from "../motion/kit";

export function Landing() {
  return (
    <main className="land">
      <Hero />
      <Secret />
      <Gets />
      <Five />
      <Built apps={["agents", ...ORDER]} />
      <Operator />
    </main>
  );
}

/** The apps on this page, after the agents' job. /demos has them all. */
const ORDER = ["auction", "perps"] as const satisfies Demo[];

/** A random number with a proof, drawn on the first screen: the lines for it, the number, and its three transactions. */
function Hero() {
  const r = useRandom();
  return (
    <section className="h5 num5">
      <h1>Random numbers <br className="tight" />and secrets <br className="wide" />for <br className="tight" />any Stellar app.</h1>
      <div className="row4 mid h5-act">
        <Press r={r} tells />
        <BtnLink className="btn4 xl" to="/build">Build</BtnLink>
        <BtnLink className="btn4 xl" to="/cheat">Try to cheat</BtnLink>
      </div>
      <Draw />
    </section>
  );
}

/** What you write, what the player sees, and, behind the curtain, what the network gets. Every change is sealed again, for real, in this browser. */
function Secret() {
  const [touched, setTouched] = useState(false);
  const [app, setApp] = useTurns(ORDER, touched);
  const [said, setSaid] = useState<Said>(START);
  const sealed = useSealed(said[app], app);
  const cloth = usePulse<HTMLDivElement>(sealed.eph);
  const take = () => setTouched(true);
  return (
    <section className="h5 secret5" onPointerDown={take} onKeyDown={take}>
      <h2 className="h5-head">It keeps a secret, too.</h2>
      <div className="h5-stage" data-app={app}>
        <div className="h5-side src">
          <h3>You write{app === "perps" && <small>older client</small>}</h3>
          <Swap id={app}><Snippet app={app} said={said} /></Swap>
        </div>
        <div className="h5-side you">
          <h3>The player sees</h3>
          <Swap id={app}><Yours id="hero-side" app={app} said={said} set={(s) => (take(), setSaid(s))} /></Swap>
        </div>
        <div className="h5-cloth" ref={cloth} aria-hidden="true" />
        <div className="h5-side net">
          <h3>The network sees</h3>
          <Swap id={app}><Theirs app={app} sealed={sealed} /></Swap>
        </div>
      </div>
      <Switch id="hero-app" label="App" className="h5-apps" value={app} onChange={setApp} options={ORDER.map((d) => [d, <><span className="wide">{DEMOS[d].name}</span><span className="tight">{DEMOS[d].short}</span></>] as const)} />
    </section>
  );
}
function Swap({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={id} className="h5-app" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.28, ease: EASE }}>{children}</motion.div>
    </AnimatePresence>
  );
}

/** The five calls beside themselves, running. */
function Five() {
  const play = useTender();
  return (
    <section className="five5" id="calls">
      <h2>Now run it.</h2>
      <div className="five-in">
        <Code p={play.p} rows={tenderRows(TENDER, priceOf(play.p) ?? "6.5")} />
        <Asking {...play} />
      </div>
      <BtnLink className="btn4 xl" to="/build">Open the whole example</BtnLink>
    </section>
  );
}

const SHOTS: Record<App, [src: string, alt: string]> = {
  agents: ["/art/shots/agents.webp", "Three bots offered for a job. The lowest one's envelope is open; the other two are gone, and their prices were never told"],
  quick: ["/art/v6/scene-chairs.webp", "School chairs on stage before the prices open"],
  tender: ["/art/shots/tender.webp", "The sealed tender after a theft was tried: refused by Stellar, and what the other companies offered stays behind a curtain"],
  auction: ["/art/shots/auction.webp", "The auction after the draw: sold for 15.76 XLM, and what each bot bid stays behind a curtain"],
  rps: ["/art/shots/rps.webp", "Rock paper scissors: two chrome hands, paper beats rock"],
  perps: ["/art/shots/trade.webp", "The trading page: a chart, and the order book behind a curtain"],
};
/** Apps on one engine, each as it really looks. */
export function Built({ head = "Built on Lathra", apps }: { head?: string; apps: readonly App[] }) {
  return (
    <section className="built5">
      <h2>{head}</h2>
      <div className={`built-in n${apps.length}`}>
        {apps.map((d) => (
          <TapLink key={d} className={`b-${d}`} to={APPS[d].to}>
            <Shot src={SHOTS[d][0]} alt={SHOTS[d][1]} />
            <b>{APPS[d].name}{apps.includes("quick") && (d === "tender" || d === "quick") &&
              <small>{d === "tender" ? "Losers stay secret" : "Nobody can look early"}</small>}</b>
          </TapLink>
        ))}
      </div>
    </section>
  );
}
const Shot = ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} width={1440} height={900} loading="lazy" />;

/** Practice and attested in one place: the same box, clear or sealed. Our public server is the clear one. */
function Operator() {
  const [picked, setV] = useState<"practice" | "attested" | null>(null);
  /** a machine that runs now and has just passed the check in this browser */
  const at = usePlace();
  const v = picked ?? (at?.attested ? "attested" : "practice");
  const reduce = useReducedMotion();
  const clear = v === "practice";
  useEffect(() => void (new Image().src = "/art/v3/box-sealed.webp"), []);
  return (
    <section className="scene4 oper">
      <motion.img src="/art/v3/box-clear.webp" alt="A clear glass box: the slips inside can be read" width={1536} height={1024} loading="lazy" animate={{ opacity: clear ? 1 : 0 }} transition={{ duration: reduce ? 0 : 0.5 }} aria-hidden={!clear} />
      <motion.img src="/art/v3/box-sealed.webp" alt="The same box, sealed and opaque" width={1536} height={1024} loading="lazy" initial={{ opacity: 0 }} animate={{ opacity: clear ? 0 : 1 }} transition={{ duration: reduce ? 0 : 0.5 }} aria-hidden={clear} />
      <div className="scene-top"><h2>{clear ? <>On our server, <br className="tight" />we could look.</> : <>In a secure machine, <br className="tight" />we {at?.attested ? "can’t" : "couldn’t"}.</>}</h2></div>
      <div className="scene-bar">
        <Switch id="oper" label="Server" value={v} onChange={setV} options={[["practice", "Our public server"], ["attested", "A secure machine"]]} />
        {clear ? <span className="c4 warn">Never attested</span> : at?.attested ? <span className="c4">Attested. Checked in your browser just now</span> : <><a className="c4" href={txUrl(NET, MACHINE.tx)} target="_blank" rel="noreferrer">Proven Dec 25, with the apps</a><span className="c4 warn">Since deleted</span></>}
        {!clear && at?.attested ? <CheckLink machine={at.machine!} /> : <BtnLink className="link4" to="/docs/security">Compare</BtnLink>}
      </div>
    </section>
  );
}
