/**
 * Lathra's art: 3D pink-chrome renders in public/art/ (generated with
 * ChatGPT's image model; prompts in public/art/PROMPTS.md). Every image has
 * explicit dimensions so the layout never shifts while it loads.
 */

/** The mark: a veiled lantern ("lathra" = in secret). */
export function Mark({ size = 28 }: { size?: number }) {
  return <img className="mark" src="/art/mark-512.png" width={size} height={size} alt="" aria-hidden="true" />;
}

export type ArtName = "enclave-chip" | "pq-seal" | "beacon-orb" | "order-ticket" | "fhe" | "perps" | "attest" | "empty";

/** One square 1024x1024 render, shown at `size` px, with a gentle float unless reduced motion is on. */
export function Art({ name, alt, size = 96, float = true, className }: { name: ArtName; alt: string; size?: number; float?: boolean; className?: string }) {
  return (
    <img
      className={`art${float ? " float" : ""} ${className ?? ""}`}
      src={`/art/${name}.png`}
      width={size}
      height={size}
      alt={alt}
      loading="lazy"
      decoding="async"
    />
  );
}

/** The "more" round (Dec 18): 512 px WebP cutouts in public/art/more/, same 3D style; prompts in docs/ART.md. */
export const MORE = {
  "explorer-head": "A chrome loupe over a stack of glass ledger tiles",
  "session-open": "A session medallion with its timer ring lit",
  "session-refund": "A coin returning out of a vault: refunded",
  "attestation-head": "A glass certificate plate with a chrome emblem",
  "quote-drop": "A glass card going into a reader slot",
  "verify-rejected": "A cracked glass card: the quote was rejected",
  "error-unplugged": "A cable pulled out of its port",
  "lantern-404": "An unlit lantern under a veil",
  "empty-sessions": "An empty tray with two vacant seats",
  "empty-position": "A level balance with nothing on it",
  "empty-fills": "An empty glass inbox tray",
  "empty-batches": "A gavel at rest: no batch has cleared",
  "empty-beacon": "A dark relay dish waiting for a round",
  "oracle-prism": "A prism passing one pink beam: the price feed",
  "wallet-card": "A slim glass burner wallet",
  "market-invite": "Two tickets linked: a two-trader market",
  "seen-veil": "A pane half clear, half frosted",
  "doc-architecture": "Three stacked layers with an enclave chip in the middle",
  "doc-sdk": "Two modules plugging together",
  "doc-security": "A shut vault door with a lattice wheel",
  "doc-comparison": "A balance weighing a clear cube against a pink one",
  "doc-testing": "Three test vials at different levels",
} as const;
export type MoreName = keyof typeof MORE;

/** One "more" cutout at `size` px (square box, no layout shift), with the CSS float unless `float` is false. Lazy unless `eager` (above the fold). */
export function More({ name, size = 56, float = true, className, alt, eager }: { name: MoreName; size?: number; float?: boolean; className?: string; alt?: string; eager?: boolean }) {
  return (
    <img
      className={`art more${float ? " float" : ""} ${className ?? ""}`}
      src={`/art/more/${name}.webp`}
      width={size}
      height={size}
      alt={alt ?? MORE[name]}
      loading={eager ? undefined : "lazy"}
      decoding="async"
    />
  );
}
