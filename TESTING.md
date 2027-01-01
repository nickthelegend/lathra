# Testing

The testnet suites send real transactions to Stellar testnet. The unit suites use real Intel-signed TDX quotes and real drand rounds, and several stand-ins. The payout queue tests supply their own clock, reader and sender. The contract tests use a price feed with Reflector's interface. `vrf.test.ts` uses a draw that somebody else finishes first, and two SDK tests use an RPC on this computer (`read.test.ts` replays what testnet answered on Dec 22, `top-up.test.ts` plays a node of the wrong network).

Without keys, `pnpm verify` runs the tests of the SDK, the bots, the server for AI agents and the contracts, and checks the live contracts and the transactions in the README and in [docs/PROOF.md](docs/PROOF.md). `pnpm verify --all` adds the engine with its apps and the verifier. [How long that takes on a clean machine](#from-a-fresh-clone).

```bash
pnpm verify               # live reads, SDK, house, MCP and (with Rust) contracts and raffle
pnpm verify --all         # the engine, its apps and the quote checker too
pnpm promises             # each promise tried on testnet, on our public server or on --server <address>; exit code 1 if one is not kept
pnpm test:guide           # docs/BUILD.md, word for word, from an empty folder: write, build, deploy and play your own app on testnet
pnpm test:start           # the whole start next to other apps that hold its ports, and the gate; sends nothing
pnpm test:pages --round   # the main pages in Chrome, and a real round; needs `pnpm start` in another terminal
pnpm test:pages --random  # the main pages, and four random numbers drawn on testnet; needs `pnpm start` in another terminal
pnpm test:pages --cheat   # the main pages, and the five lies of /cheat sent to testnet; needs `pnpm start` in another terminal
pnpm test:testnet         # real testnet transactions; see the server settings below. One case needs the deployer
```

One testnet test changes the live contract's allowlist for a few seconds. It is skipped unless `LATHRA_ADMIN` names the stellar CLI identity to sign with. Its key lives in the stellar CLI's config, never in this repository.

`pnpm test:testnet` selects the whole SDK testnet directory. The 65 cases reported for Dec 26 and the separate draw, refusal, bot and encrypted payout rows below are parts of that directory. Use the listed server settings for each group. The draw tests need a prover. The encrypted payout and the encrypted numbers need `pnpm start:encrypted`. The MCP and recovery tests run separately.

## Quicknet tender

The [open tender](docs/OPEN-TENDER.md) uses the real beacon contract and a saved quicknet signature in Soroban tests. Ten tests cover deadlines, bid limits, refusal of altered and repeated openings, payout order, refunds, and conservation across 64 budget and opening combinations. Three SDK tests use four `tlock-js` vectors, including the exact sigma and plaintext. The MCP suite checks tool discovery, invalid terms and privacy when the session server is down.

```sh
pnpm exec tsx scripts/open-tender.ts  # sends testnet transactions and records the new run
pnpm verify --live                   # reads the receipt, contract, transactions and ledger refusal
pnpm --filter @lathra/web dev        # start the page on port 5180
pnpm exec tsx scripts/open-tender-page.ts  # another terminal, Chrome, 390 px, real testnet wallets
```

The Chrome check reloads during the countdown, compares the displayed ciphertext with Stellar, waits for three prices and payment, checks every transaction link format and tests for horizontal overflow. It is separate from the counts below.

With `pnpm start` running, `pnpm exec tsx scripts/visitor-pages.ts` checks source links, page titles, phone and desktop layouts, old and current anchors, the perps sample, retries and hash searches in Chrome. `pnpm test:pages --apps` also checks the wording around the refused cheat and the other auction’s proof.

The two recovery tests below run without a browser. One closes all four clients and restarts the server before payment. The other stops the page controller during the countdown and starts a new one with the saved strings. It uses a map for tab storage. Both tests use fresh testnet accounts and real contracts.

## Counts (updated Jan 1 2027)

| Suite | Command | Tests | Where it ran |
|---|---|---:|---|
| Open tender contract | `cd contracts && cargo test --locked -p lathra-open-tender` | 10 | Mac, Dec 30 |
| Beacon contract | `cd contracts && cargo test --release -p lathra-beacon` | 13 | CI |
| SessionHub, attested build | `cd contracts && cargo test --release -p lathra-session-hub` | 41 | CI |
| SessionHub, practice build | `cd contracts && cargo test --release -p lathra-session-hub --features practice` | 5 | CI |
| The proven auction's contract | `cd contracts && cargo test --release -p lathra-proven-auction` | 24 | CI |
| VRF contract | `cd contracts && cargo test --release -p lathra-vrf` | 17 | CI |
| The raffle that the VRF decides | `cd examples/raffle && cargo test --release` | 27 | CI |
| The engine, its apps and the VRF's prover, practice build | `cd crates && cargo test -p lathra-sequencer --no-default-features --features practice` | 99 | CI |
| Calculating on numbers encrypted outside, in the engine | `cd crates && cargo test --release -p lathra-sequencer --features practice fhe_code` (5), and one over its real routes in `practice.rs` | 6 | CI by hand, Jan 1 |
| The proven auction's prover | `cd crates && cargo test -p lathra-auction-proof` | 4 | CI |
| The second example, a sealed tender | `cd examples/tender && cargo test` | 2 | CI |
| The auction's circuit and its key | `node --test circuits/test/circuit.test.mjs circuits/test/key.test.mjs` | 24 | CI |
| What an app is written with | `cd crates && cargo test -p lathra-app` | 3 | CI |
| Off-chain verifier (dcap-qvl) | `cd crates && cargo test -p lathra-verifier` | 13 | CI |
| SDK unit | `pnpm --filter @lathra/sdk test` | 114 | Mac, Jan 1 |
| Bot messages, neighbours and pending payouts | `pnpm --filter @lathra/house test` | 15 | Mac, Dec 31 |
| Guide anchors, perps example, transaction list and connection errors | `pnpm exec vitest run scripts/test/visitor.test.ts` | 4 | Mac, Dec 31 |
| Sealed tender paid after restart | `pnpm exec vitest run scripts/test/payout.testnet.test.ts` | 1 | Mac, Dec 31, Stellar testnet |
| Open tender resumed and paid | `pnpm exec vitest run scripts/test/open-reload.testnet.test.ts` | 1 | Mac, Dec 31, Stellar testnet |
| The server for AI agents, over stdio | `pnpm --filter @lathra/mcp test` | 10 | Mac, Dec 30 |
| Checks before a machine is registered | `pnpm exec vitest run deploy/phala` | 10 | CI and M4 |
| The ports `pnpm start` takes | `pnpm test` | 5 | CI and M4 |
| How long the page waits for a silent server | `pnpm test` | 3 | CI and M4 |
| What the page says: orders that arrived, a round's result and its reason, the proofs, the runs called refused, the version in the install lines, what an auction's price gives away | `pnpm test` | 17 | CI and M4 |
| What the address of a session leads to: its end, a seat, or neither | `pnpm test` | 10 | CI and M4 |
| What the code page shows of a run: every step in its own row, a busy engine waited for, errors at their line | `pnpm test` | 4 | CI and M4 |
| The whole of `pnpm start` next to other apps on its ports | `pnpm test:start` | 4 | M4, and CI by hand. Real sequencer, nothing sent to Stellar |
| The gate in front of the server | `pnpm test:start` | 24 | CI by hand. Real sequencer, nothing sent to Stellar |
| SDK on Stellar testnet, Dec 26 subset | `pnpm test:testnet` now includes the next four rows | 65 | M4, all of them on Dec 26, against the sequencer GitHub built; the 5 about apps that are handed in also in CI. One is skipped without the deployer's key |
| Random numbers on Stellar testnet | `vitest run test/testnet/vrf.testnet.test.ts` in `packages/sdk`, `LATHRA_SERVER` being a server with the VRF's key | 3 | M4, Dec 26, against our public server |
| Lies about an auction, a random number and a tender, each refused on Stellar testnet | `vitest run test/testnet/cheat.testnet.test.ts test/testnet/tender.testnet.test.ts` in `packages/sdk` | 3 | M4, Dec 30, against our public server |
| The losing offers of a tender, looked for in the owner's data, the server's answers and every byte on Stellar; and three bots of the server that bid | `vitest run test/testnet/agents.testnet.test.ts` in `packages/sdk`, with `pnpm start` running | 2 | M4, Dec 30 |
| Two payouts from Stellar on one ciphertext | `vitest run test/testnet/purse.testnet.test.ts` in `packages/sdk`, with `pnpm start:encrypted` running | 1 | M4, Dec 30 |
| Encrypt, calculate and open with the real engine, and a relayer that writes down what it carries and then cheats | `vitest run test/testnet/fhe.testnet.test.ts` in `packages/sdk`, with `pnpm start:encrypted` running | 2 | M4, Jan 1. Nothing sent to Stellar |
| An agent draws, checks, bids, opens a tender and lets another agent in, on Stellar testnet | `pnpm --filter @lathra/mcp test:testnet` | 5 | M4, Dec 30, against our public server |
| **Total** | | **591** | Sum of the listed runs on their respective dates |

These include 81 testnet cases. The port and startup counts assume IPv6 loopback. The engine count includes a Linux GNU memory test. The separate ceremony tests are outside this total.

CI is [this workflow](https://github.com/nickthelegend/lathra/actions/workflows/ci.yml): it runs on every push to `main`. A manual run adds jobs unless you select the contracts-only option. The M4 numbers of Dec 24 come from a fresh clone. Started by hand, it also builds the VRF on a Mac and compares it with the program on testnet, and breaks the raffle's rules one at a time (`examples/raffle/mutants.mjs`): all 18 broken raffles turn a test red.

Two more suites are started by hand in the same workflow ("Run workflow"):
- **The guide**: follows `docs/BUILD.md` from an empty folder on a clean Linux machine. On Dec 24, from the source of v0.3.0 and against a server with the public one's limits, 73 seconds went by from the empty folder to [the payout of the app it had just written](https://stellar.expert/explorer/testnet/tx/5cc030c661510a1f93e0dc6d75fb870e33b2d728b6ab0770dad078686df42d95). The guide's second half, the same file on a server of one's own, took 105 more seconds with compiling and paid out [there too](https://stellar.expert/explorer/testnet/tx/b4f96e84d6110baddff97679292f9b8092ca5225617a9077f9f9fca4de52f837).
- **Container**: builds `docker compose` on a clean Linux machine, waits for "Lathra is running" and plays real sessions of all three apps and of handed-in ones on testnet against it.

`pnpm promises` is not in the count: it tries 21 promises live. On Dec 31 our public server kept 20 of them, in 223 seconds. The other one is about a secure machine, and none was running: it says so and is not counted as kept. Against a server that claims a secure machine it doesn't have, it said so and ended with exit code 1.

On Dec 25 both containers of the public server were tried [on a machine of GitHub's](https://github.com/nickthelegend/lathra/actions/runs/51769299731), behind Traefik and with the page, on real testnet ([`try.ts`](deploy/practice/try.ts)): [the round the server records itself](https://stellar.expert/explorer/testnet/tx/326fd674c70259b34af20be475d8f2b26898c03152c2de3254270120e90f0b75), then [a visitor's on encrypted accounts](https://stellar.expert/explorer/testnet/tx/5eaaf654e598ed30b4d680733be1ed31353b95a45bfb9c9d43847e70674e1d48), whose match took 88 seconds with one processor, and [one on plain accounts beside it](https://stellar.expert/explorer/testnet/tx/5fe049ad2e2c9add43f5a8775fdc72145e51036dd6ee50a68b10220b66f843be), matched in 3 seconds. Somebody who came meanwhile was told when the place is free. The container with encrypted accounts took 280 MB at most, of 600, and the other one 74. When the neighbour's ticks stopped it took no new round, without it the page still showed the recorded one, and the way back to the version before was gone through as well.

On Dec 24 the public server's container (`deploy/practice`, 256 MB) was filled [on a machine of GitHub's](https://github.com/nickthelegend/lathra/actions/runs/51579984463): 11 sessions of the most expensive apps we could make ran at once, and the guide's game was played and paid out beside them. All of it took 129 MB, nothing was killed, and the apps were still there after a restart. In [another run](https://github.com/nickthelegend/lathra/actions/runs/51577371048) 11 sessions of an app that never stops all worked up to the last allowed step at once: a bid in an auction beside them was answered in 42 ms, and the slowest of its messages in 0.9 s. Our own server's processor is another one.

On the public server, played from outside with throwaway wallets on Dec 23: [an auction with two bots](https://stellar.expert/explorer/testnet/tx/e0028afa6b13afebeb0adbd822d20f2c30ee828cdc1b8031e941fe89398c068e) and [a game of rock paper scissors](https://stellar.expert/explorer/testnet/tx/d1afaf60266d5bae208bb5b19f07bfbb60a21076908b565806e3b23b40ac23cb), both paid. That server is not attested.

The trading page, in Chrome from another network against the same server: 5 of 5 whole rounds. They were played after a fix for a rare race, in which the server's node had not seen a new session yet. Five good rounds don't prove such a fix. The test does ("counts a cash-out once…"): a session that isn't there yet is asked for again for about 8 seconds, a wrong one is refused at once.

`cd contracts && stellar contract build && cargo test --release --test costs -- --ignored --nocapture` runs 2 more tests that only print costs.

### What the important ones prove

SessionHub (41 + 5):
- A real Intel-signed TDX v4 quote and real v5 quotes (TDX 1.5 and 1.5ex) pass the on-chain DCAP checks. Tampering with the TD report, the quote signature, the attestation key, the QE report, the PCK certificate, the root, or the validity dates is rejected. Low-S normalisation is exact.
- Registration refuses a measurement that is not allowlisted, a quote that does not bind the ed25519 key, and **a quote that does not bind the ML-DSA-65 key** (`register_rejects_a_pq_key_the_quote_does_not_bind`, with Intel's sample allowlisted so the check is reached).
- **Post-quantum tests:**
  - settle without the PQ half fails with `PqSignatureMissing`;
  - a PQ signature by the wrong key, over the wrong digest, or with the wrong context fails;
  - checkpoints need both halves too;
  - `check_hybrid_signature` agrees with settle.
- **Oracle tests:**
  - settle checks the signed mark against a SEP-40 feed (`OraclePriceMismatch` for a wrong price or timestamp);
  - a session without an oracle refuses any price;
  - a liquidation checkpoint publishes the oracle price it used.
- **Session ids:** the caller's salt fixes the id before sending, the same salt cannot be used twice, another creator cannot take the id, and opening a session never changes the size of shared storage (that is what lets several opens land in one ledger).
- **Practice build:** it says it is the practice venue, a practice key needs both halves of the pair, cannot be re-pointed at another key and expires after a day, and a practice session settles through the same checks as an attested one.
- Settle, refund, nonce, deadline, replay across sessions, payouts that do not sum, revoked and expired enclaves, and admin-only allowlisting are all tested.

The gate (23), which stands in front of the server:
- a round, its operator window and the list of a trader's rounds are given only to that trader, who signs the question; a signature for one address, trader or time does not open another;
- in the operator's window the other person's orders stay covered;
- the trading page's routes answer that page only; a session's routes answer a page on any address;
- a session is opened by who signs for it, gets different bots, and is held to the limits on stake, token and time; a free seat goes to who signs for it; its terms, which pick the drand number, go to its opener only;
- the signature covers what is sent, not only where to. SDK 0.2, which signed the address only, gets in while a switch is on, and a line without a key gets a refusal in words;
- an app is taken from anybody, up to its size and so many an hour, and no bot ever sits down in it;
- a random number is asked for from any page, so many new ones an hour, and asking again for the same one is free;
- every limit answers with its reason, and a full venue also says when a place is free;
- a secure machine beside the server is named only while it answers, and everything under its address goes to it;
- a secure machine that has lost an app gets it from this server again;
- a round nobody pays into gives its place up;
- before the server is replaced it takes no new rounds, and lets the open ones end;
- its health answer asks the sequencer, so a quiet hour does not look like a broken server, and it says what is wrong.

The VRF (17), with a real drand round and proofs that another library made:
- a proof by another key, for another draw or with drand's own tag is refused, and so is a second encoding of the right one;
- every step happens once and in order; a caller gets one number for a seed, and nobody draws for somebody else;
- the round is named by `prove`, 10 to 12 seconds ahead, and only drand's signature of that round finishes the draw.

The raffle (27), on the real VRF and beacon contracts:
- the pot equals what is paid out in every ending, and nobody is paid twice;
- a loser can't call it off once the number can be known, and after the first refund no number pays a winner;
- a winner without a trustline, a merged account and an owner who never comes hold up nobody else;
- no purchase and no refund makes an entry longer, which is what lets strangers buy in the same ledger.

The SDK (109), besides the parts underneath:
- `agreed.test.ts` (6): whatever a server changes about a session, from the app's code and the stake to the drand number and the key that signs, is refused before anything is signed;
- `wallet.test.ts` (11): the answers of Varial (Freighter until October 2026) and Stellar Wallets Kit as their packages declare them, base64, hex or bytes; a wallet's no, and a signature by another account;
- `line.test.ts`: a sealed line gives the bytes that Rust expects, opens in its order only, and every piece has one size.

The engine (99 in the practice build; 89 of them run in the build for a secure machine as well):
- `hosted.rs` (17): apps that somebody hands in, most of them written by hand in WebAssembly to do harm. They run twice, the second time compiled the way `pnpm start` does it.
  - The guide's app plays a whole game.
  - A file with any import is refused: a clock, a printed line, a memory from outside.
  - One test for each [limit](docs/SDK.md#limits): the file, the memory, the steps, the size and number of messages, the bytes for one player only, one player's share, the sessions that run, the apps kept.
  - An app that traps, calls itself for ever or answers nonsense ends its own session. The one beside it plays on.
  - Apps in a folder are there after a restart, and a file that was changed is not.
- `hosted_memory.rs` (1, on Linux): five kinds of files that are made to cost as much as they can. 12 sessions of any of them take less than 100 MB, and 32 that are opened at the same moment less than 32 MB (usually 10 to 21, once 25). The container has 600 MB.
- `apps.rs` (17, and the example in `app.rs`):
  - the auction: the highest bid pays the second highest, the reserve holds, a draw is decided by the randomness, and nobody is told a bid that isn't theirs;
  - rock paper scissors: every pair of hands, who never plays loses, a hand is not told before both are in;
  - a result that doesn't add up to the pot is never signed;
  - each player gets only their own messages, a message sent twice counts once, and who comes back hears their own again;
  - the log and the randomness are what the SDK computes too;
  - an answer too long for one piece of a sealed line is not sent.
- `perps.rs` (10): the matching engine.
  - Market orders clear at the oracle mark; limits clear at one uniform price nearest the mark.
  - The oversubscribed side is rationed in drand order.
  - Payouts are zero-sum and clamp a negative account.
  - What a trader is told fits one piece of a sealed line, also in the busiest round.
- `keys_orders.rs` (8):
  - the ML-DSA-65 key equals `@noble/post-quantum`'s for the same seed;
  - hybrid signatures verify with both keys;
  - report_data binds all three keys;
  - a sealed order opens only for its own market and trader;
  - a sealed order and a sealed message from the SDK open byte for byte in Rust;
  - a sealed line from the SDK opens piece by piece, in order only, and a player's message takes three pieces at most;
  - a session gets the number the contract will give it.
- `digest_drand_tee.rs` (10):
  - settle and checkpoint digests and the binding match the SDK vectors;
  - real quicknet rounds verify;
  - no dstack socket means Setup required;
  - the dstack simulator is refused.
- `practice.rs` (10): apps are taken over the real route; seats, terms and bad terms over the real routes; every status says the venue is unattested, there is no attestation to show, its registration is signed by its own key for the practice hub, the operator can read orders, and it will not start against the attested hub. An order leaves the waiting list when it fills, expires or is cancelled.
- `fhe_code.rs` (5, and one in `practice.rs`), with the feature `fhe`:
  - every step on seven pairs of numbers, below zero and at both ends of 32 bits, against what the processor says;
  - another address can neither open a ciphertext nor calculate with it, also when it has the sealed bytes that were sent;
  - random bytes, a cut or changed ciphertext, two numbers in one and numbers of another size are refused with a sentence, and the engine goes on;
  - a ciphertext is gone after ten minutes, and the thirteenth of an address takes the place of its oldest.
- `server_gate.rs`: without a TDX quote, `/status` explains Setup required and every market and attestation route answers 503.
- `tee_quote.rs` (10): the quote comes from the machine's guest agent, over its newer interface or the older one; a quote over other data, a machine without TDX and a chain that does not end at Intel's root are refused; this build has no switch for rehearsals.

Verifier (13): Intel's samples pass the TCB and CRL checks or fail for the named reason, and the program's hash is read from a machine's event log only if the log adds up to the signed register.

SDK on testnet (65 in the Dec 26 group). Selected transactions are in `deployments/testnet-runs.jsonl`.
- beacon:
  - live quicknet rounds are submitted and verified on chain by pairing;
  - commit to a future round, then reveal.
- hub:
  - Intel's sample quote is verified on chain (labelled SAMPLE: not our enclave);
  - the report_data check is reached with the sample measurement allowlisted briefly, then removed;
  - open, deposit, beacon round, and refund after the timeout. What each player is missing afterwards is exactly the fees Horizon lists for them;
  - four sessions opened at the same moment all succeed;
  - the rounds read straight from the ledger, as the Explorer does, are the same as the contracts list themselves;
  - **the attested hub refuses a valid settlement signed by a key without attestation** (`UnknownEnclave`) and a genuine quote of another program (`MeasurementNotAllowed`): both are real failed transactions.
- practice venue:
  - a fresh venue's key is registered by whoever opens the first round, and only once;
  - a fee too big for a plain transaction goes inside a fee bump, and what was not used comes back;
  - a wallet that cannot pay the fee sends nothing;
  - a wallet whose account Stellar's RPC does not know yet waits for it;
  - a whole round against the house, from open to settle, on the practice hub;
  - the orders that wait: one that filled is no longer among them;
  - the round's transactions, found again by the contract's own events;
  - a cash-out said three times on two lines: the sequencer counts it once, and the round goes on until the other trader says it too.
- PQ and oracle:
  - **ML-DSA-65 + ed25519 verified in a real transaction**;
  - **`verify_mark` matched Reflector on chain**.
- the apps (8), with the five calls and wallets made for the test:
  - **a sealed auction with four wallets, from the open seats to one payout**;
  - **the test looks for leaks to other players**: every frame of all four lines, both ways, and every HTTP question and answer are searched for each bid, and every sealed piece has one size. A stranger's signature doesn't open a player's line;
  - **the contract refuses that auction's result with one stroop too much and without the ML-DSA-65 signature**: both are real failed transactions;
  - one person against two bots; a game of rock paper scissors; a stake given back when the other player never pays in; a server that claims to be a secure machine whose key is not on Stellar any more is refused.
- the auction whose end is proven (7), on its own contract:
  - a seller and three bidders: stakes with commitments, then the bids, and the server proves the end. the prover reads the bids. Stellar records commitments, winner and price;
  - **the contract refuses every other end**, asked without a transaction, and pays everybody in one transaction, once;
  - a closed account that can't be paid holds up nobody, and gets its money when it is back;
  - a bidder who never opens their commitment: everybody has the stake back;
  - one person against two bots.
- apps that are handed in (5), with the public server's limits in front:
  - **the guide's app is handed in, opened by its address, played and paid out**, and its code is in both hashes on Stellar;
  - an app that dies of the first message ends its session, and the contract gives both stakes back;
  - **a server that swaps the app gets no stake**: when it opens another one than it was asked for, when it has the opener write another one's code on Stellar, and when it tells whoever joins of another one. The lie is told on the sealed line, too.
- a server that lies (17): a real server whose words are changed before the player hears them. Another stake, token, app, item, player, opener, time, salt, drand number or key is refused with `NotAgreed`, by who opens and by who joins, and Stellar shows that nothing was paid;
- a server that dies (2): killed in the middle of a game, for good and to come back knowing nothing. Both players' `settle()` ends, with one refund for both, and nothing but fees is missing;
- Perps margin: two traders buy testnet USDC on the DEX, open a Reflector-oracle session, deposit 5 USDC each and are refunded after the timeout.

## On-chain costs

The WASM probe uses the deployed v2 SessionHub WASM: 42,295 bytes, sha256 `2bb779ecde2df02cf352ac2ea23bcad1d7e7ad3d98eb7f029488872ea5cd4c63`.

| Call | Instructions | Memory | Where measured |
|---|---:|---:|---|
| `verify_quote`, TDX v4 sample (5,006 bytes) | 19,275,783 | 1,299,711 B | WASM probe |
| `verify_quote`, TDX v5 1.5 | 19,277,433 | 1,299,782 B | WASM probe |
| `verify_quote`, TDX v5 1.5ex (5,247 bytes) | 19,312,348 | 1,300,260 B | WASM probe |
| `register_enclave`, rejected at the allowlist | 19,075,855 – 19,112,420 | | WASM probe |
| `verify_quote`, v4 sample, v1 hub | 20,412,952 declared (5.1% of 400M), fee 5,380,333 stroops | | testnet tx `7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7` |
| `check_hybrid_signature` (ed25519 + ML-DSA-65, whole call) | 3,848,844 | 1,311,757 B | WASM probe |
| same, rejected for a missing PQ signature | 548,970 | | WASM probe |
| `check_hybrid_signature` | 4,274,648 declared, fee 14,623 stroops | | testnet tx `8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf` |
| `check_hybrid_signature`, on the live hub | 4,309,283 declared, fee 14,633 stroops | | testnet tx `9b7ec3759083dcaef0f9e5c468f288574d434da6b93b206ceba1218304a4b7e4` |
| `register_enclave`, our own machine's quote, on the live hub | 21,962,244 declared (5.5% of 400M), fee 9,104,728 stroops | | testnet tx `459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199` |
| `settle`, that machine's round | 6,739,220 declared, fee 68,904 stroops | | testnet tx `70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a` |
| `verify_mark`, on the live hub | 1,625,289 declared, fee 2,529 stroops | | testnet tx `dfb7e1627de4dea6300b59cbc67b73d2d9f48830fffe0f24bdd072b8bf0e8434` |
| `verify_mark` (cross-contract read of Reflector) | 1,585,576 declared, fee 2,517 stroops | | testnet tx `3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90` |

## Storage rent on testnet, Dec 22 2026

**This is over, and it can come back.** Soroban charges rent for stored data, per KB and per ledger. Testnet's settings name a target for all contract storage, and above it the rent rate climbs 5,000 times faster. On Dec 22 the average passed the target of 7 GB (7.014 GB at 10:17 UTC, 7.229 GB at 18:38), and a new 1 KB entry kept for 30 days went up to 189 XLM. At 18:40:07 UTC, in [ledger 6388230](https://stellar.expert/explorer/testnet/ledger/6388230), the network raised the target to 9 GB. The same entry has cost 0.20 XLM since then. Past 9 GB the price climbs again.

What our calls were charged that day:

| Call | UTC | Charged |
|---|---|---:|
| `open_session`, six rounds | 05:01 to 06:38 | 0.84 to 1.40 XLM |
| `open_session` | 09:58 | 17.29 XLM ([`73a796d2…`](https://stellar.expert/explorer/testnet/tx/73a796d21d3c423e66f9efa6a995c350984292ec1ab584b622983941ab840e20)) |
| `open_session` | 10:08 | 20.69 XLM ([`55a73338…`](https://stellar.expert/explorer/testnet/tx/55a733385b9f193ea688b702dd24da89434b2120b49c7772fcc54662bb2731bb)) |
| `register_practice_key` (then sent by `pnpm start`, now by the first round) | 10:07 | 52.43 XLM ([`e06525ce…`](https://stellar.expert/explorer/testnet/tx/e06525ce17f951b13aca65b9abeeca6292616e515ad125313a97c056f4bf0dc4)) |
| `register_practice_key` + `open_session`, first round of a fresh venue | 10:38 | 108.47 + 42.35 XLM ([`fad25982…`](https://stellar.expert/explorer/testnet/tx/fad25982426361c7091a1f34c8f5df4ee8c1cefed53bddd6b46b190c4504f959), [`3492baad…`](https://stellar.expert/explorer/testnet/tx/3492baad17ddedec1b01b1e1981f212408ca32f20d3332c149d12deced361323)) |
| `open_session` | 15:50 | 239.06 XLM ([`25f24b2c…`](https://stellar.expert/explorer/testnet/tx/25f24b2cfcdd7472fb2462e37ada6348b82d2b99a4134e7c14ebe5bde76412ac)) |
| **After the change:** `register_practice_key` + `open_session`, first round of a fresh venue | 18:49 | 1.02 + 0.41 XLM ([`bc326536…`](https://stellar.expert/explorer/testnet/tx/bc326536eff082acb4914f7e8cafa63de815321ca97a53b38dde1c4da11bea20), [`df87cf2a…`](https://stellar.expert/explorer/testnet/tx/df87cf2ad6a09e4eff01d51fd187af5151f40394af9aa0c931c2da72a12dbfa2)) |
| the rest of that round: two deposits, the drand round, settle | 18:49 | 0.07 XLM |

The contracts' own code was the bigger risk: every call tops the code up to 60 days (hubs) or 30 days (beacons), and one idle day of a hub's code cost about 250 XLM at 10:42 UTC. After two quiet days the next caller would have paid about 500 XLM for it.

So `pnpm extend:storage` pays the rent ahead, from outside, from throwaway Friendbot accounts. On Dec 22 it covered 370 entries across the nine contracts then recorded, including retired versions. The current script omits the open tender. The entries included code, instances, past rounds, registered keys, quotes, allowlist entries and drand rounds. **Everything covered by that run at Dec 22, 18:46 UTC is paid until June 20, 2027**, the longest the network allows (180 days). No call tops up a hub before Apr 21, or a beacon before May 21. That took 14 transactions and 1,832 XLM at the new price. Earlier that day, at the high price, 69 transactions and 19,659 XLM had bought 65 days for the two hubs' code and 33 for the beacons' ([every payment](deployments/storage-extensions.jsonl)).

A round pays only for its own new data, kept 60 days. The Trade page simulates that fee against the live contract every minute and shows it before you start. At 18:49 UTC it said 1.6 XLM; the simulation gave 1.647 and the network charged 1.43.

Two deposits failed on chain that day with `insufficient_refundable_fee`: [`9a878539…`](https://stellar.expert/explorer/testnet/tx/9a8785391d8c69d6132dc0802b62df907e6a572794963f794a4ac25648c11bed) and [`9bb9bc91…`](https://stellar.expert/explorer/testnet/tx/9bb9bc91ff97a5a6132f785f5b1576007b7132a4cc5cf3ae79af754357b5320d). The hub renews its code and storage on every call, so a call that lands a ledger after its simulation owes a little rent the simulation did not see. At the new rate that was more than the 25% the SDK added. The SDK now adds 1 XLM or 5%, whichever is more (what is not used is refunded), and sends once more if the network still gives this exact reason. The first deposit after that change, [`c582a403…`](https://stellar.expert/explorer/testnet/tx/c582a403b3e5e782f0fb7f0d4a943a07bc71cdea3a9d794431ed21edc0e29004), was charged 68,270 stroops; the old cap was 18,092.

A plain transaction's fee is a 32-bit number, so about 429 XLM is the most it can offer. The SDK puts a bigger offer inside a fee bump (`packages/sdk/src/fee-bump.ts`). The network takes the whole offer first and gives back what it did not use. Both of these landed on Dec 22:

| Call | UTC | Offered | Charged |
|---|---|---:|---:|
| `register_practice_key`, a new key at the price of that minute | 12:16 | 430.28 XLM | 298.63 XLM ([`bbbd6402…`](https://stellar.expert/explorer/testnet/tx/bbbd640271192b71bd8f2192ca6e899f15e798e401dc8b5a582791c258d71fc8)) |
| the same key again, with 500 XLM of room on purpose | 12:16 | 500.00 XLM | 0.0029 XLM ([`04a1bc00…`](https://stellar.expert/explorer/testnet/tx/04a1bc006c66f6ad17bb7c7ae9e57ad627a473fd20276cfadc2b9c7d47a4a911)) |

A wallet that cannot pay gets `FeeTooHigh`, and nothing is sent.

### If it gets dear again

The Trade page and the house bot get more test XLM when a step costs more than the wallet has (`packages/sdk/src/top-up.ts`): Friendbot funds a throwaway account, which merges into the wallet. At most four times per wallet, counted on the ledger, on testnet only. The steps of a new visitor on a fresh venue, in XLM, walked through the SDK's own rules in `prices.test.ts`:

| Step | 500 per KB | 1,500 per KB | 4,000 per KB |
|---|---:|---:|---:|
| Register the venue's key | 2,930 | 8,790 | 23,440, 2 top-ups |
| Open a round | 1,150 | 3,450, 1 top-up | 9,200, 1 top-up |
| Deposit 100 USDC | under 1 | under 1 | under 1 |
| Post the drand round (the bot does it) | 145 | 435 | 1,160 |
| Settle | 45 | 135 | 360 |
| A second round | yes | yes | yes, 1 top-up |
| Past about 5,490 per KB | | | a past round is shown |

"Per KB" is the price of a new 1 KB entry for 30 days: 0.20 at 18:42 UTC on Dec 22, and 189 four minutes before. The costs are what testnet's simulation asked for that day, scaled; what is charged is about 15% less.

One real top-up, sent by `top-up.testnet.test.ts`: a wallet with 137 XLM got 9,999.999 more ([`4663f5bb…`](https://stellar.expert/explorer/testnet/tx/4663f5bb98eb4ed5c9263959a9befe217ff5b522de008b87e5886b9977dce725)) and opened a session for 239 XLM ([`25f24b2c…`](https://stellar.expert/explorer/testnet/tx/25f24b2cfcdd7472fb2462e37ada6348b82d2b99a4134e7c14ebe5bde76412ac)).

The page was also walked in a browser with every simulated fee raised to 4,000 XLM per KB: "Network fee 32,741 XLM", two top-ups in 22 seconds, and a real round that opened and traded.

## From a fresh clone

[A workflow](.github/workflows/fresh-clone.yml) does what somebody new does: it clones Lathra on a clean Linux machine that has only Node 22, git and Chrome, and follows the README. Nothing is cached. [Its run of Dec 26, 20:10 UTC](https://github.com/nickthelegend/lathra/actions/runs/52002044443):

| Step | Time |
|---|---:|
| `git clone` | under 1 s |
| `npm install -g pnpm@10` | 2 s |
| `pnpm start`: packages installed, sequencer downloaded and checked, app open | 9 s |
| Every page in Chrome (`pnpm test:pages --random --round --apps`), then real random numbers, an auction, a game and a round of perps on testnet | 680 s |
| `pnpm promises`, on the server that `pnpm start` runs | 188 s |
| `pnpm verify` without Rust: it checks the rest and says what it left out | 28 s |
| Rust, with rustup | 8 s |
| `pnpm verify`, the first time, compiling | 368 s |
| `pnpm verify`, again | 39 s |
| `pnpm verify --all`, the first time after that | 207 s |
| Instead of all that: `docker compose up --build`, clone included | 148 s |

What the first runs tripped over, all fixed:
- the README did not say how to get pnpm;
- `pnpm start` straight after `git clone` said "tsx: not found". Now it installs the packages itself;
- on that machine the web app ran, but `pnpm start` looked for it at another address and gave up after 40 s;
- random numbers said "Setup required" there, because only our server has their key (Dec 26). Now `pnpm start` asks that server;
- without Rust, `pnpm test:contracts` only said "cargo: not found", and with Rust it was silent for minutes. `pnpm verify` says where to get Rust, and that it is still compiling.

**If you rebuild the contracts, the hash of the two hubs differs on Linux.** `stellar contract build` (CLI 30.1.0, Rust 1.94.0) gives the deployed beacon byte for byte. For both hubs it gives the deployed functions, all 137 and all 130 of them, in another order. We compared them one by one, following each call to the function it reaches. The data, the exports and the interface are the same.

By hand on Dec 22, on an Apple M4, cloned from GitHub at `cf905a3`, timed from the first command. The pnpm package cache was already warm, so a first install takes longer:

| Step | Finished at |
|---|---|
| `git clone` | 7 s |
| `pnpm install` | 8 s |
| `pnpm start`: the sequencer CI built is downloaded and its sha256 checked, and the app is open | 20 s |
| first round against the bot paid (scripted browser, from opening the page) | 86 s more |

Before the round, nothing had been sent to Stellar: the bot's account did not exist and the venue's key was not registered. The first round sent [the key registration](https://stellar.expert/explorer/testnet/tx/8fb1114a30e3a82c46d9147dfe10d02ee9981d58938023b870924c985cf575f3) (472.08 XLM offered, so it went inside a fee bump; 327.71 charged) and [the opening](https://stellar.expert/explorer/testnet/tx/3d440a2cc760a4be6878fb6122ade5e544245a9505ce38913f68b7549a3f0238) (130.16), at the storage price of 12:34 UTC that day.

With `LATHRA_BUILD=source` (measured earlier that day, at `cecea1e`) the start took 173 s with one compile job and nothing cached. Ctrl-C stopped everything and freed both ports.

## Played in a real browser

Dec 22, scripted headless Chrome against `pnpm start`, new wallets each time, 0 console errors:
- one person against the house: about 70 s from the first click to paid, at 1440 and at 390 px;
- two separate browsers (1440 and 390 px) against each other: invited by link, matched with each other, settled in session 5060408499205126515 ([transactions](docs/PROOF.md#private-perps-on-the-practice-venue-not-attested));
- a refund: a round was opened and paid into, the venue was stopped, and after the 15-minute timeout **Refund** returned the stakes (session 14921553780728342279). Another expired round was refunded by an account that was not in it (session 11462127946428981954);
- a liquidation against the live Reflector price: one browser offered XLM 6.5% above the oracle price, the other bought it at 10x, and the engine liquidated the buyer in the same batch (session 15896274022484011017, settled 162.23 / 37.77 USDC; again with the buyer on a 390 px phone screen, session 17620418248870817534, 162.18 / 37.82 USDC). The oracle did not move and was not touched: the buyer overpaid on purpose. A liquidation caused by a real price move is covered by the unit tests only;
- Verify a quote: Intel's sample accepted; the same quote with one signed byte changed refused.

### Several people at once

Dec 23, `scripts/strangers.ts` in headless Chrome, each person in a browser of their own with a new wallet: against `pnpm start`, and against the public server.
- **At the same time, on the public server:** one at 1440 px and one at 390 px each played a round against a bot, one reloaded the page in every phase (12 times in one round), and two played each other by invite link. All five were paid, 70 to 95 s after opening the page.
- **Peek between friends:** the other person's orders read "Operator only".
- **One left with an open position** and never came back. After the round's time the bot posted the result, and both sides were paid.
- **One left before paying in.** The round never started, and after its timeout the bot took its 100 USDC back.
- **The sequencer was frozen** (local only). `/health` said so 3 s later, and after a minute the server ended itself to be started again.
- **A phone was locked for 100 s in the middle of a round** (the page was held in the debugger while the clock went on, and a new line took 1.5 s to open). Its owner cashed out the moment it woke up, before the line was back. The page said it again on the new line, and the round was paid.
- **An order into a dead line** (local only). Nothing got through and the browser had not noticed. After 26 s the page had a new line and said "Your order has not arrived." It never sends an order again by itself.
- **An order that arrived, with the answer lost** (local only). The page asked the server, showed the closed position and claimed nothing else. The cash-out after it went the same way and was paid.
- **The other side does not cash out.** After 20 s the page asks the server and says when the round pays without them: "Paid when the round ends, in 12:01".
- **No network for a minute and a half** (local only). The page said "Connection lost. Trying again.", and "Nothing was sent" to an order in that time. It gave the round up after 94 s, took it back when the network was there again, and was paid.
- **The server was stopped in the middle of a round** (local only). The page tried again for 90 s, said "Your round stopped. Refund in 14:12", and after the timeout returned the 100 USDC.
- **A venue with one place:** the second visitor read "All bots are busy. Free within 13:02".

## A secure machine, rehearsed

[The workflow](https://github.com/nickthelegend/lathra/actions/workflows/phala.yml) walks the whole path of a secure machine without one: its proof, the public server beside it, sealed messages, the payouts, the machine's end in the middle of three sessions, and its last day. Nothing in it is attested. [What it proves, line by line](docs/PHALA.md#what-the-rehearsal-proves).

## On a real secure machine

On December 23 the attested build of commit [`ec37a2b`](https://github.com/nickthelegend/lathra/tree/ec37a2b), private perps only, ran on a rented Intel TDX machine (Phala's `tdx.small`: 1 CPU, 2 GB). What the table shows is on testnet, and `pnpm proof` checks it without the machine.

| Step | Result |
|---|---|
| The program makes its keys and is ready | 4.0 s |
| `attest`: hub, Intel's lists, dstack's verifier, our compose file | Every check passed |
| `register_enclave` with the machine's own quote | [`459f02ac…8199`](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199) |
| One match of two orders | **266 s** in the first round, about 290 s in the second (seen from the browser), with the program of that day. With plain accounts a match took about 1 s in [the rehearsal](https://github.com/nickthelegend/lathra/actions/runs/51577620851), on one core of a computer of GitHub's |
| A whole round, from opening to payout | 8 min 55 s, [settled](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a): 98.80 and 101.20 USDC out of 200 |
| Two browsers play each other on it, 1440 and 390 px wide | [Settled](https://stellar.expert/explorer/testnet/tx/22ccdf3fbb7c1af2466e2ed4f143920e493e91566a0f65c51f4d29b48a8b6607): 100.02 and 99.98 USDC. The page called the venue attested only after it had checked the quote itself |
| `revoke_enclave`, after the machine was deleted | [`0a4a12ef…4eba`](https://stellar.expert/explorer/testnet/tx/0a4a12ef010506e5596e8cb679af07b9d9a5288ea7d4f654abf2a01443394eba); both rounds stay settled |

On December 25 commit [`9574b42`](https://github.com/nickthelegend/lathra/tree/9574b42) ran on a second one for 49 minutes: an auction, a game, private perps on encrypted accounts and two handed-in apps, all paid out. A match of perps took 344 and 450 s. [Its transactions](docs/PROOF.md#the-secure-machine-december-25). Both machines are deleted, and none runs now.

## Not tested

- **The auction with a proof in a secure machine.** It has only run on servers without attestation.
- **A stop and a start of the machine.** Whether its measurement stays the same is not known.
- **More than two traders in a round of perps on the machine**, and a round that outlives its seven-day registration.
