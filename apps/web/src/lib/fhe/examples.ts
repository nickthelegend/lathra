/** The five examples of /fhe. Each is whole: it runs as it stands. */
export interface Example { id: string; name: string; code: string }
const start = "// get the engine's public key\nconst fhe = await Fhe.connect(me);\n\n// encrypt in this browser\n";

export const EXAMPLES: Example[] = [
  { id: "round-trip", name: "Encrypt and decrypt", code: `${start}const secret = await fhe.encrypt(4200);

// sign, and read the answer
console.log(await fhe.decrypt(secret));
` },
  { id: "add", name: "Add", code: `${start}const salary = await fhe.encrypt(4200);
const bonus = await fhe.encrypt(900);

// add them, still encrypted
const total = await fhe.add(salary, bonus);

// sign, and read the answer
console.log(await fhe.decrypt(total));
` },
  { id: "compare", name: "Compare", code: `${start}const first = await fhe.encrypt(1250000);
const second = await fhe.encrypt(900000);

// is the first fortune larger?
const larger = await fhe.gt(first, second);

// only yes or no is opened
const yes = await fhe.decrypt(larger);
console.log(yes ? "yes" : "no");
` },
  { id: "average", name: "Average", code: `${start}const anna = await fhe.encrypt(3900);
const ben = await fhe.encrypt(5200);
const cleo = await fhe.encrypt(4400);

// add them, still encrypted
const two = await fhe.add(anna, ben);
const all = await fhe.add(two, cleo);

// only the sum is opened
console.log(await fhe.decrypt(all) / 3);
` },
  { id: "afford", name: "Can I afford it?", code: `${start}const balance = await fhe.encrypt(5000);
const price = await fhe.encrypt(1450);

// three of them, and 600 must be left
const cost = await fhe.mul(price, 3);
const left = await fhe.sub(balance, cost);
const enough = await fhe.ge(left, 600);

// only yes or no is opened
const yes = await fhe.decrypt(enough);
console.log(yes ? "yes" : "no");
` },
];
