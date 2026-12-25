/** What comes with the locks, small. Each tile leads to the thing itself. */
import { useEffect, useState } from "react";
import { PriceFeed, formatPrice } from "@lathra/sdk";
import { TapLink } from "../motion/kit";
import { NET, txUrl } from "../lib/net";
import { CLAIMS } from "../lib/claims";
import { RULES } from "../lib/guide";

const LINES = RULES.split("\n").length;
const REFUND = CLAIMS.find((c) => c.say === "No result? Money back")!.tx;
const Pic = ({ src }: { src: string }) => <img src={`/art/more/${src}.webp`} alt="" width={512} height={512} loading="lazy" />;

/** XLM in dollars as Reflector's contract has it now. */
function Price() {
  const [usd, set] = useState<string | null>(null);
  useEffect(() => void PriceFeed.connect(NET).then(async (f) => {
    const [p, decimals] = await Promise.all([f.last(), f.decimals()]);
    if (p) set(formatPrice(p.price, decimals, 4));
  }).catch(() => undefined), []);
  return usd && <span className="c4">XLM ${usd}</span>;
}

export function More() {
  return (
    <div className="more5">
      <TapLink to="/build"><Pic src="doc-sdk" /><span className="c4">{LINES} lines</span><b>Your app in one file</b></TapLink>
      <a href={txUrl(NET, REFUND)} target="_blank" rel="noreferrer"><Pic src="session-refund" /><span className="c4">A real refund</span><b>Stakes come back</b></a>
      <TapLink to="/demos"><Pic src="market-invite" /><b>Bots or a friend</b></TapLink>
      <TapLink to="/trade"><Pic src="oracle-prism" /><Price /><b>Live prices</b></TapLink>
      <TapLink to="/explorer"><Pic src="explorer-head" /><b>Public explorer</b></TapLink>
    </div>
  );
}
