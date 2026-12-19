/**
 * Lathra's art. v2 (Dec 19): obsidian glass + satin chrome objects lit from inside in electric pink,
 * generated with ChatGPT's image model (prompts and style line in docs/ART.md). Every image has explicit
 * dimensions so the layout never shifts while it loads; objects are 512 px WebP cutouts in public/art/v2/.
 */

/** The mark: a veiled lantern ("lathra" = in secret). */
export function Mark({ size = 28 }: { size?: number }) {
  return <img className="mark" src="/art/mark-512.png" width={size} height={size} alt="" aria-hidden="true" />;
}

export const V2 = {
  "feat-tee": "An obsidian enclave chip whose core glows pink through a lattice window",
  "feat-pq": "A chrome seal disc with a lattice of holes lit pink from inside",
  "feat-beacon": "A glass orb holding a scatter of pink points of light",
  "feat-fhe": "A sealed glass cube holding a glowing pink lattice cube",
  "feat-oracle": "A glass prism passing one straight pink beam",
  "feat-settle": "A chrome press joining two halves of a pink seal",
  "feat-deposit": "A chrome coin sliding into a glowing obsidian vault",
  "feat-order": "A sealed glass order slip with a pink lattice seal",
  "head-explorer": "A chrome loupe over a fanned stack of glass ledger tiles",
  "head-session": "A sealed glass session capsule on a chrome cradle",
  "head-attestation": "A glass certificate plate with a chrome seal",
  "head-verify": "A glass card going into a reader slot",
  "head-trade": "A glass display slab with pink candles behind a frosted veil",
  "head-docs": "An open book of glass pages with pink light between them",
  "empty-fills": "An empty glass tray",
  "empty-positions": "A level chrome balance with empty pans",
  "empty-orders": "A blank sealed order slip in a stand",
  "empty-tape": "A roll of blank glass tape",
  "att-none": "An empty chrome frame waiting for a certificate",
  "verify-ok": "A glass card with an intact pink seal: verified",
  "verify-bad": "A glass card split in two: rejected",
  "session-missing": "An empty cradle where a session capsule should lie",
  "lost-404": "An unlit lantern standing alone",
  "setup": "An empty chip socket waiting for its enclave",
  "error": "A cable pulled out of its port",
  "loading": "A glass hourglass with pink cubes falling through it",
  "seen-veil": "A pane half clear, half frosted",
  "doc-architecture": "Three glass slabs joined by pillars of pink light",
  "doc-sdk": "Two modules plugging together",
  "doc-security": "A shut chrome vault door with a pink lattice wheel",
  "doc-comparison": "A balance weighing a clear cube against a pink one",
  "doc-testing": "Three glass vials filled to different levels",
} as const;
export type V2Name = keyof typeof V2;

/** One v2 object at `size` px (square box, no layout shift). Lazy unless `eager`; decorative when alt is "". */
export function Obj({ name, size = 88, className = "", alt, eager, float }: { name: V2Name; size?: number; className?: string; alt?: string; eager?: boolean; float?: boolean }) {
  return (
    <img
      className={`art ${float ? "float " : ""}${className}`}
      src={`/art/v2/${name}.webp`}
      width={size}
      height={size}
      alt={alt ?? V2[name]}
      aria-hidden={alt === "" ? true : undefined}
      loading={eager ? undefined : "lazy"}
      decoding="async"
    />
  );
}
