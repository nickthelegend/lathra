# Running the sequencer on Phala Cloud (BLOCKED: needs Nick's Phala account)

1. `docker build -f deploy/phala/Dockerfile -t <registry>/lathra-sequencer .` and push it; note the `@sha256:` digest.
2. `LATHRA_IMAGE=<registry>/lathra-sequencer@sha256:<digest> phala deploy --compose deploy/phala/docker-compose.yml`
   (needs a Phala Cloud account, an API key in `PHALA_CLOUD_API_KEY`, and credit for one TDX CVM).
3. `curl https://<app-url>/attestation > att.json`: the quote, event log, the ed25519 session key, the
   ML-DSA-65 key, the X25519 order key and report_data.
4. Off chain: `lathra-verifier <quote hex> --attestation att.json --event-log events.json` (TCB status, CRLs,
   report_data binds all three keys, RTMR3 replay to the compose hash).
5. On chain, as admin: `allow_measurement(<measurement>, "phala-dstack lathra <version>")`, then anyone calls
   `register_enclave(<quote>, <session key>, <ML-DSA-65 key>)`. From then on the sequencer's `/status` shows
   `registered: true`, and XLM-PERP markets can be opened, traded and settled with hybrid signatures.

A 2-trader batch on FHE accounts takes about 54 s on an Apple M4, so `LATHRA_BATCH_SECS` is 60. Size the CVM
with at least 4 vCPUs and 4 GB RAM (the tfhe-rs server key plus ciphertexts take about 800 MB).

Without the dstack socket the sequencer starts, serves `/status`, and refuses every session with
`Setup required: no TDX quote (run on Phala Cloud TDX)`. `DSTACK_SIMULATOR_ENDPOINT` is refused on purpose:
the simulator's quotes are not Intel-signed and the contract would reject them anyway.
