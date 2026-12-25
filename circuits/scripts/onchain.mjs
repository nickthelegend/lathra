/** Asks a contract on Stellar for its verifying key, with nothing but a request to an RPC: `key()` takes no arguments, so the transaction is short. */
const RPC = "https://soroban-testnet.stellar.org";
const READER = "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS"; // an account that exists; a simulation signs nothing

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** The 32 bytes in a G... or C... address. */
function plain(address) {
  let bits = 0n;
  for (const c of address) bits = (bits << 5n) | BigInt(ABC.indexOf(c));
  return Buffer.from(bits.toString(16).padStart(70, "0"), "hex").subarray(1, 33);
}
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

export async function contractKey(contract, rpc = RPC) {
  const none = u32(0);
  const tx = Buffer.concat([
    u32(2), // a transaction of today's kind
    none, plain(READER), u32(100), Buffer.alloc(8), none, none, // from, fee, number, no limits, no memo
    u32(1), none, u32(24), none, // one step: call
    u32(1), plain(contract), u32(3), Buffer.from("key\0"), none, none, // this contract's `key`, no arguments, no signatures inside
    none, none,
  ]).toString("base64");
  const res = await fetch(rpc, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: { transaction: tx } }),
  });
  const { result, error } = await res.json();
  const xdr = result?.results?.[0]?.xdr;
  if (!xdr) throw new Error(`${contract} does not say its key: ${(error?.message ?? result?.error ?? `HTTP ${res.status}`).split("\n")[0]}`);
  const value = Buffer.from(xdr, "base64");
  if (value.readUInt32BE(0) !== 13) throw new Error(`${contract} answers something that is no key`);
  return value.subarray(8, 8 + value.readUInt32BE(4));
}
