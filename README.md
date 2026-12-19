# Lathra

**Post-quantum private sessions for Stellar.** Attestation and post-quantum signatures are both checked in the contract.

Traders deposit USDC once on Soroban. Their perps orders are sealed to an Intel TDX enclave and matched there, unseen. The **SessionHub contract itself** does three things:
- verifies the enclave's TDX DCAP quote;
- requires every settlement to carry an ed25519 **and** an ML-DSA-65 signature from the attested key pair;
- re-reads the oracle price the enclave used.

Then it settles everyone in one transaction. *Lathra* is Greek for "in secret".

Three rails, each checked where it can be checked:

| Rail | What it does | Checked by |
|---|---|---|
| **TEE sessions** | An Intel TDX sequencer (Phala dstack) holds orders and positions. Its quote binds an ed25519 key, an ML-DSA-65 key and an X25519 order key. | **The Soroban contract**: quote signature, QE report, PCK chain to the pinned Intel root, QE identity, debug bit, measurement allowlist, key binding. TCB, CRLs and the event log are checked off chain by `lathra-verifier` (dcap-qvl). |
| **Beacon randomness** | drand quicknet rounds order fills inside each batch and are signed into the settlement. This is beacon randomness, **not a VRF**. | **The beacon contract**: BLS12-381 pairing plus a G1 subgroup check. |
| **FHE rail (EXPERIMENTAL)** | Positions and margin are tfhe-rs `FheInt64` ciphertexts inside the enclave. Margin and liquidation checks run on ciphertexts. | Nobody on chain. Trust equals the TEE's; see [SECURITY.md](docs/SECURITY.md). |

The showcase is a **private XLM-PERP market**:
- margined in testnet USDC, up to 10x, long or short, market or limit;
- frequent batch auctions at one uniform price;
- funding toward the Reflector XLM/USD mark, and liquidations against it;
- the network sees only ciphertext.

## Live on Stellar testnet

