/**
 * SEP-40 price feeds. Lathra's perps mark price is Reflector's XLM/USD on
 * testnet; SessionHub re-reads the same feed at settle and refuses any other
 * price. Reads are simulations: no transaction, no fee.
 */
import { ContractHandle } from "./chain.js";
import type { PricePoint } from "./digest.js";
import type { LathraNetwork } from "./networks.js";

/** Reflector "external CEX & DEX" feed on testnet (v7, base USD, 14 decimals, 300 s resolution). */
export const REFLECTOR_TESTNET = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

const ORACLE_ERRORS: Record<number, string> = { 5: "InvalidTimestamp" };

export class PriceFeed {
  private constructor(
    readonly h: ContractHandle,
    readonly asset: string,
  ) {}

  static async connect(net: LathraNetwork, contractId = REFLECTOR_TESTNET, asset = "XLM") {
    return new PriceFeed(await ContractHandle.connect(net, contractId, ORACLE_ERRORS), asset);
  }

  private get arg() {
    return { tag: "Other", values: [this.asset] };
  }

  async decimals(): Promise<number> {
    return Number(await this.h.read("decimals"));
  }
  async resolution(): Promise<number> {
    return Number(await this.h.read("resolution"));
  }
  /** The newest price, or null if the feed has none. */
  async last(): Promise<PricePoint | null> {
    const r = await this.h.read<{ price: bigint; timestamp: bigint } | undefined>("lastprice", { asset: this.arg });
    return r ? { price: BigInt(r.price), timestamp: BigInt(r.timestamp) } : null;
  }
  /**
   * Recent prices, newest first (SEP-40 `prices`). Reflector's testnet feed
   * returns records + 1 points and nothing at all above about 20 records
   * (measured Dec 2026), so `records` is capped at 20 (~105 min at 5 min).
   */
  async history(records = 20): Promise<PricePoint[]> {
    const r = await this.h.read<{ price: bigint; timestamp: bigint }[] | undefined>("prices", {
      asset: this.arg,
      records: Math.min(20, Math.max(1, Math.floor(records))),
    });
    return (r ?? []).map((p) => ({ price: BigInt(p.price), timestamp: BigInt(p.timestamp) }));
  }
  /** The price recorded at exactly `timestamp` (a multiple of the resolution), or null. */
  async at(timestamp: bigint | number): Promise<PricePoint | null> {
    const r = await this.h.read<{ price: bigint; timestamp: bigint } | undefined>("price", {
      asset: this.arg,
      timestamp: BigInt(timestamp),
    });
    return r ? { price: BigInt(r.price), timestamp: BigInt(r.timestamp) } : null;
  }
}

/** Formats an oracle price with its decimals, e.g. 11911057307404n, 14 -> "0.11911". */
export function formatPrice(p: bigint, decimals: number, shown = 5): string {
  const s = p.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, s.length - decimals);
  return `${whole}.${s.slice(s.length - decimals, s.length - decimals + shown)}`;
}
