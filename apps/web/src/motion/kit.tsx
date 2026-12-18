/**
 * Lathra's motion kit (the `motion` package, formerly Framer Motion).
 * One easing, short durations, and nothing moves under prefers-reduced-motion:
 * <MotionConfig reducedMotion="user"> drops transforms, and every helper here also
 * starts from y 0 / scale 1 when the user asks for less motion, so no frame is offset.
 */
import { forwardRef, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, LazyMotion, MotionConfig, m as motion, useInView, useReducedMotion, type HTMLMotionProps } from "motion/react";
import { useAnimate } from "motion/react-mini";
import { Link, type LinkProps } from "react-router-dom";

export const EASE = [0.23, 1, 0.32, 1] as const;
export const SPRING = { type: "spring", stiffness: 400, damping: 34 } as const;
const STAGGER = 0.04;
const MAX_STAGGER = 8;

/** The animation features (layout, gestures, springs) load in their own chunk after first paint. */
const features = () => import("./features").then((r) => r.default);

export function MotionRoot({ children }: { children: ReactNode }) {
  return (
    <LazyMotion features={features}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </LazyMotion>
  );
}

/** Route change: fade plus 8 px rise, 220 ms ease-out. The first page load does not animate. */
export function RouteFade({ id, children }: { id: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={id}
        initial={{ opacity: 0, y: reduce ? 0 : 8 }}
        animate={{ opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE } }}
        exit={{ opacity: 0, transition: { duration: 0.12, ease: EASE } }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

type Tag = "div" | "li" | "section" | "article" | "tr" | "span" | "dl" | "ul" | "ol";
type RevealProps = { as?: Tag; i?: number; children?: ReactNode; className?: string } & Record<string, unknown>;

/**
 * First reveal of a card, row or tile when it scrolls into view (once). `i` is the item's index:
 * items stagger 40 ms apart up to the 8th; anything after that is shown at once.
 */
export function Reveal({ as = "div", i = 0, children, ...rest }: RevealProps) {
  const reduce = useReducedMotion();
  const M = motion[as] as typeof motion.div;
  if (i >= MAX_STAGGER) {
    const Plain = as as "div";
    return <Plain {...(rest as object)}>{children}</Plain>;
  }
  return (
    <M
      initial={{ opacity: 0, y: reduce ? 0 : 8 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -6% 0px" }}
      transition={{ duration: 0.22, ease: EASE, delay: i * STAGGER }}
      {...(rest as object)}
    >
      {children}
    </M>
  );
}

/** Same stagger, but on mount (for app data that is on screen at once, like a bill's events). */
export function Enter({ as = "div", i = 0, children, ...rest }: RevealProps) {
  const reduce = useReducedMotion();
  const M = motion[as] as typeof motion.div;
  if (i >= MAX_STAGGER) {
    const Plain = as as "div";
    return <Plain {...(rest as object)}>{children}</Plain>;
  }
  return (
    <M initial={{ opacity: 0, y: reduce ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: EASE, delay: i * STAGGER }} {...(rest as object)}>
      {children}
    </M>
  );
}

/** A real number that counts up from 0 the first time it is seen (400 ms), then eases to new values. */
export function CountUp({ value, format = (n: number) => String(Math.round(n)) }: { value: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? value : 0);
  const last = useRef(reduce ? value : 0);
  useEffect(() => {
    if (!seen) return;
    if (reduce) {
      last.current = value;
      setShown(value);
      return;
    }
    let stop = () => {};
    let gone = false;
    // the number tween ships in the lazy animation chunk with the other features
    void import("./features").then(({ animate }) => {
      if (gone) return;
      const c = animate(last.current, value, {
        duration: 0.4,
        ease: EASE,
        onUpdate: (v: number) => {
          last.current = v;
          setShown(v);
        },
      });
      stop = () => c.stop();
    });
    return () => {
      gone = true;
      stop();
    };
  }, [seen, value, reduce]);
  return (
    <span ref={ref} aria-label={format(value)}>
      <span aria-hidden="true">{format(shown)}</span>
    </span>
  );
}

/** Press feedback for buttons and tappable cards: scale 0.97 on tap, 1 px lift on hover (pointer devices only). */
function usePress(disabled?: boolean) {
  const reduce = useReducedMotion();
  if (reduce || disabled) return {};
  return { whileTap: { scale: 0.97 }, whileHover: { y: -1 }, transition: { duration: 0.16, ease: EASE } };
}
function useTap(disabled?: boolean) {
  const reduce = useReducedMotion();
  if (reduce || disabled) return {};
  return { whileTap: { scale: 0.97 }, transition: { duration: 0.16, ease: EASE } };
}

export const Btn = forwardRef<HTMLButtonElement, HTMLMotionProps<"button">>(function Btn(p, ref) {
  return <motion.button ref={ref} {...usePress(!!p.disabled)} {...p} />;
});
const MLink = motion.create(Link);
type MLinkProps = LinkProps & HTMLMotionProps<"a">;
export const BtnLink = forwardRef<HTMLAnchorElement, MLinkProps>(function BtnLink(p, ref) {
  return <MLink ref={ref} {...usePress()} {...(p as object)} to={p.to} />;
});
export const BtnA = forwardRef<HTMLAnchorElement, HTMLMotionProps<"a">>(function BtnA(p, ref) {
  return <motion.a ref={ref} {...usePress()} {...p} />;
});
/** Tappable card link: scale on tap only (the card keeps its own CSS hover). */
export const TapLink = forwardRef<HTMLAnchorElement, MLinkProps & { i?: number }>(function TapLink({ i = 0, ...p }, ref) {
  const reduce = useReducedMotion();
  const first = i < MAX_STAGGER;
  return (
    <MLink
      ref={ref}
      {...(first
        ? {
            initial: { opacity: 0, y: reduce ? 0 : 8 },
            whileInView: { opacity: 1, y: 0, transition: { duration: 0.22, ease: EASE, delay: i * STAGGER } },
            viewport: { once: true, margin: "0px 0px -6% 0px" },
          }
        : {})}
      whileTap={reduce ? undefined : { scale: 0.97, transition: { duration: 0.16, ease: EASE } }}
      {...(p as object)}
      to={p.to}
    />
  );
});
export const TapButton = forwardRef<HTMLButtonElement, HTMLMotionProps<"button">>(function TapButton(p, ref) {
  return <motion.button ref={ref} {...useTap(!!p.disabled)} {...p} />;
});

/**
 * The sliding indicator behind the active tab, nav link or segment. Give each control its own group id.
 * It only moves when the active option changes (layoutDependency), never on an unrelated re-render or scroll.
 */
export function Indicator({ group, className = "ind" }: { group: string; className?: string }) {
  return <motion.span layoutId={group} layoutDependency={group} className={className} aria-hidden="true" transition={{ type: "spring", stiffness: 500, damping: 40 }} />;
}
export function useGroupId(name: string) {
  return `${name}-${useId()}`;
}

/** Sheets, panels, toasts: spring in and out. */
export function Pop({ show, children, from = 8, ...rest }: { show: boolean; children: ReactNode; from?: number } & HTMLMotionProps<"div">) {
  const reduce = useReducedMotion();
  const off = { opacity: 0, y: reduce ? 0 : from, scale: reduce ? 1 : 0.98 };
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div initial={off} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ ...off, transition: { duration: 0.14, ease: EASE } }} transition={SPRING} {...rest}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** A short scale pulse on an element whenever `key` changes (never on first render). */
export function usePulse<T extends HTMLElement>(key: unknown) {
  const [scope, run] = useAnimate<T>();
  const reduce = useReducedMotion();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reduce || !scope.current) return;
    run(scope.current, { transform: ["scale(1)", "scale(1.06)", "scale(1)"] }, { duration: 0.32, ease: [...EASE] });
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return scope;
}

export { AnimatePresence, motion, useReducedMotion };
