/** Apps people hand in on /build, and our example among them: docs/BUILD.md's rock paper scissors, compiled (pnpm example). */
import { appAddress, connect, deploy, type Terms } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { useEffect, useRef, useState } from "react";
import type { Hand } from "../components/Minis";
import { NotConnected } from "./lathra";
import { SEQUENCER_URL } from "./net";
import { plain } from "./plain";
import type { usePlay } from "./play";

export interface Hosted {
  address: string;
  /** ours: this page knows how to play it */
  example: boolean;
}
/** So that a reload finds it again. */
const KEPT = "lathra.app";
export const keptApp = () => JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Hosted | null;
export const forget = () => (sessionStorage.removeItem(KEPT), null);

const bytes = async (r: { arrayBuffer(): Promise<ArrayBuffer> }) => new Uint8Array(await r.arrayBuffer());
/** Null: our example. */
export async function handIn(file: File | null): Promise<Hosted> {
  const ours = await bytes(await fetch("/hands.wasm"));
  const wasm = file ? await bytes(file) : ours;
  const name = (file?.name ?? "hands").replace(/\.wasm$/, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 40) || "app";
  const address = await deploy(wasm, { name, server: SEQUENCER_URL }).catch((e: Error) => {
    throw new NotConnected(e.message.includes("does not answer") ? "Our server doesn’t answer." : plain(e.message));
  });
  const app = { address, example: address.endsWith(appAddress("x", ours).slice(1)) };
  sessionStorage.setItem(KEPT, JSON.stringify(app));
  return app;
}

/** The server's bots don't know other people's apps. So a second test wallet of this browser takes the free seat and shows some hand. */
export function useRival(play: ReturnType<typeof usePlay>): ReturnType<typeof usePlay> {
  const rival = useRef<Keypair | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const { id } = play.p;
  useEffect(() => {
    const kp = rival.current;
    if (!id || !kp) return;
    rival.current = null;
    void (async () => {
      const s = await (await connect(kp, { server: SEQUENCER_URL })).open(id);
      await s.deposit();
      await s.send({ hand: (["rock", "paper", "scissors"] satisfies Hand[])[crypto.getRandomValues(new Uint32Array(1))[0] % 3] });
      await s.settle();
    })().catch((e: Error) => setBad(`The other seat: ${e.message}`));
  }, [id]);
  return {
    ...play,
    p: bad && !play.p.end && !play.p.bad ? { ...play.p, now: null, bad: { why: bad, soft: false } } : play.p,
    start: (terms, message) => {
      const kp = (rival.current = Keypair.random());
      setBad(null);
      return play.start((me): Terms => ({ ...terms(me), players: [me, kp.publicKey()] }), message);
    },
    again: () => (setBad(null), play.again()),
  };
}
