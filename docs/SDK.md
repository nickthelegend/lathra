# @lathra/sdk

TypeScript client for Lathra on Stellar. It works in Node 20+ and in the browser; the web app uses it directly.

```ts
import { SessionHub, BeaconContract, SequencerClient, PriceFeed, TESTNET, keypairSigner } from "@lathra/sdk";
```

Contract calls go through `@stellar/stellar-sdk`'s contract client:
- **reads** are simulations, with no fee and no signer;
- **writes** are signed and sent, with room for rent on top of the simulated fee (25% plus 1 XLM; what is not used is refunded). A plain transaction's fee field stops at about 429 XLM. When the offer is bigger, a signer made with `keypairSigner` puts the call inside a fee bump, whose field is 64 bits. If the wallet cannot pay, or the signer cannot make a fee bump, the call throws `FeeTooHigh` before anything is sent. If the network stops answering after a fee bump went out, it throws `SentError` with the hash: read that with `onLedger(net, hash)`, and do not send the call again before you know. `hub.openCost(creator, args)` gives the fee without sending.

A refused call throws a `LathraError` whose `code` is the contract's error name (for example `BeaconRoundNotInFuture`). The SDK parses the code from the simulation error, because the contract spec carries only doc text.

## Check an attestation

```ts
const hub = await SessionHub.connect(TESTNET);              // read-only
const att = await hub.checkAttestation(quoteBytes);          // runs the on-chain verifier by simulation
att.measurement;  // sha256(MRTD ‖ RTMR0..3), the allowlist key
att.reportData;   // first 32 bytes must be enclaveBinding(edKey, mlDsaKey)
await hub.isMeasurementAllowed(att.measurement);             // { allowed, label }
await hub.listEnclaves();                                    // registered enclave keys
```

`parseTdxQuote(bytes)` reads the same fields locally, without the chain.

`checkAttestationKeys(await seq.attestation())` checks, client side, that the quote's report_data binds the sequencer's ed25519 and ML-DSA-65 keys (first half, also checked on chain) and its X25519 order key (second half, which only clients check). Do this before sealing orders to the key.

For TCB status, CRLs and the event log, run the Rust `lathra-verifier` (dcap-qvl).

## Open a margin session, deposit, settle

```ts
const signer = keypairSigner(Keypair.fromSecret(process.env.TRADER_SECRET!), TESTNET.passphrase);
const hub = await SessionHub.connect(TESTNET, signer);

const { result: id, txHash } = await hub.openSession(signer.publicKey, {
  enclave: market.enclaveKey,               // from the sequencer
  token: TESTNET.usdcToken,                 // testnet USDC SAC (any SAC works)
  players: [alice, bob],
  stake: 50_000_000n,                       // 5 USDC each (7 decimals)
  beaconRound: BigInt(market.beaconRound),  // >= 2 rounds ahead of ledger time
  seedCommitment: market.seedCommitment,
  timeoutSecs: market.timeoutSecs,
  oracle: { contract: TESTNET.oracle, asset: "XLM" },   // Reflector XLM/USD; omit for none
});
// ids are salted by the caller, so they are known before sending: hub.sessionIdFor(creator, salt)
await hub.deposit(id, signer.publicKey);   // each trader, with their own signer

// after trading: the enclave's hybrid-signed settlement, from the sequencer
await hub.settle({ id, payouts, stateRoot, nonce, deadline, mark, signature, pqSignature });

// or, after the timeout, anyone:
await hub.refund(id);
```

`settleDigest(ctx, args)` and `checkpointDigest(ctx, args)` compute the digests the enclave signs, the same bytes as the contract. Tests cross-check them against the deployed contract and the Rust sequencer.

Testnet USDC has no faucet. `buyTestUsdc(TESTNET, keypair, "50")` adds the trustline and swaps 50 friendbot XLM for USDC on the testnet DEX (a real path payment). `balances(address)` reads XLM and USDC.

## Post-quantum signatures

```ts
import { hybridKeygen, signHybrid, verifyHybrid, pqKeyHash, enclaveBinding } from "@lathra/sdk";

const { keys, edSecret, pqSecret } = hybridKeygen();    // ed25519 + ML-DSA-65 (noble)
const sig = signHybrid(digest, edSecret, pqSecret);       // { ed: 64 bytes, pq: 3309 bytes }
verifyHybrid(digest, keys, sig);                          // both must hold; context "lathra/v2"
await hub.checkHybridSignature({ digest, edKey, signature, pqKey, pqSignature });  // hex strings; the contract's own check
await hub.getPqKey(sessionKey);                           // the ML-DSA key registered with an enclave
```

## Mark price

