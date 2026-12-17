# @lathra/sdk

TypeScript client for Lathra on Stellar. It works in Node 20+ and in the browser; the web app uses it directly.

```ts
import { SessionHub, BeaconContract, SequencerClient, TESTNET, keypairSigner } from "@lathra/sdk";
```

Contract calls go through `@stellar/stellar-sdk`'s contract client:
- **reads** are simulations, with no fee and no signer;
- **writes** are signed and sent.

A refused call throws a `LathraError` whose `code` is the contract's error name (for example `BeaconRoundNotInFuture`). The SDK parses the code from the simulation error, because the contract spec carries only doc text.

## Check an attestation

```ts
const hub = await SessionHub.connect(TESTNET);              // read-only
const att = await hub.checkAttestation(quoteBytes);          // runs the on-chain verifier by simulation
att.measurement;  // sha256(MRTD ‖ RTMR0..3), the allowlist key
att.reportData;   // first 32 bytes must be enclaveBinding(sessionKey)
await hub.isMeasurementAllowed(att.measurement);             // { allowed, label }
await hub.listEnclaves();                                    // registered enclave keys
```

`parseTdxQuote(bytes)` reads the same fields locally, without the chain.

For TCB status, CRLs and the event log, run the Rust `lathra-verifier` (dcap-qvl).

## Open a session, deposit, settle

```ts
const signer = keypairSigner(Keypair.fromSecret(process.env.PLAYER_SECRET!), TESTNET.passphrase);
const hub = await SessionHub.connect(TESTNET, signer);

const { result: id, txHash } = await hub.openSession(signer.publicKey, {
  enclave: game.enclaveKey,          // from the sequencer
  token: TESTNET.nativeToken,        // any SAC
  players: [alice, bob],
  stake: 10_000_000n,                // per player, in the token's base units
  beaconRound: BigInt(game.beaconRound),   // >= 2 rounds ahead of ledger time
  seedCommitment: game.seedCommitment,     // sha256 of the enclave's secret seed
  timeoutSecs: 1800,
});
await hub.deposit(id, signer.publicKey);   // each player, with their own signer

// after the game: the enclave's signed result, from the sequencer
await hub.settle({ id, payouts, stateRoot, nonce, deadline, signature });

// or, after the timeout, anyone:
await hub.refund(id);
```

`settleDigest(ctx, args)` computes the digest the enclave signs, the same bytes as the contract's `settle_digest`. Tests cross-check it against the deployed contract and against the Rust sequencer.

## Act: play through the sequencer

```ts
const seq = new SequencerClient("https://<your-phala-app>");
const status = await seq.status();          // { ready: false, reason: "Setup required: ..." } without TDX
const game = await seq.createGame(alice, bob, 10_000_000n);
// ...openSession + deposits as above...
await seq.bindSession(game.gameId, id);

const conn = seq.connect(game.gameId, alice,
  (msg) => Buffer.from(aliceKeypair.sign(Buffer.from(msg))).toString("hex"),  // or a SEP-53 wallet signature
  (m) => { if (m.type === "your-dice") show(m.dice); });
conn.bid(3, 5);   // "three 5s"
conn.liar();      // call the last bid
```

Without a TDX quote, every game route answers HTTP 503 with `setupRequired: true`. `SequencerError.setupRequired` tells you so.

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
| `UnknownEnclave`, `EnclaveExpired`, `EnclaveRevoked` | Settle by an enclave that is not attested |
| `BeaconRoundNotInFuture`, `BeaconRoundNotVerified` | Randomness timing |
| `TimeoutNotReached`, `SessionTimedOut`, `DeadlinePassed`, `BadNonce`, `BadPayouts` | Session lifecycle |

The full tables are `HUB_ERRORS` and `BEACON_ERRORS` in `src/errors.ts`.
