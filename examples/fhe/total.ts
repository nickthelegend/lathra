// Salary and bonus go in encrypted, a server adds them without opening either, and only you can open the total.
import { Fhe } from "@lathra/sdk/fhe";
import { Keypair } from "@stellar/stellar-sdk";

const wallet = Keypair.random(); // it only signs: no account, no money
const me = { address: wallet.publicKey(), sign: (text: string) => Buffer.from(wallet.sign(Buffer.from(text))).toString("hex") };
const fhe = await Fhe.connect(me, { onStep: ({ at, ...step }) => console.log(" ", JSON.stringify(step).slice(0, 150)) });

const salary = await fhe.encrypt(4200);
const bonus = await fhe.encrypt(900);
const total = await fhe.add(salary, bonus);
console.log("Total:", await fhe.decrypt(total));

const enough = await fhe.gt(total, 5000);
console.log("More than 5000:", await fhe.decrypt(enough));
