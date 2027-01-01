/** Lathra is infrastructure: one real account as its owner and as the server sees it, then the four things an app gets, how to build on them, and what is built. */
import { SmallTools } from "../components/Gets";
import { Copy } from "../components/Copy";
import { Code, tenderRows } from "../components/Run";
import { Asking } from "../components/Tender";
import { TENDER } from "../lib/hosted";
import { PAGE_INSTALL } from "../lib/guide";
import { priceOf, useTender } from "../lib/tender";
import { BtnLink } from "../motion/kit";
import { Blocks } from "../ui/Blocks";
import { Built } from "../ui/Built";
import { Live } from "../ui/Live";
import { Recorded } from "../ui/Split";

const FOUR = [["fhe", "FHE"], ["machine", "Secure machine"], ["zk", "Zero-knowledge"], ["random", "Random numbers"]] as const;

export const Landing = () => (
  <main className="land land7">
    <section className="top7">
      <div className="top-say">
        <h1>Privacy infrastructure <br className="brk" />for Stellar.</h1>
        <div className="top-act">
          <nav className="four7" aria-label="What Lathra is made of">{FOUR.map(([id, name]) => <a key={id} href={`#${id}`}>{name}</a>)}</nav>
          <div className="row4">
            <BtnLink className="btn4 hot xl" to="/fhe">Run FHE</BtnLink>
            <BtnLink className="btn4 xl" to="/trade/encrypted">Encrypted perps</BtnLink>
          </div>
        </div>
      </div>
      <Recorded />
    </section>
    <Live />
    <Blocks />
    <SmallTools />
    <Calls />
    <section className="sec7">
      <header><h2>Built on Lathra</h2><BtnLink className="btn4" to="/demos">All demos</BtnLink></header>
      <Built only={["encrypted", "auction", "open", "agents", "random"]} />
    </section>
  </main>
);

/** The five calls beside themselves, running. */
function Calls() {
  const play = useTender();
  return (
    <section className="sec7 calls7" id="calls">
      <header><h2>Build on it</h2><div className="inst7"><code>{PAGE_INSTALL}</code><Copy text={PAGE_INSTALL} /></div></header>
      <div className="five-in">
        <Code p={play.p} rows={tenderRows(TENDER, priceOf(play.p) ?? "6.5")} />
        <Asking {...play} />
      </div>
      <BtnLink className="btn4 xl" to="/build">Open the whole example</BtnLink>
    </section>
  );
}
