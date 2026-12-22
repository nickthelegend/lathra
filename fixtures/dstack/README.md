# dstack guest agent answers from a real Intel TDX machine

Copied unmodified from [dstack](https://github.com/Dstack-TEE/dstack) v0.6.8, folder
`dstack/verifier/fixtures/`, commit `5c93a28b3ee73f0da5c74686d4d80425afcf78bf`. dstack is
Apache-2.0 licensed, © Phala Network; the full licence is in [LICENSE-dstack](LICENSE-dstack).

| File | What it is |
|---|---|
| `tdx-lite-v1-attest.json` | the answer to `POST /v1/Attest` |
| `tdx-lite-getquote.json` | the answer to `GET /GetQuote` (the older v0 call) |

These are **someone else's machines**, not a Lathra enclave: both quotes are over the report data
`0x42` × 64. Lathra uses them to test that it reads both kinds of answer, and that the hub accepts
what dstack 0.6 produces on real hardware.
