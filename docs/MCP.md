# Lathra for AI agents

A server for the Model Context Protocol, so that an agent can use Lathra's privacy on Stellar. It opens, joins and settles sealed auctions and
tenders, and draws random numbers that it can prove, all on testnet.

## Set it up

You need Node 22 and pnpm 10. No key, no account.

```sh
git clone https://github.com/nickthelegend/lathra && cd lathra && pnpm install
claude mcp add lathra -- node "$PWD/scripts/run.mjs" mcp
```

That was Claude Code. Any other client takes the same command:

```json
{ "mcpServers": { "lathra": { "command": "node", "args": ["/path/to/lathra/scripts/run.mjs", "mcp"] } } }
```

It talks to Lathra's public server; `LATHRA_SERVER` names another one, such as your own from `pnpm start`.

Then ask: *"Bid 7.5 in a sealed auction and tell me who could read my bid"*, or *"Roll dice with Lathra and check the number"*.

## The tools

| Tool | What it does |
|---|---|
| `open_sealed_round` | an auction to sell something, or a tender to give a job. The other seats stay free for whoever has the id, or test wallets take them |
| `place_sealed_bid` | a bid or an offer: in somebody's round by its id, or in a practice round |
| `sealed_round` | how it stands, and at the end the winner and the price |
| `settle_sealed_round` | pays it out |
| `open_tender` | lock a budget for a [quicknet tender](OPEN-TENDER.md), specifying the job, budget and deposit in test XLM |
| `read_tender` | read the job hash, deposit, deadlines, prices and payment status |
| `seal_bid` | give the id, price and exact deposit. This program encrypts locally |
| `open_bids` | after drand publishes, submit openings before the ten-minute window closes |
| `settle_tender` | after close, pay the winner or refund everyone |
| `what_is_private` | what is hidden and from whom, and whether the server is attested right now |
| `random_number` | a number from `min` to `max`, with an id. The contract checks its proof |
| `check_random_number` | anybody's number by its id, from Stellar and drand alone. Our server isn't asked |

Quicknet tenders bypass the session server. Your agent and local tool see your input. Everybody can decrypt after the round. Run `open_bids` before close, resuming if your client times out. Keep the tool process alive while it submits transactions.

A server-based round takes one to two minutes. A tool answers within about a minute; if there is more to come, the answer says which tool to call next.

## Its wallet

It makes one for itself at every start, in memory, with test money from Stellar's friendbot. It takes no key of yours, and there is no way to give
it one. When it ends, its wallet is gone, so nothing in it should matter to you. In a tender with test wallets it plays those too, and says so.

## What it can't hide

The other seats and Stellar never see a bid. Whoever runs the server could: the public one isn't attested. In a tender it also decides who was
lowest, and only signs that; in an auction the contract wants a zero-knowledge proof. [SECURITY.md](SECURITY.md) has the rest.

What another player wrote about a round reaches your agent as one line of at most 80 characters, marked as theirs. It is still a stranger's text.
