# A raffle

Everybody pays the same for a ticket. When sales are over, [Lathra VRF](../../contracts/vrf) picks one ticket, and its owner gets the pot.
Nobody runs it: there is no admin, no fee, and anybody may send every call but `buy`, which the buyer signs.

It is on testnet, for test XLM, at [`CDFWG73G…B4FHPZA`](https://stellar.expert/explorer/testnet/contract/CDFWG73G4REKGQL52OCFVUPEBPRE2I6MFKG2G4SWQVKM55XPVB4FHPZA). Its first round, on December 25: five wallets bought ten tickets,
[sales closed and the draw was fixed](https://stellar.expert/explorer/testnet/tx/4a8c8d41f4c2dea0ee0c11e60e1656f016c4879b1ad8cce7e7211eaae38a7e7d), [our proof](https://stellar.expert/explorer/testnet/tx/28d206b68f4721c6fec94ad70b43060cd8faf8b4eaeb0afb8cc4f8a77bb93e41) and [drand's signature](https://stellar.expert/explorer/testnet/tx/da29fa2210141cda7af6ee4b79ee7998aeea1b7462d26f2e0258358d47749cb5) made the number, and
[50 XLM went to the owner of ticket 5](https://stellar.expert/explorer/testnet/tx/73600d36e64cdb386cc52750da86b0b203e401e1e044d8868fab57fc576afba0), 31.5 seconds after the draw.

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

Tried on testnet on December 25: three wallets simulated `buy` before any of them sent it, and all three got a ticket, each another one, in the same
ledger ([1](https://stellar.expert/explorer/testnet/tx/effacc4d2b65af0c384335afe15100bf07e4991c488fc7ccec0f9387ab4495f4),
[2](https://stellar.expert/explorer/testnet/tx/a490faac113b155adcaf49130ff53e0b63c3721fc9949927fda9523959034f43),
[3](https://stellar.expert/explorer/testnet/tx/4966f1d4e8c99ed0756b71c10b9ac2cbf1081893eec785c0a8918846b6f0ad53)). The same with a list that grows: one got a
ticket, and [two failed](https://stellar.expert/explorer/testnet/tx/0c896adcf5abeccdc9923a5f96f62a0015724c4257137f53392f8dde4897280c), 896 bytes to write where 852 were allowed.
Then 20 wallets bought 200 tickets of two raffles, up to 20 in one ledger, and none failed.

The price of that is paid by whoever opens the raffle: `open` writes the whole list, and its rent until five days after the end.

## What it costs

In XLM, measured on testnet on December 25, with 100 tickets:

| Call | Cost |
| --- | --- |
| `open`, for a sale of 1, 7 or 30 days | 0.048, 0.088 or 0.24 |
| `buy` | 0.0012 |
| `draw` | 0.015, and the server pays 0.009 for the number |
| [`pay`](https://stellar.expert/explorer/testnet/tx/3d09f33a82a9492fca8006e6601f54689cb1989ea7ec8258d89fcde5985360f0) | 0.0009 |
| [`refund`](https://stellar.expert/explorer/testnet/tx/108d3b4bb282c85036699075991df03a8feb3935a165d6b1170de215a8659bd4), each ticket | 0.0012 |

With 10 tickets, `open` for a day costs 0.009. The very first ticket of a new contract costs 0.011, because its balance is a new entry. The contract's
own code needs rent, too: the first `open` that reaches further than what is paid adds up to 3.3 XLM for 30 days. All of this moves with the network's prices.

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

The program on testnet is CI's build on Linux, sha256 `d7c87ca1…`; CI builds it again and compares. A Mac may order its functions differently.

No audit has looked at this contract. Use test money.
