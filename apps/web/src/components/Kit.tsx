/**
 * Lathra UI kit (Dec 17 redo). Each piece comes from the reference takes in
 * design-references/picks/lathra.md and lapa-references/picks/lathra.md:
 *
 * - StatTicker:   MagicBlock's live counter + coinsetters' big-number stat cards
 * - PillCta:      w14 pill with a round arrow disc, glow halo from timetorefokus
 * - BentoCell:    w131 bento cell whose chrome object breaks out of the corner, numbered like coinsetters
 * - ProofMeter:   m66-05 segmented LED meter, classcad bar meters
 * - StepRail:     classcad numbered step rail
 * - ProofTerminal:exe.dev / Phala dark terminal card with a copy button
 * - TxMarquee:    a marquee of the repo's real recorded testnet transactions
 * - Segmented:    m66-05 / w142 chunky segmented control
 * - BeaconOrbit:  cantor8's radial signal map, as a live drand round widget
 * - ActionDock:   m45 / m66 docked phone actions
 *
 * Every number shown through these is read from the chain, from the repo's
 * own run log, or measured (TESTING.md); loading and error states are explicit.
 * Motion comes from the motion kit (src/motion/kit.tsx, Framer Motion) plus a few CSS
 * loops; all of it is switched off under prefers-reduced-motion.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { short } from "../lib/format";
import type { RunTx } from "../lib/net";
import { BtnA, BtnLink, CountUp as MotionCount, EASE, Indicator, Reveal as MotionReveal, TapButton, motion, useGroupId, usePulse, useReducedMotion } from "../motion/kit";

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Adds `in` once the element scrolls into view (scroll reveals). */
export function useReveal<T extends Element>() {
  const ref = useRef<T>(null);
  const [inView, setIn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduced() || !("IntersectionObserver" in window)) return setIn(true);
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && (setIn(true), io.disconnect())),
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, inView] as const;
}

/** First reveal as it scrolls into view. `delay` is in ms and maps onto the kit's 40 ms stagger (capped at 8 steps). */
export function Reveal({ children, className = "", delay = 0, as = "div" }: { children: ReactNode; className?: string; delay?: number; as?: "div" | "section" | "li" }) {
  return (
    <MotionReveal as={as} i={Math.round(delay / 40)} className={className}>
      {children}
    </MotionReveal>
  );
}

/** Counts up from 0 to a real value once visible (400 ms); plain text when motion is reduced. */
function CountUp({ value }: { value: number }) {
  return <MotionCount value={value} format={(n) => Math.round(n).toLocaleString("en-US")} />;
}

export type Stat = {
  label: string;
  /** a number ticks up; a string is shown as is */
  value?: number | string;
  loading?: boolean;
  error?: boolean;
  unit?: string;
  note?: ReactNode;
  live?: boolean;
};

/** Glass stat strip: the hero's live counters and the explorer summary. */
export function StatTicker({ stats, className = "" }: { stats: Stat[]; className?: string }) {
  return (
    <div className={`ticker-strip ${className}`} aria-live="polite">
      {stats.map((s) => (
        <div className="tick" key={s.label}>
          <div className="tick-k">
            {s.live && <i className="live-dot" aria-hidden="true" />}
            {s.label}
          </div>
          <div className="tick-n mono">
            {s.loading ? <span className="skeleton inline" aria-label="Loading" /> : s.error ? <span className="dim" title="Could not read the chain">unavailable</span> : typeof s.value === "number" ? <CountUp value={s.value} /> : s.value}
            {s.unit && !s.loading && !s.error && <small>{s.unit}</small>}
          </div>
          {s.note && <div className="tick-note">{s.note}</div>}
        </div>
      ))}
    </div>
  );
}

/** Mono caps eyebrow with a dot (cantor8). */
export function Eyebrow({ children }: { children: ReactNode }) {
  return <span className="eyebrow">{children}</span>;
}

export function SectionHead({ eyebrow, title, lede, end }: { eyebrow: string; title: ReactNode; lede?: ReactNode; end?: ReactNode }) {
  return (
    <Reveal className="shead">
      <div>
        <Eyebrow>{eyebrow}</Eyebrow>
        <h2>{title}</h2>
      </div>
      {(lede || end) && (
        <div className="shead-side">
          {lede && <p>{lede}</p>}
          {end}
        </div>
      )}
    </Reveal>
  );
}

