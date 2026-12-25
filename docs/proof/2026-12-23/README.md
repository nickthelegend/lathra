# Our secure machine of 23 December 2026

On that day Lathra ran for the first time on a real secure machine: Intel TDX, rented from Phala Cloud. It was the program of commit [`ec37a2b`](https://github.com/nickthelegend/lathra/tree/ec37a2b), which did one thing: private perps. The engine for apps came later; it ran in [another machine, on 25 December](../../PROOF.md#the-secure-machine-december-25). The machine was deleted 70 minutes after its start, its keys went with it, and the contract [refuses them since](https://stellar.expert/explorer/testnet/tx/0a4a12ef010506e5596e8cb679af07b9d9a5288ea7d4f654abf2a01443394eba). This folder keeps what it said about itself, so anyone can still check it.

```bash
pnpm install
pnpm proof
```

That needs neither the machine nor us. It reads the files here and asks Stellar:

| It checks | With |
|---|---|
| The machine was not in debug mode, and its quote covers the keys that sign results and the key orders were locked to | `attestation.json` |
| The boot record adds up to the quote's last register (RTMR3) | `attestation.json` |
| The operating system is dstack 0.6.7, by the hash in [dstack's release notes](https://github.com/Dstack-TEE/dstack/releases/tag/v0.6.7) | the boot record, `about.json` |
| The machine was started with exactly these settings: our compose file with our image, and [one script of Phala's](../../PHALA.md#the-script-phala-adds) | `app-compose.json` |
| Intel signed the quote, and the contract took the machine's key because of it | [the transaction](https://stellar.expert/explorer/testnet/tx/459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199) |
| The rounds were settled with that key | [the contract](https://stellar.expert/explorer/testnet/contract/CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P) |

## What it did

| | Round 1 | Round 2 |
|---|---|---|
| Who played | two throwaway accounts, by script | two browsers, by invite link, at 1440 and 390 px |
| Machine | Intel TDX, Phala's `tdx.small`: 1 CPU, 2 GB | the same |
| One match ([why so slow](../../ARCHITECTURE.md#the-attested-build)) | 266 s | about 290 s |
| From opening to payout | 8.5 min | 9.5 min |
| Paid out of 200 USDC | [98.80 / 101.20](https://stellar.expert/explorer/testnet/tx/70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a) | [100.02 / 99.98](https://stellar.expert/explorer/testnet/tx/22ccdf3fbb7c1af2466e2ed4f143920e493e91566a0f65c51f4d29b48a8b6607) |

The page checked the machine's proof before it said "Attested":

<img src="../../shots/attested-join.webp" width="230" alt="The join screen on a phone on December 23, connected to the secure machine: Attested, only the machine reads your orders">

What each step printed that day, with its time and transaction, is in `steps.txt`.

## Two more checks

**Intel's lists: was the hardware up to date?** On that day Intel said `UpToDate`, with no advisory (`intel-report.json`). To ask again, with Rust installed:

```bash
cd crates
cargo run --release -p lathra-verifier -- "$(jq -r .quote ../docs/proof/2026-12-23/attestation.json)" --attestation ../docs/proof/2026-12-23/attestation.json
```

Intel's lists change, so a later answer can differ.

**The operating system's own measurements.** dstack's verifier recomputes them from the published system. GitHub ran it [on the live machine](https://github.com/nickthelegend/lathra/actions/runs/51299876387) and it accepted. On Linux, with Rust, `protoc` and `clang`:

```bash
deploy/phala/dstack.sh ci/dstack
deploy/phala/os-check.sh ci/dstack docs/proof/2026-12-23/dstack-evidence.json "$(jq -r .reportData docs/proof/2026-12-23/attestation.json)"
```

## What this does not show

- That a secure machine runs now. None does: the page's rounds are played on our practice server, which is **not attested**.
- That the chip has no flaw. You trust Intel for that.
- Which source the image was built from. GitHub [built it](https://github.com/nickthelegend/lathra/actions/runs/51260461027) that day. The matching engine in `crates/` stayed the same up to commit [`a420105`](https://github.com/nickthelegend/lathra/tree/a420105); later changes to it were never on that machine. [PHALA.md](../../PHALA.md#how-to-know-it-really-worked) says how to build it again and compare.
