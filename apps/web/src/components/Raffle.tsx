/** examples/raffle's first round, read from testnet: ten tickets, and the one that the VRF contract names for its draw. */
import { useEffect, useState, type CSSProperties } from "react";
import { ContractHandle } from "@lathra/sdk";
import { Buffer } from "buffer";
import { Cell, silent, type Say } from "./Cell";
import { Btn, BtnLink, SPRING, motion } from "../motion/kit";
import { readVrf } from "../lib/random";
import { NET, RUNS, accountUrl, deployment } from "../lib/net";
import { bytesOf, hexOf } from "../lib/format";

const ROUND = "3f8d523f4fa009a253845266292848015fcca5349cf72bdea0c4996b835a1672";
export interface Played { tickets: number; pot: number; owners: string[]; ticket: number }
let round: Promise<Played> | null = null;
export const readRound = () => (round ??= (async () => {
  const [raffles, vrf] = await Promise.all([ContractHandle.connect(NET, deployment.raffle.contract, {}), readVrf()]);
  const id = Buffer.from(bytesOf(ROUND));
  const about = await raffles.read<{ tickets: number; price: bigint; draw: Uint8Array; status: { tag: string } }>("raffle", { id });
  if (about.status.tag !== "Paid") throw new Error(`Stellar says this raffle is ${about.status.tag}.`);
  const [ticket, ...owners] = await Promise.all([
    vrf.number(hexOf(about.draw), 0, about.tickets - 1),
    ...Array.from({ length: about.tickets }, (_, t) => raffles.read<string>("owner", { id, ticket: t })),
  ]);
  return { tickets: about.tickets, pot: (Number(about.price) * about.tickets) / 1e7, owners, ticket };
})().catch((e: Error) => {
  round = null;
  throw e;
}));
/** The raffle's transactions, as deployments/testnet-runs.jsonl names them. */
export const raffleTx = (step: "draw" | "prove" | "finish" | "pay") => RUNS.find((x) => x.label.startsWith(`raffle: ${step}`) && x.tx)!.tx!;

/** The winning ticket stands out once Stellar has named it. In two rows it goes up less, so that it lies over no other one. */
export function Tickets({ r, links = false }: { r: Played | null; links?: boolean }) {
  const wallets = [...new Set(r?.owners)];
  return (
    <ol className="tickets">
      {Array.from({ length: r?.tickets ?? 10 }, (_, t) => (
        <motion.li key={t} className={r?.ticket === t ? "won" : ""} style={{ "--w": r ? wallets.indexOf(r.owners[t]!) : 0 } as CSSProperties} initial={false} animate={{ y: r?.ticket === t ? (links ? -12 : -22) : 0 }} transition={SPRING}>
          <b>{t}</b>
          {links && r && <a href={accountUrl(NET, r.owners[t]!)} target="_blank" rel="noreferrer" aria-label={`Ticket ${t}: its owner`}>{r.owners[t]!.slice(-4)}</a>}
        </motion.li>
      ))}
    </ol>
  );
}

/** The landing's first tile: a raffle that was paid by one of these numbers. */
export function Numbers() {
  const [r, setR] = useState<Played | null>(null);
  const [say, setSay] = useState<Say>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => void readVrf().catch(() => undefined), []);
  async function ask() {
    setBusy(true);
    setSay({ word: "Asking Stellar" });
    try {
      const got = await readRound();
      setR(got);
      setSay({ word: `Ticket ${got.ticket}`, why: `${got.pot} XLM to its owner.`, good: true });
    } catch (e) {
      setSay(silent(e));
    }
    setBusy(false);
  }
  return (
    <Cell className="g-num" title="Random numbers" line="With a proof that Stellar checks." say={say} chip={<span className="c4">Our own test wallets</span>} foot={<>
      {!r && <Btn className="btn4 hot xl" disabled={busy} onClick={() => void ask()}>Who won?</Btn>}
      <BtnLink className={`btn4 xl ${r ? "hot" : ""}`} to="/random">Draw a number</BtnLink>
    </>}>
      <Tickets r={r} />
    </Cell>
  );
}