/** Pill CTA with a round arrow disc. */
export function PillCta({ to, href, children, primary, arrow = true }: { to?: string; href?: string; children: ReactNode; primary?: boolean; arrow?: boolean }) {
  const cls = `pill${primary ? " primary" : ""}`;
  const inner = (
    <>
      <span>{children}</span>
      {arrow && (
        <span className="disc" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 12L12 4M6 4h6v6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </span>
      )}
    </>
  );
  if (href) return <BtnA className={cls} href={href} target="_blank" rel="noreferrer">{inner}</BtnA>;
  return <BtnLink className={cls} to={to ?? "/"}>{inner}</BtnLink>;
}

/** Bento cell with a numbered label and a chrome object that breaks out of the top-right corner. */
export function BentoCell(props: { n: string; title: string; chip?: ReactNode; art?: string; artAlt?: string; children: ReactNode; foot?: ReactNode; className?: string; delay?: number }) {
  return (
    <Reveal className={`bento-cell ${props.className ?? ""}`} delay={props.delay}>
      {props.art && <img className="bento-art float" src={props.art} width={200} height={200} alt={props.artAlt ?? ""} loading="lazy" decoding="async" />}
      <div className="bento-top">
        <span className="bento-n mono">({props.n})</span>
        {props.chip}
      </div>
      <h3>{props.title}</h3>
      <div className="bento-body">{props.children}</div>
      {props.foot && <div className="bento-foot">{props.foot}</div>}
    </Reveal>
  );
}

/** Segmented LED meter: `value` against `max`, `segments` cells, the lit ones in the pink fade. */
export function ProofMeter({ label, value, max, segments = 32, right, sub }: { label: ReactNode; value: number; max: number; segments?: number; right: ReactNode; sub?: ReactNode }) {
  const [ref, inView] = useReveal<HTMLDivElement>();
  const lit = Math.max(1, Math.round((value / max) * segments));
  return (
    <div className={`meter ${inView ? "in" : ""}`} ref={ref}>
      <div className="meter-head">
        <span className="meter-label">{label}</span>
        <span className="meter-right mono">{right}</span>
      </div>
      <div className="meter-bar" role="img" aria-label={`${value.toLocaleString("en-US")} of ${max.toLocaleString("en-US")}`}>
        {Array.from({ length: segments }, (_, i) => (
          <i key={i} className={i < lit ? "on" : ""} style={{ transitionDelay: `${i * 6}ms` }} />
        ))}
      </div>
      {sub && <div className="meter-sub">{sub}</div>}
    </div>
  );
}

export type Step = { title: string; body: ReactNode; where: ReactNode; art: string; artAlt: string };

/** Numbered step rail; the rail fills as the section scrolls into view. */
export function StepRail({ steps }: { steps: Step[] }) {
  const reduce = useReducedMotion();
  return (
    <motion.ol className="steprail" initial="hidden" whileInView="shown" viewport={{ once: true, margin: "0px 0px -8% 0px" }}>
      {steps.map((s, i) => (
        <motion.li
          key={s.title}
          variants={{ hidden: { opacity: 0, y: reduce ? 0 : 8 }, shown: { opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE, delay: i * 0.04 } } }}
        >
          <div className="rail-node">
            <span className="mono">{String(i + 1).padStart(2, "0")}</span>
            <motion.i
              className="rail-line"
              style={{ originX: 0 }}
              variants={{ hidden: { scaleX: reduce ? 1 : 0 }, shown: { scaleX: 1, transition: { duration: 0.36, ease: EASE, delay: 0.08 + i * 0.04 } } }}
            />
          </div>
          <img src={s.art} width={112} height={112} alt={s.artAlt} loading="lazy" decoding="async" className="rail-art" />
          <h4>{s.title}</h4>
          <p>{s.body}</p>
          <div className="rail-where">{s.where}</div>
        </motion.li>
      ))}
    </motion.ol>
  );
}

