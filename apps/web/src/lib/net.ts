import { BeaconContract, SessionHub, TESTNET, contractUrl, txUrl, accountUrl } from "@lathra/sdk";
import runsRaw from "../../../../deployments/testnet-runs.jsonl?raw";
import deployment from "../../../../deployments/testnet.json";

export const NET = TESTNET;
export { contractUrl, txUrl, accountUrl, deployment };

/** Sequencer base URL (the TEE side). Set VITE_SEQUENCER_URL at build time. */
export const SEQUENCER_URL: string = import.meta.env.VITE_SEQUENCER_URL ?? "http://localhost:8790";

let hub: Promise<SessionHub> | null = null;
let beacon: Promise<BeaconContract> | null = null;
export const readHub = () => (hub ??= SessionHub.connect(NET));
export const readBeacon = () => (beacon ??= BeaconContract.connect(NET));

export interface RunTx {
  at: string;
  label: string;
  tx: string | null;
  result: unknown;
}
/** Every testnet transaction this repo's scripts and tests sent (deployments/testnet-runs.jsonl). */
export const RUNS: RunTx[] = runsRaw
  .split("\n")
  .filter((l: string) => l.trim())
  .map((l: string) => JSON.parse(l) as RunTx)
  .reverse();
