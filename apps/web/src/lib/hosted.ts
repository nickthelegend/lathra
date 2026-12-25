/** Apps people hand in on /build, and our example among them: the sealed tender of examples/tender, compiled (pnpm example). */
import { deploy, type Lathra } from "@lathra/sdk";
import { NotConnected, type Terms } from "./lathra";
import { SEQUENCER_URL } from "./net";
import { plain } from "./plain";

/** The address of public/tender.wasm. `pnpm example` holds the two together. */
export const TENDER = "tender@629d198d49e0c6c13860ca73a98d6c25b48f55e5c08eb46d7b40ae4406e3ce0d";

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
const send = (wasm: Uint8Array, name: string) => deploy(wasm, { name, server: SEQUENCER_URL }).catch((e: Error) => {
  throw new NotConnected(e.message.includes("does not answer") ? "Our server doesn’t answer." : plain(e.message));
});
const ours = async () => send(await bytes(await fetch("/tender.wasm")), "tender");
/** Null: our example. */
export async function handIn(file: File | null): Promise<Hosted> {
  const name = file?.name.replace(/\.wasm$/, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 40) || "app";
  const address = await (file ? send(await bytes(file), name) : ours());
  const app = { address, example: address.split("@")[1] === TENDER.split("@")[1] };
  sessionStorage.setItem(KEPT, JSON.stringify(app));
  return app;
}
/** A server keeps the apps that were played last. If our example is not among them any more, it gets the file again. */
export const openApp = (l: Lathra, app: string, terms: Terms) => l.open(app, terms).catch(async (e: Error) => {
  if (app !== TENDER || !e.message.includes("doesn't have this app")) throw e;
  await ours();
  return l.open(app, terms);
});