| Piece | Address / tx | Link |
|---|---|---|
| SessionHub v2 (hybrid PQ settle, SEP-40 mark) | `CDX2GDVRSAHUEGG5XHD5IKSEVFMILJOYNZ32PCO7FJQ5BPDN6S5UZBIF` | [contract](https://stellar.expert/explorer/testnet/contract/CDX2GDVRSAHUEGG5XHD5IKSEVFMILJOYNZ32PCO7FJQ5BPDN6S5UZBIF) |
| SessionHub v2 WASM upload / deploy | `cf5aa885…8435` / `33c8b5de…5468` (WASM sha256 `2bb779ec…4c63`) | [upload](https://stellar.expert/explorer/testnet/tx/cf5aa885e62afe8d8689680e05b32c85b6c3d0f6af6af1b1873934f7a70e8435) · [deploy](https://stellar.expert/explorer/testnet/tx/33c8b5de14697aded9691359a97d1a8cd0a9da0ee5ce031549f618316c125468) |
| Beacon (drand quicknet, BLS12-381) | `CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7` | [contract](https://stellar.expert/explorer/testnet/contract/CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7) |
| Oracle (Reflector XLM/USD, not ours) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | [contract](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63) |
| Margin token (Circle testnet USDC SAC, not ours) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | [contract](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| SessionHub v1 (retired: ed25519 only, no oracle) | `CBK7S5M6GR3HXPLIQNEQSUDLYARDIVUIEWRTTEUQVKWNM2FY4SIHPG6L` | [contract](https://stellar.expert/explorer/testnet/contract/CBK7S5M6GR3HXPLIQNEQSUDLYARDIVUIEWRTTEUQVKWNM2FY4SIHPG6L) |

`deployments/testnet.json` has every id, WASM hash and tx. `deployments/testnet-runs.jsonl` logs every transaction the tests and scripts sent: 108 rows, each with a label saying what it proves.

### Proof transactions

| What it proves | Tx |
|---|---|
| **ML-DSA-65 + ed25519 hybrid signature verified in a Soroban transaction** (CAP-87; 4,274,648 instructions) | [`8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf`](https://stellar.expert/explorer/testnet/tx/8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf) |
| same, latest full-suite run | [`30348db658472ca87ea686bc54f30400f4ac795b37078f5f06ac23500029c535`](https://stellar.expert/explorer/testnet/tx/30348db658472ca87ea686bc54f30400f4ac795b37078f5f06ac23500029c535) |
| **SessionHub reads Reflector and matches the signed mark** (`verify_mark`, 11938490594324 at 1797510600) | [`3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90`](https://stellar.expert/explorer/testnet/tx/3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90) |
| same, session #14 (11963246771929 at 1797513600) | [`e487ba7a08a0f021e8ca5064e1bfd1510e918cafb1da9f64bb7da249272e9c44`](https://stellar.expert/explorer/testnet/tx/e487ba7a08a0f021e8ca5064e1bfd1510e918cafb1da9f64bb7da249272e9c44) |
| **Intel's sample TDX v4 quote verified in Soroban**: SAMPLE from dcap-qvl, not our enclave; 20,412,952 instructions, 5.1% of the limit | [`7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7`](https://stellar.expert/explorer/testnet/tx/7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7) |
| Live drand round verified on chain by pairing | [`bfafce346a7206074b9117e8654971b81dbe809d6315ecbb8e1492a1fd8b424b`](https://stellar.expert/explorer/testnet/tx/bfafce346a7206074b9117e8654971b81dbe809d6315ecbb8e1492a1fd8b424b) |
| Commit to a future round, reveal from the verified signature | [`c99b452b24febbc85eeaba1620642e1835b093a4107e3f6148cbfa34bd95cd84`](https://stellar.expert/explorer/testnet/tx/c99b452b24febbc85eeaba1620642e1835b093a4107e3f6148cbfa34bd95cd84) |
| **USDC margin path, session #15:** two traders swap testnet XLM for USDC on the DEX ([`5b914622…16f4`](https://stellar.expert/explorer/testnet/tx/5b914622f8eaf63771c8c61342465d7d3a041dda0c22c07d74cec94dabaf16f4), [`d958b63b…b852`](https://stellar.expert/explorer/testnet/tx/d958b63bfa2516e1b8e900b975d7639b5e78c0198b16f25ba258276e0a66b852)), then the session opens with Reflector as oracle ([`a6a05223…84ab`](https://stellar.expert/explorer/testnet/tx/a6a05223b666935d6a9064e5aca4e01869166a53842624174aa330a53ab184ab)), both deposit 5 USDC ([`d1c6ae88…18a0`](https://stellar.expert/explorer/testnet/tx/d1c6ae884392a3f878b4e91ef8e70a4a3c993524e157eb50ef6eb6bf353918a0), [`255f362a…0ceb`](https://stellar.expert/explorer/testnet/tx/255f362a043ac7b9fa51b1f3536f06f8f24847d7c03acfb7cfcab07f01fe0ceb)), and with no attested settle both get their 5 USDC back after the timeout | refund [`9fbb8c33c6e914edf0444dec895d42b280dd691842e2eec1d7afae2eb5552149`](https://stellar.expert/explorer/testnet/tx/9fbb8c33c6e914edf0444dec895d42b280dd691842e2eec1d7afae2eb5552149) |
| Same open → deposit → refund path with native XLM, session #16 | refund [`2be4e751750d7c9f3eddfeeb045c1dad42327524f7e4185a75a8ad37d07462d9`](https://stellar.expert/explorer/testnet/tx/2be4e751750d7c9f3eddfeeb045c1dad42327524f7e4185a75a8ad37d07462d9) |

Session ids restart with each SessionHub deployment: #1–#4 are on v1, and v2 counts up from #1 (every `pnpm test:testnet` run opens a few more, so the explorer shows a higher number than the sessions listed above).

## BLOCKED: our own enclave, its settlement, and live two-browser trading

These need a TDX machine, and nothing here fakes one. There is no mock enclave and no dev mode that passes the on-chain check. Without a quote, the sequencer answers every market route with `Setup required: no TDX quote (run on Phala Cloud TDX)`, and the web terminal shows that state.

What Nick needs to provide:
1. A **Phala Cloud account**, an **API key** (`PHALA_CLOUD_API_KEY`, kept in a gitignored `.env`) and credit for **one TDX CVM** (at least 4 vCPUs and 4 GB RAM).
2. A container registry to push `deploy/phala/Dockerfile` to, pinned by `@sha256` digest.

Then the steps in [deploy/phala/README.md](deploy/phala/README.md):
- `phala deploy`;
- `lathra-verifier --attestation att.json` checks TCB, CRLs, the key binding and the RTMR3 replay;
- the admin calls `allow_measurement`;
- anyone calls `register_enclave(quote, ed25519 key, ML-DSA-65 key)`.

From then on, two people with two browsers on `/trade` can open a market, deposit USDC, trade and settle with the hybrid signature.

## Run it

You need Node 22+, pnpm 10, Rust 1.95+ with the `wasm32v1-none` target, and stellar CLI 30.1+.

```bash
pnpm install
pnpm test                 # SDK unit tests (28)
pnpm test:contracts       # SessionHub + beacon (46)
cd crates && cargo test --release -p lathra-sequencer -p lathra-verifier   # 26 + 7 (FHE tests take ~3 min)
pnpm test:testnet         # real Stellar testnet transactions (13); funds fresh accounts with friendbot
pnpm --filter @lathra/web dev    # web app on http://localhost:5180
pnpm relayer              # posts drand rounds to the beacon contract (anyone may run it)
cd crates && cargo run --release -p lathra-sequencer   # refuses with Setup required unless on Phala TDX
```

The testnet suite's admin steps (briefly allowlisting the SAMPLE measurement) sign with the stellar CLI identity named in `LATHRA_ADMIN` (default `lathra-deployer`). Its key lives in the stellar CLI's config, never in this repo.

## Layout

| Path | What |
|---|---|
| `contracts/session-hub` | Soroban escrow. It verifies the TDX quote on chain, checks hybrid ed25519 + ML-DSA-65 signatures and the SEP-40 mark, and handles settle and refund. |
| `contracts/beacon` | drand quicknet verification, future-round commit and reveal |
| `crates/sequencer` | TDX sequencer: dstack quote gate, key generation, sealed orders, the XLM-PERP batch engine, FHE accounts, HTTP + WebSocket |
| `crates/verifier` | `lathra-verifier`: dcap-qvl TCB/CRL checks, key binding, RTMR3 event-log replay |
| `packages/sdk` | `@lathra/sdk`: hub, beacon, PQ, oracle, orders, USDC, sequencer clients ([docs](docs/SDK.md)) |
| `apps/web` | Landing, `/trade` terminal, explorer, docs |
| `deploy/phala` | Dockerfile and dstack compose for Phala Cloud |
| `scripts` | Testnet deploy, beacon relayer, refunds, tx cost reader |

## Docs

- [Architecture](docs/ARCHITECTURE.md): what runs where; the attestation table; PQ; oracle; FHE.
- [Security](docs/SECURITY.md): the trust table, what the contract enforces and what it does not, and the FHE threat model.
- [SDK](docs/SDK.md).
- [Comparison](docs/COMPARISON.md): SDF stellar-dark-pool, MagicBlock Private ER, Renegade, Zenex, Moonlight, Drand-Relay, NebulaVRF, VRF-Soroban, OZ Confidential Token.
- [Testing](TESTING.md): 122 tests, costs, FHE timings.

## Credits

- **SDF's stellar-dark-pool** put a TEE matching engine on Stellar and named contract-level attestation as the remaining work; Lathra does that part.
- **Renegade** set the bar for dark-pool privacy without hardware.
- **Zenex** is the live perps venue on Stellar.
- **Drand-Relay, NebulaVRF and VRF-Soroban** showed BLS12-381 randomness on Soroban.
- **Phala's dcap-qvl** supplies the TDX sample quotes and the off-chain checks.
- **Reflector** supplies the price feed.
- **Art generated with ChatGPT** (OpenAI's image model). The v2 set (35 images in `apps/web/public/art/v2/`) was made in ChatGPT itself; the first set came through the Codex CLI. Prompts: `docs/ART.md` and `apps/web/public/art/PROMPTS.md`.

## License

MIT, Copyright (c) 2026 Nivesh Gajengi.
