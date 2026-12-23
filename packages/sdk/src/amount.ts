/** Amounts in whole tokens as text ("7.5"), exact to the 7 places every Stellar asset has. */

/** "7.5" to 75000000n. */
export function toStroops(amount: string | number): bigint {
  const s = String(amount);
  if (!/^\d{1,12}(\.\d{1,7})?$/.test(s)) throw new Error(`${s} is not an amount: whole tokens with up to 7 places, like "7.5"`);
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
}

/** 75000000n to "7.5". */
export function fromStroops(stroops: bigint): string {
  const v = stroops < 0n ? -stroops : stroops;
  const frac = String(v % 10_000_000n).padStart(7, "0").replace(/0+$/, "");
  return `${stroops < 0n ? "-" : ""}${v / 10_000_000n}${frac && "."}${frac}`;
}