/** Dark terminal card with tabs and a copy button. `code` is shown verbatim. */
export function ProofTerminal({ tabs, foot }: { tabs: { name: string; code: string }[]; foot?: ReactNode }) {
  const [tab, setTab] = useState(0);
  const [copied, setCopied] = useState(false);
  const tabGroup = useGroupId("term-tab");
  const copyPulse = usePulse<HTMLButtonElement>(copied);
  const code = tabs[tab].code;
  return (
    <div className="term-card">
      <div className="term-head">
        <span className="dots" aria-hidden="true"><i /><i /><i /></span>
        <div className="term-tabs" role="tablist" aria-label="Snippet">
          {tabs.map((t, i) => (
            <TapButton key={t.name} role="tab" aria-selected={i === tab} className={i === tab ? "on" : ""} onClick={() => { setTab(i); setCopied(false); }}>{i === tab && <Indicator group={tabGroup} />}{t.name}</TapButton>
          ))}
        </div>
        <TapButton
          ref={copyPulse}
          className="term-copy"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
          aria-label="Copy snippet"
        >
          {copied ? "Copied" : "Copy"}
        </TapButton>
      </div>
      <pre className="term-body"><code>{code}</code></pre>
      {foot && <div className="term-foot">{foot}</div>}
    </div>
  );
}

/** Marquee of real recorded testnet transactions (deployments/testnet-runs.jsonl). */
export function TxMarquee({ runs, txUrl }: { runs: RunTx[]; txUrl: (tx: string) => string }) {
  const rows = runs.filter((r) => r.tx).slice(0, 18);
  if (!rows.length) return null;
  const item = (r: RunTx, i: number, hidden: boolean) => (
    <a key={`${hidden ? "b" : "a"}${i}`} className="mq-item" href={txUrl(r.tx!)} target="_blank" rel="noreferrer" tabIndex={hidden ? -1 : undefined} aria-hidden={hidden || undefined}>
      <span className="mq-bolt" aria-hidden="true"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M9 1L3 9h4l-1 6 6-8H8l1-6z" fill="currentColor" /></svg></span>
      <span className="mq-label">{r.label.split(":")[0]}</span>
      <span className="mono mq-tx">{short(r.tx!, 6, 4)}</span>
    </a>
  );
  return (
    <div className="marquee" aria-label="Recent testnet transactions recorded by this repo">
      <div className="mq-track">
        {rows.map((r, i) => item(r, i, false))}
        {rows.map((r, i) => item(r, i, true))}
      </div>
    </div>
  );
}

/** Chunky segmented control. */
export function Segmented<T extends string>({ options, value, onChange, label, size = "md", tone }: { options: { v: T; label: ReactNode; tone?: "long" | "short" }[]; value: T; onChange: (v: T) => void; label: string; size?: "md" | "sm"; tone?: boolean }) {
  const group = useGroupId("seg");
  return (
    <div className={`segc ${size}`} role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map((o) => (
        <TapButton
          key={o.v}
          type="button"
          role="radio"
          aria-checked={o.v === value}
          className={`${o.v === value ? "on" : ""} ${tone && o.tone ? o.tone : ""}`}
          onClick={() => onChange(o.v)}
        >
          {o.v === value && <Indicator group={group} />}
          {o.label}
        </TapButton>
      ))}
    </div>
  );
}

/** Orbit widget for the beacon: live round in the centre, rings turning slowly. */
export function BeaconOrbit({ round, loading, error, size = 220, caption }: { round?: string; loading?: boolean; error?: boolean; size?: number; caption?: ReactNode }) {
  return (
    <div className="orbit" style={{ width: size, height: size }}>
      <img src="/art/ui/orbit-rings.webp" alt="" aria-hidden="true" width={size} height={size} className="orbit-bg" loading="lazy" decoding="async" />
      <svg viewBox="0 0 200 200" className="orbit-svg" aria-hidden="true">
        <g className="ring r1"><circle cx="100" cy="100" r="92" /><circle cx="100" cy="8" r="3.2" className="bead" /></g>
        <g className="ring r2"><circle cx="100" cy="100" r="70" /><circle cx="170" cy="100" r="2.6" className="bead" /></g>
        <g className="ring r3"><circle cx="100" cy="100" r="48" /><circle cx="100" cy="148" r="2.2" className="bead" /></g>
      </svg>
      <div className="orbit-core">
        <span className="label">drand round</span>
        <b className="mono">{loading ? "…" : error ? "unavailable" : round}</b>
        {caption && <span className="orbit-cap">{caption}</span>}
      </div>
    </div>
  );
}

/** Docked actions for phones (fixed to the bottom under 760 px). */
export function ActionDock({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="dock" role="region" aria-label={label}>
      {children}
    </div>
  );
}

/** Thin circuit-trace divider (generated art). */
export function Trace() {
  return <img className="trace" src="/art/ui/divider-trace.webp" alt="" aria-hidden="true" width={1536} height={256} loading="lazy" decoding="async" />;
}
