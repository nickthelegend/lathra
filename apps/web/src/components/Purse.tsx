import { plain } from "../lib/plain";
/** Whose wallet plays: one made here and thrown away, or the visitor's own. */
import { useState } from "react";
import { bringOwn, leaveOwn, ownWallet } from "../lib/lathra";

export function Purse() {
  const [own, setOwn] = useState(ownWallet);
  const [why, setWhy] = useState<string | null>(null);
  const swap = () => {
    setWhy(null);
    if (own) return leaveOwn(), setOwn(null);
    void bringOwn().then(setOwn, (e: Error) => setWhy(plain(e.message)));
  };
  return (
    <p className="purse" role="status">
      {why ?? (own ? `You play as ${own.slice(0, 4)}…${own.slice(-4)}.` : "You have a throwaway wallet.")}
      <button type="button" className="link4" onClick={swap}>{own ? "Use a throwaway" : "Use my wallet"}</button>
    </p>
  );
}
