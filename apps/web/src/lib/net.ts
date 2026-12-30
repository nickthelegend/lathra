import { BeaconContract, ProvenAuction, SessionHub, TESTNET, contractUrl, txUrl, accountUrl, type LathraNetwork } from "@lathra/sdk";
import { Config } from "@stellar/stellar-sdk";
import runsRaw from "../../../../deployments/testnet-runs.jsonl?raw";
import deployment from "../../../../deployments/testnet.json";

/** Another network only in the rehearsal of a secure machine (deploy/phala/rehearsal). */
export const NET: LathraNetwork = import.meta.env.VITE_NET ? JSON.parse(import.meta.env.VITE_NET) : TESTNET;
if (NET !== TESTNET) Config.setAllowHttp(true);
export { contractUrl, txUrl, accountUrl, deployment };

/** Sequencer base URL (the TEE side). Set VITE_SEQUENCER_URL at build time. */
export const SEQUENCER_URL: string = import.meta.env.VITE_SEQUENCER_URL ?? "http://localhost:8790";
/** The sequencer is on the visitor's own computer (`pnpm start`): then they are its operator, not we. */
export const OWN_SERVER = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(SEQUENCER_URL).hostname);

let hub: Promise<SessionHub> | null = null;
let beacon: Promise<BeaconContract> | null = null;
export const readHub = () => (hub ??= SessionHub.connect(NET).catch((e) => { hub = null; throw e; }));
let proven: Promise<ProvenAuction> | null = null;
/** The auction's own contract, which pays only on a proof. */
export const readProven = () => (proven ??= ProvenAuction.connect(NET).catch((e) => { proven = null; throw e; }));
export const readBeacon = () => (beacon ??= BeaconContract.connect(NET).catch((e) => { beacon = null; throw e; }));

export interface RunTx {
  at: string;
  label: string;
  tx: string | null;
  result: unknown;
}
/** Every testnet transaction this repo's scripts and tests sent, plus the recorded browser rounds, newest first (deployments/testnet-runs.jsonl). */
export const RUNS: RunTx[] = runsRaw
  .split("\n")
  .filter((l: string) => l.trim())
  .map((l: string) => JSON.parse(l) as RunTx)
  .reverse()
  .sort((a, b) => b.at.localeCompare(a.at));

/** Earlier SessionHub deployments (deployments/testnet.json history), read live and labelled as retired. */
export interface RetiredHub { contract: string; deployedAt: string; note: string; version: string }
export const RETIRED: RetiredHub[] = (deployment.history as { name: string; contract: string; deployedAt: string; note?: string }[]).filter((h) => h.name === "sessionHub").map((h) => ({
  contract: h.contract,
  deployedAt: h.deployedAt,
  note: h.note ?? "",
  version: (h.note ?? "").split(":")[0].split(" ")[0] || "earlier",
}));
const retired = new Map<string, Promise<SessionHub>>();
export const readRetiredHub = (contract: string) => {
  let h = retired.get(contract);
  if (!h) retired.set(contract, (h = SessionHub.connect({ ...NET, sessionHub: contract }).catch((e) => { retired.delete(contract); throw e; })));
  return h;
};

/** A quote hash is 32 bytes: exactly 64 hex characters. */
export const isQuoteHash = (s: string) => /^[0-9a-f]{64}$/i.test(s);

/** The recorded verify_quote / register_enclave tx whose result names exactly this quote hash. */
export function quoteTx(hash: string): RunTx | undefined {
  const h = hash.toLowerCase();
  return RUNS.find((r) => /^(verify_quote|register_enclave)/.test(r.label) && typeof r.result === "string" && /quote_hash ([0-9a-f]{64})/.exec(r.result)?.[1] === h);
}
