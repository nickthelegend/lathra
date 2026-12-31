# Security model

Lathra is hackathon software on Stellar **testnet**. It is unaudited. This page says what each part protects, what it trusts and what it does not do.

## Open tenders

The [quicknet tender](OPEN-TENDER.md) bypasses the session operator. Its confidentiality depends on drand withholding the round signature and the local client protecting its input. All valid prices become public at release. The contract checks the verified round and each opening against U and W. It cannot tell whether a malformed V prevented an independent opening. An unopened bid can lose its deposit even if the problem was censorship or a missed deadline. The ledger clock may lag beyond the 30-second bidding lead.

## What can the operator see?

For server-based sessions, the operator is whoever runs the server. Without a secure machine you trust them with every message.

| | Without a secure machine (what runs today) | In a secure machine (none runs now) |
|---|---|---|
| Your bid, hand or order | **Yes, if they change the program.** It has no route and no log that shows a message, except private perps: there the operator's window (Peek) shows orders on purpose | No: opened only inside the machine |
| When you send something | Yes | Yes |
| How long it is, from outside | The piece count can reveal a size range. Messages go in pieces of 4,096 bytes, both ways. Only a message over 1,792 bytes takes two or three, and what everybody may see as many as it needs | The same |
| What the app answers you | Yes | No: sealed to a key that your program makes for this one line |
| Can they use what they read, or tell somebody? | **Yes, if they are dishonest** | Not without changing the program, which changes its measurement |
| Can they run other code than the app they were handed? | **Yes.** The SDK only makes them put the app's sha256 into the session's hash on Stellar. It can't see what runs | Not without changing the program, which changes its measurement |
| Can they invent a result? | **Yes: a practice key can sign any payouts that add up to the pot.** Your SDK notices a message of yours that is missing from the log, not a rule that was broken. **The default auction is different:** its contract pays only on [a proof](#the-auctions-proof) | No: only the measured program holds the signing keys |
| Can they pay anybody outside the session? | No: the contract pays the pot to the session's players only | No: same check |
| Can they fake a price? | They can't invent one: the contract asks Reflector. They could sign an older real one | Not without changing the program, which changes its measurement |
| Can they stop the service? | Yes: everybody gets their stake back after the timeout | Yes: same refund |
| Contract | `practiceHub`: `venue()` returns `practice`. The auction: `provenAuction` | `sessionHub`: `venue()` returns `attested`. The auction: `provenAuction` |

On https://lathra-stellar.vercel.app we are the operator. **That server has never run in a secure machine.** On December 25 Lathra ran in a real secure machine for 49 minutes: an auction, a game, private perps with encrypted accounts, and two handed-in apps, all paid out on testnet. That machine is deleted. Stellar checked Intel's proof of it: [its program allowed](https://stellar.expert/explorer/testnet/tx/abf89dd2c4594c10e520387f49b6f2774b0d95d0a6e1fd9290d7b47cb0266f94), [its key registered](https://stellar.expert/explorer/testnet/tx/a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21). Play with test money and an operator you trust.

## What the other players see

Only what the app's rules name for them, and the rules are short enough to read:

| App | During | At the end |
|---|---|---|
| [Sealed auction](../crates/sequencer/src/apps/auction.rs) | that a seat has sent something | who won and the price, which can be the reserve. With distinct qualifying bids, two bidders can identify the losing bid. With three, the lowest bidder can identify the other losing bid |
| [Open tender](OPEN-TENDER.md) | bidder, deposit and sealed bytes | every well-formed price after the round, then the winner and payment |
| [Sealed tender](../examples/tender) | that a seat has made its offer | who offered least, and how much. The other offers are never told |
| [Rock paper scissors](../crates/sequencer/src/apps/rps.rs) | that a seat has played | both hands |
| [Private perps](../crates/sequencer/src/apps/perps.rs) | the price and size of each match, without names, and who was liquidated | the payouts |

Of a sealed session tender we looked for the losing offers in everything an owner is told, in every answer of the server and in every byte of the round on Stellar, in each form a number can take: [the test](../packages/sdk/test/testnet/agents.testnet.test.ts). It does not look into the server's memory, where the operator could.

With two bidders the winner and the price tell a little more: if you lost with 7 and the price is 7, the price is yours.

**Somebody else's app** has an address like `hands@3f2a…`, and the part after the @ is the sha256 of its program. The address says which program it is, not whether it is a fair one: play it if you trust who gave you the address, or read the source and build it yourself, with the same paths and the same compiler as they did. The program can pass on what it reads only through what it tells the players, because it has no way to anything else ([how](ARCHITECTURE.md#an-app-is-three-functions)). A player who is in league with its author can be told everything.

The [limits](SDK.md#limits) that keep such an app inside its session are tested by us. Nobody outside has reviewed them yet.

**Which program really ran,** only a secure machine proves. The app's sha256 is in the hash that the opener puts on Stellar before anybody pays, and at the start of the log whose hash is signed at the end. In a secure machine only the measured program has the signing keys, and it runs exactly the file with that sha256.

## What stays public

What you send is hidden. The money around it is not.

- **On Stellar, for good:** which accounts were in a session, what each paid in, what each was paid, the hash of the log and, for perps, the oracle's price. In an auction the payouts are the winner and the price.
- **From the server, while it runs:** the session's public state: app, params, players, who has paid in. After the end also the signed result, with the hashes of the messages. A hash of a sealed message says nothing about what is in it.
- **When something is said.** Both ways everything is sealed inside TLS, in pieces of one size, so whoever ends the TLS line cannot read a bid but can count pieces. They see that somebody says something and when. Without a secure machine nothing proves that the key it is sealed to is the server's: somebody who runs the line in front of it could put in their own.

In private perps a careful reader can work out much of what a trader did from the payout and the prices, **after** the round is over. **In a round of two, the other side knows your trade as soon as it is filled:** whatever you bought is what the other sold. The curtain then only hides an order until it is matched. More traders in a round hide more: the contract allows up to six.

## Who is trusted for what

| Party | Trusted for | Not trusted for |
|---|---|---|
| Whoever runs a server without a secure machine | **Everything the app does:** keeping messages to itself, keeping to the rules, telling each player only what the rules name | Moving funds outside a session, inventing a price, choosing the luck |
| Intel (TDX hardware, QE, PCS) | The quote really comes from a TDX module running the measured image; the enclave's memory is confidential | Nothing else; the root CA is pinned in the contract |
| The measured image | Keeping to the published rules, keeping messages secret, using the latest oracle record, signing only true results | Moving funds outside a session: the contract only pays the session's own pot to the session's own traders |
| SessionHub admin | Adding measurements to the allowlist (after an off-chain TCB check), revoking enclaves | Moving funds, or changing the contract: it has no path to deposits and no function that replaces its code |
| Reflector (oracle) | The XLM/USD price it records every 5 minutes | Being quoted wrongly: the contract re-reads the feed and requires the exact signed price |
| drand League of Entropy | Producing rounds at the scheduled time (threshold BLS) | Choosing values: rounds are verified by pairing check, and committed before they exist |
| Lathra's VRF key ([VRF.md](VRF.md)) | Proving a draw at all, and soon | Choosing a number or knowing it early: half of it is drand's, from a round that is named only once the proof is on Stellar. The contract takes one proof for a draw |
| Whoever made the auction proof's key ([ZK.md](ZK.md#the-proofs-key)) | Having thrown away their secret number; one of them is enough | Reading a bid, or holding a stake back |
| Beacon relayer | Liveness only | Anything else: invalid rounds are rejected on chain |
| Players | Signing their own deposits and messages | Seeing what anybody else sends |

## What the contract enforces

- **On the attested contract only an attested machine can settle.** The settle signature must come from a key registered by `register_enclave`, which requires:
  - a quote that passes the on-chain DCAP checks;
  - a non-debug TD;
  - an allowlisted MRTD/RTMR measurement;
  - `report_data[0..32]` binding that exact ed25519 key **and** the ML-DSA-65 key registered with it.
- A registered key expires after 7 days and can be revoked by the admin.
- **The attested contract has no way in without a quote.**
  - The practice venue is a different contract, built from the same source with the `practice` feature. Its `register_practice_key` does not exist in the attested build, and the attested build's `register_enclave` does not exist in the practice one.
  - A practice key that signs a valid settlement for the attested hub is refused with `UnknownEnclave`. That is a test and a real failed transaction ([transactions](PROOF.md#what-the-contracts-refuse)).
  - The sequencer opens the practice venue only when it is built with the `practice` feature **and** started with `--unattested-dev`. The TDX image is built without the feature. Without the flag, it refuses to start sessions without a dstack quote, and it refuses the dstack simulator.
- **Session ids do not share a counter.** The contract rejects a duplicate id with `SessionExists`. An id is the first 8 bytes of `sha256("lathra/session-id/v3" ‖ creator ‖ salt)`, so the caller knows it before sending, and nobody else can claim it: the creator signs. Shared lists have a constant size, so sessions opened in the same ledger do not outgrow each other's resource limits. Four opens sent at the same moment all succeed on testnet.
- **Hybrid post-quantum signatures.** `settle` and `checkpoint` need an ed25519 signature **and** an ML-DSA-65 signature (FIPS 204, context `lathra/v2`) over the same digest, by the registered pair. No PQ signature: `PqSignatureMissing`. A PQ signature by another key, over another digest or with another context: the host's `ml_dsa_65_verify` fails the call. Tests cover each case.
- **Oracle-checked mark.** On a session with an oracle, the signed mark `{price, timestamp}` must equal the oracle's `price(asset, timestamp)` (`OraclePriceMismatch`). A session without an oracle must sign `0/0`.
- **Funds only go to depositors.** `settle` pays exactly the pot (stake × traders) to the session's traders, in amounts that were signed. It refuses payouts that are one stroop off (`BadPayouts`, [on testnet](PROOF.md#two-apps-on-the-engine-december-23-and-24)). `refund` returns each deposit to its own trader after the timeout, and anyone may call it.
- **Replay protection.** The settle and checkpoint digests include:
  - the network id;
  - the hub contract id;
  - the session id;
  - a strictly increasing nonce;
  - a deadline.

  A quote can register an enclave only once.
- **Randomness binding.** The settle digest includes the drand randomness of the session's round, and the contract checks that randomness against the beacon contract. The enclave cannot settle a market whose fills were ordered by some other randomness. The round must also be at least 2 rounds in the future when the session opens.

## What the contract does not check (and where it is checked instead)

- **TCB status and CRLs are not checked on chain.**
  - A quote from an unpatched platform passes the on-chain signature checks. Today's Intel collateral rates the dcap-qvl v4 sample **OutOfDate**, and the contract still accepts it.
  - Mitigation: the admin allowlists a measurement only after `lathra-verifier` reports the TCB status, the CRLs and the RTMR3 event-log replay.
  - This puts the admin in the trust base for *which* platforms count; it cannot withdraw funds directly, but an approved program can sign unfair payouts among players.
  - Moving TCB Info and the CRLs on chain is possible (they are P-256 signed too), but it was cut for transaction size and time.
- **An app's rules are not checked on chain,** except the auction's, by its proof. The contract trusts the attested image to keep to them. For an app that was handed in, the image signs its sha256 with the result ([what that proves](#what-the-other-players-see)). That trust is the point of attestation: the image is pinned by measurement, so changing the code changes the measurement.
- **Oracle recency is not enforced on chain.** The contract checks that the signed price is a real Reflector record at that timestamp, not that it is the newest one. The measured image always uses `lastprice`; a modified image would have a different measurement. A future version could require `timestamp ≥ ledger time − 2 × resolution`.
- **Attestation is not post-quantum.** TDX quotes are ECDSA P-256 under Intel's PKI. The hybrid signature protects settlement against a forger of ed25519; it does not protect registration against a forger of P-256.
- **One oracle.** Reflector is a single feed. A manipulated or stale Reflector price moves marks, funding and liquidations exactly as it would on any perps venue that uses it.

## Random numbers

To know a [Lathra VRF](VRF.md) number early or to steer it, somebody needs our key and most of drand's operators, or validators exploiting a [lagging ledger clock](VRF.md#what-it-does-not-do), including after a long gap. What stays:

- **We can refuse to prove, or be slow.** We don't know what the number would have been.
- **The node we send a proof to, and the validators, see it a moment early.** Delay can change the assigned round. Under normal timing it is still in the future.
- **Stellar's clock can lag.** drand's round is 10 to 12 seconds after the time of the ledger that takes our proof, and Stellar only asks that a ledger's time is later than the one before. A validator who leads three ledgers in a row, or one after a gap of about 12 seconds, can keep `prove` out until the clock is so far behind that the round it gets is public. Then they can choose whether this is the ledger; the bets are fixed by then. The longest gap in 3,000 ledgers each, on December 25: 6 seconds on mainnet, 5 on testnet. With real money the contract should be deployed with 10 rounds of lead, 28 to 30 seconds: much harder, not impossible.
- **If our server dies after `prove`**, anybody can send `finish` once drand publishes the round.
- **The key is in a file on the server**, in the program that also runs apps from outside. Those run in an interpreter with no way out of their session. Whoever got out all the same would have the key and the paying accounts' test XLM: they could prove as we do, and would know no number early.
- **A proof is in no answer and no log of the server.** It leaves it only inside `prove`.
- The contract has had no audit, and the server signs only for draws the contract already has.

## Encrypted accounts

In an encrypted round of private perps the server keeps each trader's position, cost and cash as ciphertexts and calculates on them. [What runs encrypted, what is opened, how long it takes](FHE.md).

- **The key is in the same program.** Whoever can read all of its memory can read the key. So it adds a second lock behind the secure machine, for memory dumps, logs and mistakes. Against us, on our public server, it protects nothing.
- **Orders are not encrypted this way.** They arrive sealed, are opened inside the server, and are matched there.
- **Closing a position by force opens every trader's position** inside the server, to find who takes it over.
- With encrypted accounts, a match is calculated only when there is something to do, and it takes longer the more orders are checked. Both players, and whoever carries the line, can therefore tell roughly how many orders were checked, but not whose they were or what they said.
- Stellar can't check the calculation.

## The auction's proof

[The auction's contract](ZK.md) pays only on a zero-knowledge proof that this winner and this price follow from the bids that were locked on Stellar. No signature of ours stands in for it.

- **It says nothing about who read the bids.** The server that makes the proof has all of them.
- **Whoever knows the bids can let the auction end in a refund,** by not proving. So can a bidder who never opens the lock. Every stake then goes back.
- **The proof's key was made once,** out of secret numbers that had to be thrown away. Whoever kept all of them could prove a wrong winner. The pot would still go to that auction's own players only. [How it was made](ZK.md#the-proofs-key).
- It is not post-quantum, and gives about 100 bits of security.

## The machine

- The ed25519, ML-DSA-65 and X25519 keys are generated in memory at boot; they are never written to disk or logs.
- **Your SDK pays only what was agreed.** A lying server can't raise the stake, swap the token, the players, the price feed or the drand number, or name another key: the SDK compares each with what you asked for and with the session on Stellar before it signs a deposit. A test plays that server ([`liar.testnet.test.ts`](../packages/sdk/test/testnet/liar.testnet.test.ts)).
- **What you send can't be used by somebody else.** A sealed message names its session and its sender, so it opens nowhere else. Sent a second time, by you or by anybody, it counts once.
- **Luck can't be chosen, but it can be ignored or known early.** The operator can't pick the secret or the drand number after the fact, and the SDK checks both. Whether the app kept to them the contract can't see: without a secure machine the operator could sign another winner. And whoever runs a server without a secure machine can work the luck out as soon as drand publishes its number, usually while messages still come in, and could tell a friend or refuse to sign a result they don't like. Then every stake comes back. An app where luck decides everything should run in a secure machine.
- **Another app's hash can't go on Stellar unnoticed.** For an app that was handed in, the SDK refuses to open or to pay when the hash on Stellar is not of the code this player was shown, and to pay out when the signed log is not. So two players can't be told of two different apps. What the server then runs it can't see. A server's own apps have a name there and no code: whoever runs a server without a secure machine could run something else under `rps`, as they could under any address.
- **The log.** It has the hash of each sealed message, in order, and goes on Stellar as one hash. Your SDK checks that yours are in it before it pays out.
- **Batch-ordering caveat of private perps:** a batch rations fills with the latest drand round published before it runs. An order sent in the last few seconds before a batch may arrive after that round is public, so its sender could compute its rank. The sequencer still cannot choose the round.
- WebSocket messages are authenticated by an ed25519 signature over `lathra-ws-auth:<session>:<nonce>:<key>`, made with the player's Stellar key. Raw signatures and SEP-53 signed messages are both accepted.
- What an app tells one player goes only to that player's own authenticated sockets.
- **Metadata.** The network sees when somebody sends something, and from which address.
- **A market order in private perps has no price limit.** It fills against whatever is in the book. In a two-person round the other side can ask far above the oracle price, and at 10x that fill alone can liquidate you. Use a limit order to cap the price. The house bot quotes around the oracle price.
- **A few bytes of a quote are not signed.** The length field of the signature block, the newline after the last certificate and the zero padding after it can change without changing the result.
- **Known gap (an address of its own):** Phala gives the machine a public address, and our gate with its limits can't stand in front of that. A stranger can fill the machine with sessions (it takes 2,000 at a time), and new players then use the public server. A stranger can also hand it so many apps that it forgets the others; our server hands those over again when somebody opens them. No stake is in danger.
- **Known gap (liveness):** a restart loses unfinished sessions. For auctions, rock paper scissors and our sealed tender, the practice server keeps public settlement arguments on disk and retries after a restart. If no result was saved or nobody submits it in time, anyone can request a refund after timeout.
- **Known gap (selective abort):** the enclave image is honest by assumption. A dishonest operator cannot change the image without changing the measurement, but it *can* stop the VM. That forces a refund, not a theft.

## The line to a secure machine

Between your browser and the machine stand Phala's gateway and our own gate, and both can read what TLS protects. So your program and the server seal everything on the line once more, both ways, to keys that only the two have. Your signature covers your key. At a secure machine Intel's quote covers the other one, so nobody in between can put in their own.

**What passes there has one size,** at every server. Everything travels in pieces of 4,096 bytes, 8,224 characters once sealed:

| | Pieces |
|---|---|
| What you send | 1. A message over 1,792 bytes takes 2 or 3; none of our apps needs that |
| What the app answers you | always 1. An answer of more than 4,000 bytes is not sent |
| What everybody may see: the session's state, a match | as many as it takes |

What it still tells: who is there, when somebody speaks, and how often. An app that answers one move with two messages and another with one tells that difference.

**How your browser knows the machine.** It asks Stellar and the machine, every time and not us: the quote is the one Stellar checked, its keys are the ones in use, debug mode is off, the program is on the contract's list, the key was not revoked and is good for another hour. Only then the page says "Attested". What only the admin checked before that, with `lathra-verifier`: Intel's list of patched machines, and the event log.

## Reporting

This is a hackathon entry on testnet. Please report issues to the repository owner.
