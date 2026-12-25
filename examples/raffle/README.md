# A raffle

Everybody pays the same for a ticket. When sales are over, [Lathra VRF](../../contracts/vrf) picks one ticket, and its owner gets the pot.
Nobody runs it: there is no admin, no fee, and anybody may send every call but `buy`, which the buyer signs.

```rust
let draw = vrf.draw(&env.current_contract_address(), &id);   // sales are over, the bets are fixed
// some 25 seconds later, once Lathra's server and drand have signed
let ticket = vrf.number(&draw, &0, &(raffle.tickets - 1));
```

The seed is the raffle's own id, so a raffle has one draw and nobody can ask again for a better one.

How it can end:

| what happens | who gets the money |
| --- | --- |
| the number comes | the winner gets the pot (`pay`) |
| no proof within an hour after sales closed | everybody gets their ticket back (`refund`) |
| a proof, and nobody was paid within a day after its drand round: no `finish`, or the winner can't receive | everybody gets their ticket back |
| nobody bought | there is nothing to pay |

From the proof on, the number can be known a few seconds later. So a refund is closed for a day then: a loser must not be able to call the
raffle off. The first refund ends the raffle for good, and no number can pay a winner after it. A refund is paid ticket by ticket, so one
owner who can't receive holds up nobody else.

The rules are in [`src/lib.rs`](src/lib.rs), the tests of every ending in [`src/test.rs`](src/test.rs). They run the real VRF and beacon
contracts with a real drand round:

```sh
cargo test --release
```

Take a token that is a plain Stellar asset, like XLM. One that charges for a transfer or calls back does not fit these rules.
No audit has looked at this contract. Use test money.
