import { useEffect, useState } from "react";

/** The mark: an upturned cup on the table line ("lathra" = in secret), in pink. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="mk" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff5cb8" />
          <stop offset="1" stopColor="#b4126a" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="#17121d" />
      <path d="M9.5 7h13l3 14.5h-19z" fill="url(#mk)" />
      <path d="M11 9.5h10" stroke="#ffd1ea" strokeWidth="1.4" strokeLinecap="round" opacity=".6" />
      <rect x="5" y="21.5" width="22" height="3" rx="1.5" fill="#f6eef7" />
    </svg>
  );
}

export type ArtName = "enclave-chip" | "pq-seal" | "beacon-orb" | "order-ticket";

let manifest: Promise<Set<string>> | null = null;
const ready = () =>
  (manifest ??= fetch("/art/manifest.json")
    .then((r) => (r.ok ? r.json() : { ready: [] }))
    .then((m: { ready?: string[] }) => new Set(m.ready ?? []))
    .catch(() => new Set<string>()));

/**
 * A 3D art slot. Shows public/art/<name>.png once it is listed in
 * public/art/manifest.json; until then the SVG placeholder below.
 */
export function ArtSlot({ name, label, className }: { name: ArtName; label: string; className?: string }) {
  const [has, setHas] = useState(false);
  useEffect(() => {
    let live = true;
    ready().then((s) => live && setHas(s.has(name)));
    return () => {
      live = false;
    };
  }, [name]);
  return (
    <div className={`art-slot ${className ?? ""}`} role="img" aria-label={label}>
      {has ? <img src={`/art/${name}.png`} alt="" /> : <Placeholder name={name} />}
    </div>
  );
}

// TODO-art: placeholders until the pink-chrome renders land in public/art/.
function Placeholder({ name }: { name: ArtName }) {
  const id = `ph-${name}`;
  const defs = (
    <defs>
      <linearGradient id={`${id}-f`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ff5cb8" />
        <stop offset="1" stopColor="#b4126a" />
      </linearGradient>
      <radialGradient id={`${id}-g`} cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stopColor="#ff2d95" stopOpacity=".45" />
        <stop offset=".6" stopColor="#7a2cff" stopOpacity=".12" />
        <stop offset="1" stopColor="#7a2cff" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
  const f = `url(#${id}-f)`;
  return (
    <svg viewBox="0 0 120 120" width="100%" height="100%" aria-hidden="true">
      {defs}
      <circle cx="60" cy="60" r="58" fill={`url(#${id}-g)`} />
      {name === "enclave-chip" && (
        <g>
          {[30, 44, 58, 72, 86].map((v) => (
            <g key={v} stroke="#ff5cb8" strokeWidth="3" strokeLinecap="round" opacity=".7">
              <path d={`M${v} 22v8M${v} 90v8M22 ${v}h8M90 ${v}h8`} />
            </g>
          ))}
          <rect x="30" y="30" width="60" height="60" rx="12" fill={f} />
          <rect x="42" y="42" width="36" height="36" rx="7" fill="#17121d" opacity=".55" />
          <path d="M52 60l6 6 11-13" stroke="#ffd1ea" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
      {name === "pq-seal" && (
        <g>
          <path d="M60 18l9 7 11-2 4 10 10 5-2 11 7 9-7 9 2 11-10 5-4 10-11-2-9 7-9-7-11 2-4-10-10-5 2-11-7-9 7-9-2-11 10-5 4-10 11 2z" fill={f} />
          <circle cx="60" cy="60" r="22" fill="#17121d" opacity=".5" />
          <text x="60" y="66" textAnchor="middle" fontFamily="Maple Mono, monospace" fontSize="15" fill="#ffd1ea">PQ</text>
        </g>
      )}
      {name === "beacon-orb" && (
        <g>
          <circle cx="60" cy="60" r="30" fill={f} />
          <ellipse cx="60" cy="60" rx="46" ry="14" fill="none" stroke="#ff5cb8" strokeWidth="2.5" opacity=".7" />
          <ellipse cx="51" cy="50" rx="9" ry="6" fill="#ffd1ea" opacity=".55" />
        </g>
      )}
      {name === "order-ticket" && (
        <g>
          <path d="M28 34h64v16a10 10 0 000 20v16H28V70a10 10 0 000-20z" fill={f} />
          <path d="M40 50h28M40 60h40M40 70h22" stroke="#17121d" strokeWidth="4" strokeLinecap="round" opacity=".55" />
          <rect x="70" y="64" width="14" height="12" rx="2" fill="#ffd1ea" />
          <path d="M73 64v-4a4 4 0 018 0v4" stroke="#ffd1ea" strokeWidth="2.5" fill="none" />
        </g>
      )}
    </svg>
  );
}
