/** The mark: an upturned dice cup on the table line. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#1d1621" />
      <path d="M9.5 7h13l3 14.5h-19z" fill="#e8613c" />
      <path d="M11 9.5h10" stroke="#1a0d08" strokeWidth="1.4" strokeLinecap="round" opacity=".55" />
      <rect x="5" y="21.5" width="22" height="3" rx="1.5" fill="#efe7dc" />
    </svg>
  );
}

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[30, 30], [70, 70]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[30, 30], [70, 30], [30, 70], [70, 70]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[30, 26], [70, 26], [30, 50], [70, 50], [30, 74], [70, 74]],
};

/** A bone die. face 0 = unknown (blank, dashed). */
export function Die({ face, hot = false, size }: { face: number; hot?: boolean; size?: number }) {
  return (
    <svg className="die" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={face ? `die showing ${face}` : "hidden die"}>
      <rect x="4" y="4" width="92" height="92" rx="20" fill={face ? "#efe7dc" : "transparent"} stroke={face ? (hot ? "#e8613c" : "#d6cabb") : "#4a3f52"} strokeWidth={face ? (hot ? 6 : 2) : 3} strokeDasharray={face ? undefined : "8 7"} />
      {(PIPS[face] ?? []).map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="8.5" fill={face === 1 ? "#e8613c" : "#1a1420"} />
      ))}
    </svg>
  );
}

/** A leather dice cup. `lifted` shows it raised (contents visible to its owner only). */
export function Cup({ lifted = false, size = 96, label }: { lifted?: boolean; size?: number; label?: string }) {
  return (
    <svg width={size} height={size * 1.05} viewBox="0 0 100 105" role="img" aria-label={label ?? (lifted ? "cup lifted" : "cup down")}>
      <g style={{ transform: lifted ? "translateY(-10px) rotate(-6deg)" : "none", transformOrigin: "50% 90%", transition: "transform 380ms cubic-bezier(.2,.7,.2,1)" }}>
        <path d="M24 12h52l10 76H14z" fill="#e8613c" />
        <path d="M24 12h52l1.6 12H22.4z" fill="#c64c2b" />
        <path d="M17 70h66" stroke="#1a0d08" strokeWidth="2" opacity=".35" />
        <path d="M19.5 52h61" stroke="#1a0d08" strokeWidth="2" opacity=".25" />
      </g>
      <rect x="6" y="94" width="88" height="6" rx="3" fill="#efe7dc" opacity=".9" />
    </svg>
  );
}