```ts
const feed = await PriceFeed.connect(TESTNET);   // Reflector XLM/USD, 14 decimals, 300 s resolution
await feed.last();                               // { price, timestamp }
await feed.history(20);                          // newest first; Reflector testnet returns nothing above ~20
await hub.verifyMark(id, mark);                  // settle's oracle check alone: true or OraclePriceMismatch
```

## Trade through the sequencer

```ts
const seq = new SequencerClient("https://<your-phala-app>");
const status = await seq.status();     // { ready: false, reason: "Setup required: ..." } without TDX
const keysOk = checkAttestationKeys(await seq.attestation());
const market = await seq.createMarket([alice, bob], 50_000_000n);
// ...openSession + deposits as above...
await seq.bindSession(market.marketId, id);

const conn = seq.connect(market.marketId, alice, status.orderKey,
  (msg) => Buffer.from(aliceKeypair.sign(Buffer.from(msg))).toString("hex"),  // or a SEP-53 wallet signature
  (m) => { if (m.type === "welcome") trade(); if (m.type === "account") show(m); });
// in trade(). Before "welcome", or when the line is lost, conn.ready is false and nothing is sent
conn.order({ side: "long", kind: "limit", size: 250, limit: 119_500, leverage: 5 });  // sealed before it is sent
conn.cancel(orderId);
```

`sealOrder(orderKey, order, marketId, trader)` is what `conn.order` uses: X25519 + HKDF-SHA256 + ChaCha20-Poly1305, with the market and the trader as associated data. Prices are micro-USD per XLM (`priceToMicro(reflectorPrice)`).

`conn.settle()` asks to end the round early; the sequencer signs the settlement once every trader has asked.

### The practice venue

`pnpm start` runs a sequencer without attestation, on its own contract. `practiceNet` points the SDK at it:

```ts
import { practiceNet } from "@lathra/sdk";

const seq = new SequencerClient("http://localhost:8790");
const status = await seq.status();              // { venue: "practice", warning, house, busy, ... }
const hub = await SessionHub.connect(practiceNet(TESTNET), signer);
await hub.venue();                              // "practice"; "attested" on TESTNET.sessionHub

// opening a round, your open rounds and the operator's window are for whoever holds the key
const alice = { address: kp.publicKey(), sign: (msg) => Buffer.from(kp.sign(Buffer.from(msg))).toString("hex") };
const market = await seq.createMarket([alice.address, status.house], 1_000_000_000n, alice);  // market.traders: which bot it is
await seq.myMarkets(alice);
await seq.operatorView(market.marketId, alice); // what the operator can read of you and the bot; other people's terms are null
```

A full venue answers 503 with `freeIn`, the seconds until a place is free at the latest (`SequencerError.freeIn`).

Without a TDX quote and without `--unattested-dev`, every market route answers HTTP 503 with `setupRequired: true`. `SequencerError.setupRequired` tells you so.

## Verify randomness

```ts
import { fetchRound, verifyRound, BeaconContract, futureRound } from "@lathra/sdk";

const r = await fetchRound("latest");      // from api.drand.sh (mirrors as fallback)
verifyRound(r);                            // BLS12-381 check in JS (noble-curves), against the pinned quicknet key

const beacon = await BeaconContract.connect(TESTNET, signer);
await beacon.submit(r);                     // the contract re-verifies with host functions; anyone may post
await beacon.verifyRound(r);                // same check, simulation only
const { result: cid } = await beacon.commit(signer.publicKey, futureRound(30), tag);
await beacon.reveal(cid);                   // after the round is posted
```

## Errors

| Error | Meaning |
|---|---|
| `SequencerError` with `setupRequired: true` | The sequencer has no TDX quote |
| `SignatureInvalid` (a P-256 signature failed in the host), `QeReportDataMismatch`, `PckRootNotIntel`, `PckIssuerMismatch`, `PckCertificateExpired`, `QeIdentityMismatch`, … | An on-chain DCAP check failed |
| `MeasurementNotAllowed`, `ReportDataMismatch`, `TdDebugMode` | Registration policy |
| `SessionExists`, `PracticeKeyTaken` | The same creator reused a salt; a practice key is already registered with another ML-DSA key |
| `UnknownEnclave`, `EnclaveExpired`, `EnclaveRevoked` | Settle by an enclave that is not attested |
| `PqSignatureMissing`, `PqSignatureInvalid` | Settle or checkpoint without a valid ML-DSA-65 half |
| `OraclePriceMismatch` | The signed mark is not the oracle's price at that timestamp |
| `BeaconRoundNotInFuture`, `BeaconRoundNotVerified` | Randomness timing |
| `TimeoutNotReached`, `SessionTimedOut`, `DeadlinePassed`, `BadNonce`, `BadPayouts` | Session lifecycle |

The full tables are `HUB_ERRORS` and `BEACON_ERRORS` in `src/errors.ts`.
