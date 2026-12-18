import { useEffect, useRef, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { Mark } from "./Art";
import { NET, contractUrl } from "../lib/net";
import { Btn, BtnLink, Indicator, SPRING, motion, useReducedMotion } from "../motion/kit";

const LINKS = [["/explorer", "Explorer"], ["/trade", "Trade"], ["/docs", "Docs"]] as const;

export function Nav() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  // the phone menu springs open (it is a plain row on wider screens, so only animate when it opens)
  useEffect(() => {
    if (!open || reduce || !menu.current) return;
    let stop = () => {};
    void import("../motion/features").then(({ animate }) => {
      if (!menu.current) return;
      const c = animate(menu.current, { opacity: [0, 1], y: [-8, 0] }, SPRING);
      stop = () => c.stop();
    });
    const el = menu.current;
    return () => {
      stop();
      el.style.opacity = "";
      el.style.transform = "";
    };
  }, [open, reduce]);
  return (
    <motion.header className={`nav${open ? " open" : ""}`} layoutRoot>
      <div className="wrap nav-in">
        <Link to="/" className="brand" onClick={() => setOpen(false)}>
          <Mark /> lathra <small>TESTNET</small>
        </Link>
        <nav className="nav-links" aria-label="Main" onClick={() => setOpen(false)} ref={menu}>
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to}>
              {({ isActive }) => (
                <>
                  {isActive && <Indicator group="nav-active" />}
                  {label}
                </>
              )}
            </NavLink>
          ))}
          <Link className="nav-only-menu" to="/docs/sdk">Start building</Link>
        </nav>
        <div className="nav-cta">
          <BtnLink className="pill small" to="/trade">Open terminal</BtnLink>
          <BtnLink className="pill small primary" to="/docs/sdk">Start building</BtnLink>
        </div>
        <Btn className="btn small menu-btn" aria-expanded={open} aria-label="Menu" onClick={() => setOpen((o) => !o)}>
          {open ? "Close" : "Menu"}
        </Btn>
      </div>
    </motion.header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <img className="footer-banner" src="/art/kit/x-banner.webp" width={1536} height={512} alt="" aria-hidden="true" loading="lazy" decoding="async" />
      <div className="wrap footer-in">
        <div>
          <Link to="/" className="brand" style={{ marginBottom: 12 }}>
            <Mark /> lathra
          </Link>
          <p style={{ margin: "12px 0 0", maxWidth: "36ch" }}>
            Post-quantum private sessions for Stellar. Deposit once, trade sealed inside an attested enclave, settle once with signatures the contract checks.
          </p>
          <p className="mono" style={{ fontSize: 12, marginTop: 16 }}>MIT · © 2026 Nivesh Gajengi</p>
        </div>
        <div>
          <h5>Product</h5>
          <Link to="/explorer">Explorer</Link>
          <Link to="/trade">Private perps</Link>
          <Link to="/docs">Docs</Link>
        </div>
        <div>
          <h5>Contracts</h5>
          <a href={contractUrl(NET, NET.sessionHub)} target="_blank" rel="noreferrer">SessionHub ↗</a>
          <a href={contractUrl(NET, NET.beacon)} target="_blank" rel="noreferrer">Beacon ↗</a>
          <a href={contractUrl(NET, NET.oracle)} target="_blank" rel="noreferrer">Reflector feed ↗</a>
        </div>
        <div>
          <h5>Docs</h5>
          <Link to="/docs/architecture">Architecture</Link>
          <Link to="/docs/security">Security</Link>
          <Link to="/docs/testing">Testing</Link>
        </div>
        <div>
          <h5>Built on</h5>
          <a href="https://github.com/Phala-Network/dcap-qvl" target="_blank" rel="noreferrer">dcap-qvl ↗</a>
          <a href="https://drand.love" target="_blank" rel="noreferrer">drand quicknet ↗</a>
          <a href="https://github.com/zama-ai/tfhe-rs" target="_blank" rel="noreferrer">tfhe-rs ↗</a>
        </div>
      </div>
    </footer>
  );
}
