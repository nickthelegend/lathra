/** What is and isn't private, as an agent has to pass it on. docs/SECURITY.md has the reasons. */
export const PRIVATE = {
  open_tender: "Assuming drand keeps its threshold, nobody can read a sealed bid before the round. After it everybody can, including losing prices. Your agent and this local program see your input. Lathra’s server receives nothing.",
  hidden: [
    "In server-based sealed rounds, from the other seats, from Stellar and from everybody else: your bid or offer, before and after the end. It leaves this computer sealed.",
    "An auction tells the price, which is the second highest bid, and doesn't say whose. With two bidders it is the loser's, and with three the lowest bidder can work it out. A server-based tender tells the lowest offer and its seat. The other amounts are never told.",
  ],
  not_hidden: [
    "In server-based rounds, from whoever runs the server, when it isn't attested: they could read the amounts. Lathra's public server isn't.",
    "Who takes part, which stake each seat puts in, when, the item or job, and the payouts: all of that is public on Stellar.",
    "Random numbers are public. They are fair, not secret.",
  ],
  checked_by_stellar: [
    "In an open tender Stellar checks the round, each opening and the lowest eligible price.",
    "A random number: the contract checks the server's proof and the signature of drand's round, which was fixed before that round existed.",
    "An auction's end: the contract pays only by a zero-knowledge proof of the winner and the price.",
  ],
  not_checked_by_stellar: ["Who was lowest in a server-based tender: that is the server's signature, and nothing proves it."],
  wallet: "This program made a wallet for itself, on Stellar's testnet, when it started. It is in memory only, gone when the program ends, and holds test money. There is no way to give it a key, so never offer it one.",
} as const;
