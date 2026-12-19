# Fresh-clone judge run (Dec 19 2026)

A judge's pass over Lathra: clone into an empty folder, follow "Run it" word for word, click every route, check the on-chain references. macOS, Node 26.5, pnpm 10.29.2, Stellar CLI 30.1.0, rustc 1.94.0 (`wasm32v1-none`). No `.env` copied. The testnet suite used the `lathra-deployer` stellar CLI identity by alias (README) and friendbot-funded throwaway accounts.

## README steps

| Step | First run | After fixes |
|---|---|---|
| `pnpm install` | pass | pass |
| `pnpm test` | pass, 28 | pass, 28 |
| `pnpm test:contracts` | pass, 34 SessionHub + 12 beacon (rustc 1.94 is enough for the contracts; README asks for 1.95+) | see the note below |
| `cd crates && cargo test --release -p lathra-sequencer -p lathra-verifier` | **not completed on this machine**: the Mac's memory watchdog kills any rustc over 500 MB while swap is low, and compiling `tfhe` takes about 1.4 GB. Not a repo failure; the Dec 17 counts (26 + 7) stand unverified today | same |
| `pnpm test:testnet` | **fail, 2 of 13**: (1) the refund check allowed each player 0.5 XLM of fees and testnet now charges about 0.53 XLM; (2) "Cannot read properties of undefined (reading 'type')" in `open_session` | **pass, 13/13** (385 s) after `f51d561`, `098df63`, `ff766a6` |
| `pnpm --filter @lathra/web dev` | pass, :5180 (`LATHRA_WEB_PORT` moves it) | pass |
| `pnpm build` / typecheck | pass | pass |
| `cargo run -p lathra-sequencer` | not run: it refuses with "Setup required" off TDX by design (BLOCKED below) | |

What the second testnet failure really was: the four test files ran in parallel and two of them opened SessionHub sessions in the same ledgers. Session ids are a counter, so the second call's simulation reserved the id the first one took; on chain it wrote outside its footprint and trapped (`storage exceeded_limit`, tx `6d4c438a…9e68`). The SDK then hid that behind a result-parser crash. Fixed by running the files one after another (`ff766a6`) and by a readable `TxFailed` error with the tx hash (`098df63`). The same race can hit two real users opening sessions in the same few seconds: the loser now gets "failed on chain, retry it" instead of a crash. The contract is unchanged.

Contract tests note: in the clean clone all three attempts were killed by the same watchdog (session-hub with LTO peaks at about 750 MB); the run in the repo with its warm build cache passed 46/46 on identical contract sources.

## Every route, 1440 and 390 px

20 routes (landing; explorer and its sessions, attestations, enclaves, beacon and transactions tabs; verify; an attestation by quote hash and a malformed one; session #15 and a missing #999; /trade and /trade/1; docs index and five pages; 404) at both widths: **0 px horizontal overflow, no page errors, no blank pages.** /trade shows the BLOCKED state cleanly: "setup required" chip, "Long: waiting for the enclave", "Trading opens when an attested enclave is running", empty position, order, fill and batch tabs. Its console has two expected network errors: the sequencer at `localhost:8790` refuses the connection (nothing runs it off TDX), and Horizon answers 404 for the browser's own trade wallet until it is funded.

Faded last decimal of the price (`.faded`, `#8a7f93` on the market strip `#110c15`): measured at **5.1:1** (WCAG 2.1 relative luminance) at both widths, so it already clears 4.5:1; no change made, to keep the look.

Other fixes: the 11 first-round images no screen loads since v2 were removed, and the art inventories say so (`747583e`); the README's "#1–#16 on v2" session range went stale with every test run (`f63a2b0`).

## On-chain references

- All 16 transaction hashes in the README are `successful` on Horizon testnet.
- SessionHub v2, the beacon, Reflector, SessionHub v1 resolve on testnet (`stellar contract fetch`); the Circle USDC id is a Stellar Asset Contract and its instance entry exists (Soroban RPC `getLedgerEntries`).

## Still BLOCKED

Our own enclave, its settlement and live two-browser trading. Needs a **Phala Cloud account, `PHALA_CLOUD_API_KEY` and credit for one TDX CVM**, plus a container registry (README, "BLOCKED"). Nothing fakes it.

## Score (honest)

| Line | Score | Why |
|---|---|---|
| Working product (30) | 6/10 | Everything a judge can run works from a clean clone (SDK, contracts, 13 real testnet txs, explorer, verify page), but the headline product, private perps in a TDX enclave, can't trade without the Phala machine, so /trade is a well-labelled shell |
| Innovation (25) | 8/10 | TDX DCAP quote verified inside a Soroban contract, hybrid ed25519 + ML-DSA-65 settlement signatures checked on chain, on-chain drand BLS verification, oracle re-read at settle |
| Market (25) | 6/10 | Dark-pool perps is a real need, but there is no live venue, no liquidity, and the FHE rail is experimental |
| Code (20) | 7/10 | 122 tests with no chain mocks, careful trust docs; one real concurrency edge (session-id race) surfaced today |
