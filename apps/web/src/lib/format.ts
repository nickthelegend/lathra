export const short = (s: string, a = 6, b = 4) => (s.length <= a + b + 1 ? s : `${s.slice(0, a)}…${s.slice(-b)}`);

/** stroops (7 decimals) to XLM text */
export function xlm(stroops: bigint | string | number): string {
  const v = BigInt(stroops);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / 10_000_000n;
  const frac = (a % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? "." + frac : ""}`;
}

export function ago(unixSeconds: number): string {
  const d = Math.floor(Date.now() / 1000) - unixSeconds;
  if (d < 0) return `in ${dur(-d)}`;
  if (d < 45) return "just now";
  return `${dur(d)} ago`;
}

export function dur(s: number): string {
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

export const utc = (unixSeconds: number) =>
  new Date(unixSeconds * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

export const hexOf = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export function bytesOf(hex: string): Uint8Array {
  const h = hex.trim().replace(/^0x/, "").replace(/\s+/g, "");
  if (!/^[0-9a-fA-F]*$/.test(h) || h.length % 2) throw new Error("not hex: paste the quote as hex, or upload the binary file");
  return Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
}

/** Display name of a session's token (both testnet SACs used here have 7 decimals). */
export function tokenName(token: string, net: { nativeToken: string; usdcToken: string }): string {
  return token === net.usdcToken ? "USDC" : token === net.nativeToken ? "XLM" : "units";
}

/** SEP-40 price with 14 decimals (Reflector) to USD text. */
export const usd14 = (price: bigint) => (Number(price) / 1e14).toFixed(5);

/** micro-USD to a price a trader reads. */
export const px = (micro: number) => (micro / 1e6).toFixed(5);
export const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const signed = (n: number) => `${n < 0 ? "−" : "+"}${money(Math.abs(n))}`;
/** Seconds as m:ss. */
export const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
