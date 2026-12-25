# A raffle

Everybody pays the same for a ticket. When sales are over, [Lathra VRF](../../contracts/vrf) picks one ticket, and its owner gets the pot.
Nobody runs it: there is no admin, no fee, and anybody may send every call but `buy`, which the buyer signs.

```rust
let draw = vrf.draw(&env.current_contract_address(), &id);   // sales are over, the bets are fixed
// about half a minute later, once Lathra's server and drand have signed
let ticket = vrf.number(&draw, &0, &(raffle.tickets as u64 - 1));
```

The seed is the raffle's own id, so a raffle has one draw and nobody can ask again for a better one.

How it can end:

| what happens | who gets the money |
| --- | --- |
| the number comes | the winner gets the pot (`pay`) |
| no proof within an hour after sales closed | from then on anybody can have any ticket paid back to its owner (`refund`). If the proof comes late, but before the first refund, it counts, and the winner gets the pot |
| a proof, and nobody was paid within a day after its drand round: no `finish`, or the winner can't receive | every ticket can be paid back |
| nobody bought | there is nothing to pay |

From the proof on, the number can be known a few seconds later. So a refund is closed for a day then: a loser must not be able to call the
raffle off. The first refund ends the raffle for good, and no number can pay a winner after it. A refund is paid ticket by ticket, so one
owner who can't receive holds up nobody else.

## Many buyers at the same moment

Up to 100 tickets per raffle in this example. Their owners are one entry on Stellar that is as long on the first day as when all are sold: a
ticket nobody has bought yet has a placeholder for a name. That is on purpose. Before a transaction is sent, its simulation fixes which entries
it touches and how many bytes it may write. With an entry for each ticket, two people who buy in the same ledger would both name the next
one, and the second would fail. With a list that grows, the second would write a few bytes more than it may, and fail too. Here both get a ticket.

The price of that is paid by whoever opens the raffle: `open` writes the whole list and its rent until five days after the end. What `open`,
`buy`, `refund` and `pay` cost with 100 tickets gets measured on testnet and written here.

## What to know before you use it

- **Whoever deploys it picks the VRF and the token.** `vrf_and_token()` shows both: look there before you buy.
- **Whoever opens an id first sets its terms**: the price, how many tickets there are, and when sales end. `raffle(id)` shows them.
- **Lathra's server can refuse a proof or be slow.** It doesn't know what the number would have been.
- **A winner who isn't paid within a day can lose the win.** Then the first refund ends the raffle. Anybody can send `pay`.
- **The token is a plain Stellar asset.** One that charges for a transfer or calls back does not fit these rules. The issuer of an asset can
  freeze the contract's balance or take it back, and all raffles of this contract share one balance. XLM has no issuer.
- **An owner without a trustline** for the token is paid once they have added one. For a winner, that has to be within the day.
- **An owner who has merged their account:** with XLM, a payment of at least two base reserves (1 XLM) brings the account back, and a smaller one fails.
- **Entries that nobody touches for long are archived**, five days or more after the end. They are not lost: whoever uses them next pays to bring them back.

The rules are in [`src/lib.rs`](src/lib.rs), the tests of every ending in [`src/test.rs`](src/test.rs). They run the real VRF and beacon
contracts with a real drand round:

```sh
cargo test --release
node mutants.mjs       # breaks one rule at a time: each time a test has to turn red
```

No audit has looked at this contract. Use test money.
