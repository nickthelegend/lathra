# An auction that pays only on a proof

The highest eligible bid wins. The winner pays the higher of the reserve and the second bid, or the reserve if nobody else bids. How can the public check this without seeing the bid list?

**The contract does.** It holds the stakes, and it pays only when a zero-knowledge proof shows that this winner and this price follow from the locked bids. Nobody's signature stands in for it, ours included. The proof tells nothing else about the bids.

## Step by step

1. **Each bidder locks a bid.** The SDK puts a commitment on Stellar together with the stake: `Poseidon("lathra/bid/v1", session, seat, bid, blinding)`. It says nothing about the bid, and it can't be changed.
2. **When every lock is there,** and not before, the SDK sends the server the bid itself, sealed.
3. **The server makes a proof** that it knows the bid behind every lock and that the rules lead from these bids to this winner and this price. In our tests that takes less than a second.
4. **[The contract](../contracts/proven-auction/src/lib.rs) checks it** with Stellar's own BN254 functions, takes the locks, the stake and the reserve from its own storage, works out the payouts itself, and pays everybody in one transaction.

For one set of bids there is exactly one winner and one price, so any other pair has no proof. On a tie the lowest seat wins. The [circuit](../circuits/auction.circom) defines the rules, and [the SDK page](SDK.md#auction) shows how to use them.

**Try to cheat it.** Anybody can ask the contract about any end, without a transaction:

```ts
const auction = await ProvenAuction.connect(TESTNET);
await auction.check(s.number, { winner: 1, price: toStroops("7"), proof });    // throws ProofRefused for any other winner or price
```

## What it does not do

- **It covers the auction only.** SessionHub apps rely on the server for the result. The [open tender](OPEN-TENDER.md) checks public openings separately.
- **Who makes the proof reads the bids.** That is our server. Only a secure machine hides them from who runs it.
- **It can't make anybody prove anything.** The server can refuse, and a bidder who never comes back to open the lock stops the auction. Then every stake goes back, and anybody can send that.
- **The winner and the price are public,** and the price can reveal a bid. With two bidders that tells a little more: if you lost with 7 and the price is 7, the price is yours.
- **It is not post-quantum,** and BN254 gives about 100 bits of security, less than Stellar's signatures.
- **It can't make a token behave.** An issuer who may claw a token back can take it from this contract, too. Ordinary Stellar assets don't do that.

## The proof's key

A Groth16 proof (256 bytes, 11 public numbers, 3,475 constraints) needs a key that is made once, out of secret numbers that have to be thrown away. Whoever kept all of them could prove a wrong winner. With several people in the making, one honest one is enough.

**We made this key ourselves, on December 26. Nobody from outside took part.** We say that we kept none of its secret numbers, and nobody can check that: on this step you trust us. Its last step is the number of [drand's round 35168212](https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/35168212). Anybody can check that step, but it doesn't replace the trust in the one before it. Each step's hash is in [`key.json`](../crates/auction-proof/key/key.json).

The key can't be exchanged in a contract that is live: it is part of its code, and the contract has no admin and no function that replaces it.

## Others

[tenderbox](https://github.com/TheBenMeadows/tenderbox) hides bids on Stellar with no operator at all: each bidder comes back and opens the bid. There is less to trust, and in the end every bid is public. Here the SDK must stay online or reconnect to open the commitment to the server. The server reads every bid.

circom and snarkjs, with which the rules were compiled and the key was made, are used as tools and are not part of what runs.
