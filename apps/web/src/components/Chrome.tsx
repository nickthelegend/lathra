import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { NET, contractUrl } from "../lib/net";
import { Btn, BtnLink, Indicator, SPRING, motion, useReducedMotion } from "../motion/kit";
import { withFeatures } from "../motion/load";

const LINKS = [["/random", "Random"], ["/build", "Build"], ["/demos", "Demos"], ["/explorer", "Explorer"], ["/docs", "Docs"]] as const;

/** Hyperliquid-style bar: logo, links left, network + one action right. */
export function Nav() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const at = useLocation().pathname;
  // the phone menu springs open (it is a plain row on wider screens, so only animate when it opens)
  useEffect(() => {
    if (!open || reduce || !menu.current) return;
    let stop = () => {};
    withFeatures(({ animate }) => {
      if (!menu.current) return;
      const c = animate(menu.current, { y: [-8, 0] }, SPRING);
      stop = () => c.stop();
    }, () => {});
    const el = menu.current;
    return () => {
      stop();
      el.style.transform = "";
    };
  }, [open, reduce]);
  return (
    <motion.header className={`nav${open ? " open" : ""}`} layoutRoot>
      <div className="nav-in">
        <Link to="/" className="brand" onClick={() => setOpen(false)}>
          lathra <small>Testnet</small>
        </Link>
        <nav className="nav-links" aria-label="Main" onClick={() => setOpen(false)} ref={menu}>
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} className={to === "/demos" && at.startsWith("/trade") ? "active" : undefined} aria-current={to === "/demos" && at.startsWith("/trade") ? "page" : undefined}>
              {({ isActive }) => (
                <>
                  {(isActive || (to === "/demos" && at.startsWith("/trade"))) && <Indicator group="nav-active" />}
                  {label}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="nav-cta">
          {!/^\/($|random|cheat|build|trade|demos\/)/.test(at) && <BtnLink className="btn4 hot sm" to="/build">Build with it</BtnLink>}
        </div>
        <Btn className="btn small menu-btn" aria-expanded={open} aria-label="Menu" onClick={() => setOpen((o) => !o)}>
          {open ? "Close" : "Menu"}
        </Btn>
      </div>
    </motion.header>
  );
}

export const SOURCE = "https://github.com/nickthelegend/lathra";
const FOOT = [["/random", "Random"], ["/build", "Build"], ["/demos", "Demos"], ["/cheat", "Try to cheat"], ["/explorer", "Explorer"], ["/explorer/verify", "Verify a quote"], ["/proof", "Proof"], ["/docs", "Docs"], ["/docs/security", "Security"]] as const;

/** Logo and links. The landing page ends on the name itself, as large as the screen allows. */
export function Footer({ big = false }: { big?: boolean }) {
  return (
    <footer className={`foot4 ${big ? "big" : ""}`}>
      <div className="foot-row">
        <Link to="/" className="brand">lathra</Link>
        <nav aria-label="Footer">
          {FOOT.map(([to, label]) => <Link key={to} to={to}>{label}</Link>)}
          <a href={SOURCE} target="_blank" rel="noreferrer">GitHub ↗</a>
          <a href={contractUrl(NET, NET.sessionHub)} target="_blank" rel="noreferrer">On chain</a>
        </nav>
      </div>
      {big && <div className="foot-word" aria-hidden="true">lathra</div>}
    </footer>
  );
}
