/** The demos as pictures: one object each, all on the same stage. The first one is four times as large. */
import { TapLink } from "../motion/kit";

interface Card { to: string; art: string; alt: string; name: string; line: string; /** the technique that only this demo shows */ tag?: string }
const CARDS = {
  random: { to: "/random", art: "random", alt: "A glass die caught in mid-turn", name: "Random number", line: "We don’t know it either", tag: "VRF" },
  quick: { to: "/demos/open-tender", art: "open-tender", alt: "Six school chairs on a stage", name: "Open tender", line: "Nobody can look early", tag: "Time lock" },
  encrypted: { to: "/trade/encrypted", art: "encrypted", alt: "A price chart locked inside a block of glass", name: "Encrypted perps", line: "Accounts stay encrypted", tag: "FHE" },
  auction: { to: "/demos/auction", art: "auction", alt: "A lantern with a glowing core", name: "Sealed auction", line: "Pays the second price", tag: "ZK proof" },
  perps: { to: "/trade", art: "perps", alt: "A price chart, half of it behind a curtain", name: "Private perps", line: "Orders hide until matched" },
  tender: { to: "/demos/tender", art: "sealed-tender", alt: "Three sealed envelopes, one of them raised", name: "Sealed tender", line: "Losers stay secret" },
  agents: { to: "/demos/agents", art: "bots", alt: "Three small robots, each with a closed envelope", name: "Bots bid for a job", line: "The lowest gets paid" },
  rps: { to: "/demos/rps", art: "rps", alt: "Two robot hands, a fist and a flat hand", name: "Rock paper scissors", line: "Both hands hidden" },
  cheat: { to: "/cheat", art: "cheat", alt: "A crowbar, bent by a glass box it couldn’t open", name: "Try to cheat", line: "Five lies, five refusals" },
} satisfies Record<string, Card>;
type Name = keyof typeof CARDS;

export function Tiles({ only = Object.keys(CARDS) as Name[] }: { only?: readonly Name[] }) {
  return <div className="dm-grid">{only.map((n, i) => <Tile key={n} {...CARDS[n]} i={i} />)}</div>;
}
function Tile({ to, art, alt, name, line, tag, i }: Card & { i?: number }) {
  return (
    <TapLink className="dm" to={to} i={i}>
      <img src={`/art/v8/${art}.webp`} alt={alt} width={900} height={900} loading="lazy" />
      {tag && <span className="dm-tag">{tag}</span>}
      <span className="dm-words"><b>{name}</b><span>{line}</span></span>
    </TapLink>
  );
}
