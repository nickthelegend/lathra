# Built during the hackathon

Nothing of Lathra existed before the hackathon opened on Dec 14, 2026: no code, no contract, no design, no art. The first commit is [`c582bec`](https://github.com/nickthelegend/lathra/commit/c582bec) of Dec 17, 11:33 UTC, and our first transaction on testnet is [`9c178dcf…b978`](https://stellar.expert/explorer/testnet/tx/9c178dcf72e4888dac2e6f24dab9cada28134d34ddd389f62ea51b8b3310b978), six minutes later. The whole history is here:

| When | Commits | What was built |
|---|---|---|
| Before Dec 14 | none | Nothing |
| Dec 17 | [`c582bec`](https://github.com/nickthelegend/lathra/commit/c582bec) to [`8f16b84`](https://github.com/nickthelegend/lathra/commit/8f16b84), 31 commits | The beacon and SessionHub contracts, the TDX quote check in Soroban, post-quantum signatures, the SDK, the sequencer (first a dice game, then the XLM-PERP engine), the first web app |
| Dec 18 and 19 | [`b503b57`](https://github.com/nickthelegend/lathra/commit/b503b57) to [`6ccf915`](https://github.com/nickthelegend/lathra/commit/6ccf915), 11 commits | Motion, art, the second version of every screen, a first run from a fresh clone |
| Dec 22 to 24 | [`ab8e3c5`](https://github.com/nickthelegend/lathra/commit/ab8e3c5) to [`2f5ec20`](https://github.com/nickthelegend/lathra/commit/2f5ec20) | SessionHub v3 and the practice venue, the bot, `pnpm start`, rounds between two browsers, every screen redrawn, fees at any storage price, the steps for a TDX machine, CI, `pnpm verify`. On Dec 23 a rented TDX machine, and from [`bd835b2`](https://github.com/nickthelegend/lathra/commit/bd835b2) the engine for many apps, the sealed auction, rock paper scissors, the SDK's five calls |
| Dec 25 on | [`f006b2f`](https://github.com/nickthelegend/lathra/commit/f006b2f) to the latest | Random numbers: the VRF contract, its prover in the server, `lathra.random()`, the raffle, the page `/random`. The encrypted accounts of private perps, shown while they are calculated. The auction that pays on a zero-knowledge proof: circuit, contract, key. A second rented TDX machine, and the sealed tender. On Dec 30 its own page, five lies to send to Stellar (`/cheat`), the server for AI agents, and [the open tender](OPEN-TENDER.md): contract, SDK calls and page |

**Shared with our other Stellar projects of the same days.** The motion helpers (`apps/web/src/motion/kit.tsx`) started in Daka on Dec 18. The fee bump and the top-up (`packages/sdk/src/fee-bump.ts`, `top-up.ts`) started in Orak on Dec 22. The other way round, the drand client (`packages/sdk/src/beacon.ts`) and a deploy helper (`scripts/lib/tx.sh`) started here on Dec 17 and went to Dohyo and Juno.

**From our older projects: nothing.**

**Not ours.** Intel's sample quotes and the off-chain quote checker ([dcap-qvl](https://github.com/Phala-Network/dcap-qvl), in `fixtures/dcap`), dstack's sample answers (`fixtures/dstack`), drand's numbers, Reflector's prices, Circle's test USDC, the packages in `package.json` and `Cargo.toml`, and the fonts (Inclusive Sans, Maple Mono).

## Credits

- **SDF's stellar-dark-pool** put a TEE matching engine on Stellar and named contract-level attestation as the remaining work; Lathra does that part.
- **Renegade** set the bar for dark-pool privacy without hardware.
- **Zenex** is the live perps venue on Stellar.
- **Drand-Relay, NebulaVRF and VRF-Soroban** showed BLS12-381 randomness on Soroban.
- **Phala's dcap-qvl** supplies the TDX sample quotes and the off-chain checks.
- **Reflector** supplies the price feed.
- **Art generated with ChatGPT** (OpenAI's image model). The v5 set (5 images in `apps/web/public/art/v5/`), the v3 set (7 images in `apps/web/public/art/v3/`) and the v2 set (34 WebP images in `apps/web/public/art/v2/`) were made in ChatGPT itself; the first set came through the Codex CLI. Prompts: `docs/ART.md` and `apps/web/public/art/PROMPTS.md`.
