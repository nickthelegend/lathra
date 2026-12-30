// The landing renders this source. The other trader joins s.id in their own client.
import { connect, type PerpOrder, type Wallet } from "@lathra/sdk";
declare const wallet: Wallet;

const lathra = await connect(wallet);
const s = await lathra.open("perps", {
  players: [lathra.address, "free"],
  stake: 100, token: "USDC",
});
s.on("message", console.log);
await s.deposit();
const order: PerpOrder = {
  side: "long", size: 500,
  kind: "market", leverage: 5,
};
await s.send({ order });
const { payouts } = await s.settle();
