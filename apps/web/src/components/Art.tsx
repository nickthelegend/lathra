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
