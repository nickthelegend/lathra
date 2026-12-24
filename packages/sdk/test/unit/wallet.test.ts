/**
 * Every way a wallet answers `signMessage`: @stellar/freighter-api 6.0.2 (`{ signedMessage: Buffer | string | null, signerAddress, error }`),
 * @creit.tech/stellar-wallets-kit 2.8.0 (`{ signedMessage: string, signerAddress? }`, and it throws `{ code, message }`), and a bare signature.
 * That Freighter's published types fit `Wallet` is checked by the page's typecheck (apps/web/src/lib/lathra.ts).
 */
import { Keypair, hash } from "@stellar/stellar-sdk";
import { Buffer } from "node:buffer";
import { expect, it } from "vitest";
import { Lathra, PUBLIC_SERVER, TESTNET, practiceNet, type Wallet } from "../../src/index.js";

const kp = Keypair.random(), address = kp.publicKey();
const sig = Buffer.from(kp.sign(hash(Buffer.from("Stellar Signed Message:\nhello"))));
const signs = (answer: unknown) => {
  const wallet: Wallet = { address, signTransaction: async () => ({ signedTxXdr: "" }), signMessage: async () => (answer instanceof Error ? Promise.reject({ ...answer, message: answer.message }) : (answer as string)) };
  const l = Object.assign(Object.create(Lathra.prototype) as Lathra, { wallet, address, net: practiceNet(TESTNET), server: PUBLIC_SERVER });
  return l.sign("hello");
};

it.each<[string, unknown]>([
  ["hex", sig.toString("hex")],
  ["base64", sig.toString("base64")],
  ["bytes", new Uint8Array(sig)],
  ["Freighter 5 and later", { signedMessage: sig.toString("base64"), signerAddress: address }],
  ["Freighter 4", { signedMessage: sig, signerAddress: address }],
  ["Freighter 4, as it comes through a window message", { signedMessage: JSON.parse(JSON.stringify(sig)), signerAddress: address }],
  ["Wallets Kit", { signedMessage: sig.toString("base64") }],
])("takes a signature as %s", async (_, answer) => expect(await signs(answer)).toBe(sig.toString("hex")));

it.each<[string, unknown, string]>([
  ["Freighter's no", { signedMessage: null, signerAddress: "", error: { code: -4, message: "The user rejected this request." } }, "The user rejected this request."],
  ["the kit's no", Object.assign(new Error("Not supported."), { code: -3 }), "Not supported."],
  ["another account's signature", { signedMessage: sig, signerAddress: Keypair.random().publicKey() }, "the wallet signed as G"],
  ["something else", { signedMessage: "aGVsbG8=" }, "not a signature"],
])("says why with %s", async (_, answer, why) => {
  await expect(signs(answer)).rejects.toMatchObject({ code: "WalletRefused", message: expect.stringContaining(why) });
});
