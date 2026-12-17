# Intel TDX sample quotes (real, Intel-signed)

These files are copied unmodified from Phala Network's
[dcap-qvl](https://github.com/Phala-Network/dcap-qvl) repository, `sample/` folder,
at commit `58d69b61ff582c7e5bcec20f28c0f4973d08a350`. dcap-qvl is MIT licensed,
Copyright (c) 2026 Phala Network; the full licence is in [LICENSE-dcap-qvl](LICENSE-dcap-qvl).

| File | What it is |
|---|---|
| `tdx_quote` | TDX DCAP quote v4 (5006 bytes), signed by a real Intel TDX quoting enclave; PCK chain to the Intel SGX Root CA embedded |
| `tdx_quote_outdated` | TDX quote v5 (TDX 1.5 body), TCB status OutOfDate in its collateral |
| `tdx_quote_td15ex` | TDX quote v5 with the TDX 1.5ex body (type 4) |
| `*_collateral.json` | The matching Intel PCS collateral (TCB Info, QE Identity, CRLs, issuer chains) used by the off-chain checks |
| `intel_sgx_root_ca.der` | Intel SGX Root CA (dcap-qvl `src/TrustedRootCA.der`), SHA-256 fingerprint `44a0196b2b99f889b8e149e95b807a350e7424964399e885a7cbb8ccfab674d3` |

These are **sample quotes from someone else's TDX machine**, not a Lathra enclave.
Lathra uses them to prove the on-chain verifier against real Intel signatures.
