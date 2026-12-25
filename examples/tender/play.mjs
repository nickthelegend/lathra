// node play.mjs tender@…: a hotel gives a job, three painters ask a price. Four throwaway wallets on testnet, 20 test XLM each.
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const app = process.argv[2];
const people = await Promise.all(["hotel", "Ann", "Bob", "Cid"].map(async (name) => ({ name, lathra: await connect(Keypair.random()) })));
const [hotel, ...painters] = people;

hotel.s = await hotel.lathra.open(app, { players: [hotel.lathra.address, "free", "free", "free"], stake: 20, params: { job: "Paint the hall" } });
for (const p of painters) p.s = await p.lathra.open(hotel.s.id); // on a page: the id in a link
if (painters.some((p) => p.s.state.app !== app)) throw new Error("this is another app");
hotel.s.on("message", (m) => console.log("The hotel is told", m));

await Promise.all(people.map((p) => p.s.deposit()));
await Promise.all(["7", "4.5", "6.2"].map((price, i) => painters[i].s.send({ price })));

const [end] = await Promise.all(people.map((p) => p.s.settle()));
people.forEach((p, seat) => console.log(p.name.padEnd(6), "gets", end.payouts[seat], "XLM"));
console.log(`Paid: https://stellar.expert/explorer/testnet/tx/${end.txHash}`);
process.exit();
