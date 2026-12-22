/**
 * The public RPC refuses bursts of simulations ("preflight queue full; retry
 * later", or HTTP 429). Reads go out a few at a time, and only that answer is
 * tried again.
 */
export const MAX_READS = 6;
const DELAYS_MS = [400, 900, 1800, 3500];

let running = 0;
const waiting: (() => void)[] = [];

export const isBusy = (e: unknown): boolean => {
  const x = e as { code?: unknown; message?: unknown } | null;
  return x?.code === -32004 || x?.code === 429 || /queue full|retry later|status code 429|too many requests/i.test(String(x?.message ?? e));
};

export async function throttled<T>(work: () => Promise<T>, delays: readonly number[] = DELAYS_MS): Promise<T> {
  // a finished read hands its place straight to the next one in line
  if (running >= MAX_READS) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    for (let i = 0; ; i++) {
      try {
        return await work();
      } catch (e) {
        if (i >= delays.length || !isBusy(e)) throw e;
        await new Promise((r) => setTimeout(r, delays[i]));
      }
    }
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
