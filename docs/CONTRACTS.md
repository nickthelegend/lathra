# Contracts, and where the code is

## Contracts on Stellar testnet

| Contract | Address | Deploy |
|---|---|---|
| SessionHub v3, **attested** | [`CDM23U…PQ2P`](https://stellar.expert/explorer/testnet/contract/CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P) | [`576c3f5c…88c0`](https://stellar.expert/explorer/testnet/tx/576c3f5cf16a4fd3a15a0110f4089b8a9433b0e1c85c5cdc729a71155df188c0) |
| SessionHub v3, **practice (not attested)** | [`CAVM2K…GR3O`](https://stellar.expert/explorer/testnet/contract/CAVM2KO2QAR3K5WEQD6N37XHMTLAJ6TRQEEIIRBFMTQP3IVFWFUEGR3O) | [`08540d6a…5dde`](https://stellar.expert/explorer/testnet/tx/08540d6a171c6c9e4030d0c5ddf53e004687915a9f7273b6276eee79305a5dde) |
| Beacon v2 (drand quicknet) | [`CD76AD…FE3G`](https://stellar.expert/explorer/testnet/contract/CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G) | [`8f5f2557…97ae`](https://stellar.expert/explorer/testnet/tx/8f5f2557b78a8ce0994d69a55e0a66865f6b476c511f06198a4aa0b707c097ae) |
| [VRF](VRF.md), random numbers | [`CBV7DH…66ZZ`](https://stellar.expert/explorer/testnet/contract/CBV7DHOWDO4HT3JQXYZKRNPCESYMV3CDZAHZTXS76TQNKQGTF4ID66ZZ) | [`f831f265…48a6`](https://stellar.expert/explorer/testnet/tx/f831f2657d20ed516106910816cd4163fcc407389ebebfd22d4fc94b3be348a6) |
| [The proven auction](ZK.md), pays on a zero-knowledge proof | [`CAWJJ6…USJC`](https://stellar.expert/explorer/testnet/contract/CAWJJ6EO25FDX7ZRIK5IUJBPQSAUENZYNUXWO5JTHMJF27HZ3JXDUSJC) | [`cb23fb74…ed6f`](https://stellar.expert/explorer/testnet/tx/cb23fb7487fcfe1d11cdcee5193084f12638fcb08b742452b1f6d379a26ced6f) |
| [The open tender](OPEN-TENDER.md), offers sealed to a drand round | [`CDE4YB…FNAR`](https://stellar.expert/explorer/testnet/contract/CDE4YBJZBDHRTCQXB47L7EOAHTUGFEMUTIT4A2TGZMSFCVFIOIO3FNAR) | [`9f133de5…3d57`](https://stellar.expert/explorer/testnet/tx/9f133de53d72600f9c4d0143889212e2e7827d07ccc266312a93a1e974e93d57) |
| [Raffle](../examples/raffle), the example that uses the VRF | [`CDFWG7…HPZA`](https://stellar.expert/explorer/testnet/contract/CDFWG73G4REKGQL52OCFVUPEBPRE2I6MFKG2G4SWQVKM55XPVB4FHPZA) | [`ed4674d2…51cb`](https://stellar.expert/explorer/testnet/tx/ed4674d2e069a548701f5bcca1bae333286695f1e4ef6066c38e1fa7858351cb) |
| Oracle: Reflector XLM/USD (not ours) | [`CCYOZJ…RN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) | |
| Stakes: Stellar's own XLM (not ours) | [`CDLZFC…CYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) | |
| Stakes and margin: Circle testnet USDC (not ours) | [`CBIELT…DAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | |

## Retired contracts

Still readable in the explorer.

| Contract | Address | Why it was replaced |
|---|---|---|
| SessionHub v2 | [`CDX2GD…ZBIF`](https://stellar.expert/explorer/testnet/contract/CDX2GDVRSAHUEGG5XHD5IKSEVFMILJOYNZ32PCO7FJQ5BPDN6S5UZBIF) · upload [`cf5aa885…8435`](https://stellar.expert/explorer/testnet/tx/cf5aa885e62afe8d8689680e05b32c85b6c3d0f6af6af1b1873934f7a70e8435) · deploy [`33c8b5de…5468`](https://stellar.expert/explorer/testnet/tx/33c8b5de14697aded9691359a97d1a8cd0a9da0ee5ce031549f618316c125468) | Counted ids: two people opening at once could race for one |
| SessionHub v1 | [`CBK7S5…PG6L`](https://stellar.expert/explorer/testnet/contract/CBK7S5M6GR3HXPLIQNEQSUDLYARDIVUIEWRTTEUQVKWNM2FY4SIHPG6L) | ed25519 only, no oracle |
| Beacon v1 | [`CDZBPW…3ZD7`](https://stellar.expert/explorer/testnet/contract/CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7) | Counted ids |

Six more are listed in `deployments/testnet.json`: a short-lived v2 hub without `verify_mark`, two short-lived v3 hubs whose shared lists grew with every session, so opens in the same ledger ran out of resources, a first VRF, and two proven auctions with a trial key.

What they did: [docs/PROOF.md](PROOF.md#on-contracts-since-replaced).

## Where the code is

| Path | What |
|---|---|
| `contracts/session-hub` | Escrow: TDX quote, hybrid signatures, oracle check, settle, refund. The `practice` feature builds the unattested version |
| `contracts/beacon` | drand quicknet verification, future-round commit and reveal |
| `contracts/vrf` | Random numbers from two signatures, ours and drand's ([how](VRF.md)) |
| `contracts/proven-auction`, `circuits` | The auction that pays on a zero-knowledge proof, and the rules it proves ([how](ZK.md)) |
| `contracts/open-tender` | Offers sealed to a drand round, opened and paid by the contract ([how](OPEN-TENDER.md)) |
| `examples/raffle` | A contract that uses the random numbers: tickets, a pot, refunds |
| `examples/tender` | A handed-in app: the sealed tender |
| `crates/sequencer` | The engine: `app.rs` (what an app is), `session.rs` (seats, sealed messages, the clock, the two signatures), `apps/` (auction, rock paper scissors, private perps), HTTP and WebSocket |
| `crates/app` | `lathra-app`: what an app is written with |
| `crates/auction-proof` | Makes the auction's proof |
| `crates/verifier` | `lathra-verifier`: dcap-qvl TCB and CRL checks, key binding, RTMR3 replay |
| `packages/sdk` | `@lathra/sdk`: the five calls ([docs](SDK.md)) |
| `packages/mcp` | The server for AI agents ([docs](MCP.md)) |
| `apps/web` | Landing, build, demos, explorer, docs |
| `apps/house` | The bots, and the gate in front of the server |
| `deploy/phala` | The attested sequencer's image and the steps behind `scripts/phala.sh` ([guide](PHALA.md)) |
| `deploy/practice` | The practice venue on a public server ([how](../deploy/practice/README.md)) |
| `scripts` | `pnpm start`, `pnpm verify`, `pnpm promises`, testnet deploy, storage rent (`pnpm extend:storage`), beacon relayer (`pnpm relayer`), refunds, cost reader |
