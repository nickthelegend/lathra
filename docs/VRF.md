# Random numbers

A contract can't roll dice: everything it can see, everybody can see before. Lathra VRF gives it a number with a proof that Stellar checks.
On testnet, at [`CBV7DHOW…4ID66ZZ`](https://stellar.expert/explorer/testnet/contract/CBV7DHOWDO4HT3JQXYZKRNPCESYMV3CDZAHZTXS76TQNKQGTF4ID66ZZ).
The contract is [230 lines of code](../contracts/vrf/src/lib.rs), without its comments. It has no admin, holds no money, and nobody can replace its code or its key.
No audit has looked at it.

A Mac builds this source into the program that is live, sha256 `c4305bab…`, while Linux puts four small helper functions in another order and gets
`8a079840…`, for the very same source: [this CI job](https://github.com/nickthelegend/lathra/actions/runs/51759929461/job/160012620083) builds it on a Mac and compares.

**We can't hide a number we don't like. We don't know it either.** Our proof is on Stellar before the number exists, and from then on
anybody can finish it. To know a number early or to steer it, somebody needs our key and most of drand's operators, or Stellar validators who hold
the ledger's clock back several ledgers in a row.

## From a page

```ts
import { connect } from "@lathra/sdk";

const lathra = await connect(wallet);
const { number, id, txs } = await lathra.random({ min: 1, max: 100 });
```

It takes about half a minute ([measured](#what-it-costs)). The SDK checks both signatures and the hash on your computer before you get the
number; it does not take the server's word. `checkRandom(id)` does that again, from anywhere, without a server or a wallet. [The rest of the SDK](SDK.md#random-numbers).

## From a contract

```rust
#[contractclient(name = "VrfClient")]
pub trait Vrf {
    fn draw(env: Env, caller: Address, seed: BytesN<32>) -> BytesN<32>;
    fn number(env: Env, id: BytesN<32>, min: u64, max: u64) -> u64;
}

// when nobody can bet any more
let id = vrf.draw(&env.current_contract_address(), &seed);
// in a later transaction
let n = vrf.number(&id, &1, &100);
```

Then somebody asks the server for it: `POST /vrf/<id>`, or `lathra.random({ min, max, id })`. [`examples/raffle`](../examples/raffle) is a whole
contract that does this, with tickets, a pot, and a way back for everybody when no number comes.

Three rules for your contract:

1. **Nothing may change after `draw`.** Close the bets first, in an earlier call or in the same one.
2. **Take the seed from your own state**, one for each bet: the raffle's id, the number of the round. Whoever could name another seed could
   try again until they like the number.
3. **Give the money back if no number comes, but not while one can be known.** After `prove` it takes seconds until somebody knows it. A refund
   that opens then is a second try for the losers. `round_at(id)` tells whether a draw is proved, and when its number can be known.

## How it works

Three transactions:

| | Who sends it | What it does |
|---|---|---|
| `draw(caller, seed)` | your contract or your account | Fixes the id: a hash of the network, this contract, the caller and the seed. One number for each |
| `prove(id, proof)` | Lathra's server | The proof is the signature of the VRF's key over the id. The contract checks it, and only now names a drand round, 4 ahead |
| `finish(id, signature)` | anybody; the server does it | drand's signature of that round, checked by [the beacon contract](../contracts/beacon). Stores the value |

`value = sha256("lathra/vrf/value/v1" ‖ id ‖ sha256(proof) ‖ drand's number)`

Both signatures are BLS on BLS12-381. For one key and one message there is exactly one such signature, so neither side has anything to choose.
That alone would make our half a VRF. But we would know the result before anybody else, and could keep back what we don't like. So the second half
comes from [drand](https://drand.love), whose signature nobody has until its round is due, 10 to 12 seconds after our proof is on Stellar.

- **We don't know the number when we prove**, because the round is still to come. So there is nothing to like or dislike.
- **When we know it, we can't stop it.** Everybody learns it in the same moment, and anybody can send `finish`. If our server dies in between,
  the SDK sends it from your account.
- **drand's operators don't know our half** until it is on Stellar, and by then their round is named.

`number(id, min, max)` is all 256 bits modulo the size of the range. No number is likelier than another by more than 2⁻¹⁹².

## What it does not do

- **We can refuse, or be slow.** Then no number comes. We would do that without knowing what it would have been. Your contract needs a way back
  for that ([the raffle's](../examples/raffle): an hour).
- **The proof is seen a moment before it lands**, by the Stellar node we send it to and by the validators. They could hold it back, and with
  that choose a later drand round, but not a number: that round is still to come, too.
- **Stellar's clock can lag.** The round is 10 to 12 seconds after the time a ledger gives itself, and Stellar only asks that this time is later than
  the ledger's before. So a validator who leads three ledgers in a row, or one after a gap of about 12 seconds, can keep our `prove` out, let the
  clock fall behind by adding one second each time, and then take it in for a round that is public already. They can't write a number, but they can
  choose whether this is the ledger. The bets are fixed by then. In 3,000 ledgers each, on December 25, the longest gap was 6 seconds on mainnet and
  5 on testnet. **With real money, deploy the contract with 10 rounds of lead (28 to 30 seconds) in place of 4.** That makes it much harder, not impossible.
- **A new seed is a new number.** The contract can't know which seeds are the same bet. Yours has to.
- **drand is trusted for its schedule**, and for a majority of its operators not working together against you. If drand stops, draws wait.
- **The key can't be exchanged.** If we lose it, this contract gives no more numbers, and there has to be a new one. If somebody steals it, they
  can prove as we do. They still don't know a number early.
- **A number is public.** For a secret one, take [a session](SDK.md).

## What it costs

Measured on testnet on December 25. A draw costs its sender 0.014 XLM. The server pays 0.006 XLM for `prove` and 0.003 XLM for `finish`, and
nobody pays us. Rent for the contract's code comes on top, 3.4 XLM for 30 days: `prove` pays a day of it whenever less than 29 are left. All
of this goes up and down with the network's prices.

From the call to the checked number, measured the same day with the server on a laptop: 28.0 to 29.3 seconds for one at a time (three draws),
32.5 to 33.1 seconds when three start in the same moment (six draws). drand publishes the round after 19 to 25 of them.

## Others

Three projects brought verifiable numbers to Stellar before this one. As we read them on December 25:

| | Lathra VRF | [Stellar VRF](https://github.com/NibrasD/Stellar-VRF) (NibrasD) | [NebulaVRF](https://github.com/NebulaVRF/vrf-contract) | [Drand-Relay](https://github.com/kaankacar/Drand-Relay) |
|---|---|---|---|---|
| Where | testnet | **mainnet**, since December 6 | testnet | testnet until October; you run your own |
| The number comes from | our key and drand | their key and drand | the BLS key of whoever asks, commit and reveal | drand alone |
| Knows it before everybody else | nobody, unless [Stellar's clock lags](#what-it-does-not-do) | the operator, seconds before publishing | whoever asks | nobody |
| Can keep back a number they know | nobody, after `prove` | the operator; the fee then goes back | whoever asks, by not revealing | nobody |
| Costs | the network's fees | 0.3 XLM and the network's fees | the network's fees | the network's fees |
| Calls your contract back | no, your contract asks | yes | no | no |
| Transactions for a number | 3 | 2, or 3 with a callback | 2 | none of your own, once the round is there |

Stellar VRF is on mainnet since December 6, ours is on testnet only: take theirs if you need numbers on mainnet today. It uses the same two sources in
another order. There the round is fixed with the request, and the proof comes after it, which saves a transaction. Ours puts the proof first, so
that whoever proves can't know what they prove.
[solaawojobi00-bit/stellar-vrf-service](https://github.com/solaawojobi00-bit/stellar-vrf-service) is a service with its own key and without drand.

## Run it yourself

The server is part of `crates/sequencer`. It needs a contract of its own, because a contract takes the proofs of one key only:

```sh
pnpm exec tsx scripts/vrf-key.ts ~/vrf.key                 # makes the key, prints its public half
LATHRA_VRF_KEY_FILE=~/vrf.key scripts/deploy-testnet.sh vrf
pnpm exec tsx scripts/vrf-payers.ts ~/vrf-payers.txt       # accounts that pay prove and finish
```

Then start the server with `LATHRA_VRF_KEY_FILE`, `LATHRA_VRF_PAYER_FILE` and `LATHRA_VRF`, the contract's address. Without them `pnpm start` asks
our public server for the proofs, and the server alone answers "Setup required" to whoever asks for a number.
