import { useEffect, useRef, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { Mark } from "./Art";
import { NET, contractUrl, deployment } from "../lib/net";
import { Btn, BtnLink, Indicator, SPRING, motion, useReducedMotion } from "../motion/kit";

const LINKS = [["/trade", "Trade"], ["/explorer", "Explorer"], ["/explorer/verify", "Verify a quote"], ["/docs", "Docs"]] as const;

/** Hyperliquid-style bar: logo, links left, network + one action right. */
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
      <div className="nav-in">
        <Link to="/" className="brand" onClick={() => setOpen(false)}>
          <Mark /> lathra <small>TESTNET</small>
        </Link>
        <nav className="nav-links" aria-label="Main" onClick={() => setOpen(false)} ref={menu}>
          {LINKS.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === "/explorer"}>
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
          <span className="net-pill" title="Every read on this site is a simulation against Stellar testnet"><i aria-hidden="true" />Stellar testnet · P30</span>
          <BtnLink className="btn small primary" to="/trade">Open terminal</BtnLink>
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
      <div className="wrap">
        <div className="footer-in">
          <div>
            <Link to="/" className="brand">
              <Mark /> lathra
            </Link>
            <p>Post-quantum private sessions for Stellar. Deposit once, trade sealed inside an attested enclave, settle once with signatures the contract checks.</p>
          </div>
          <div>
            <h5>Product</h5>
            <Link to="/trade">Private perps</Link>
            <Link to="/explorer">Explorer</Link>
            <Link to="/explorer/verify">Verify a quote</Link>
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
            <Link to="/docs/sdk">SDK</Link>
            <Link to="/docs/security">Security</Link>
          </div>
          <div>
            <h5>Built on</h5>
            <a href="https://github.com/Phala-Network/dcap-qvl" target="_blank" rel="noreferrer">dcap-qvl ↗</a>
            <a href="https://drand.love" target="_blank" rel="noreferrer">drand quicknet ↗</a>
            <a href="https://github.com/zama-ai/tfhe-rs" target="_blank" rel="noreferrer">tfhe-rs ↗</a>
          </div>
        </div>
        <div className="footer-bar">
          <span><i aria-hidden="true" />SessionHub v3 · deployed {deployment.sessionHub.deployedAt.slice(0, 10)}</span>
          <span>MIT · © 2026 Nivesh Gajengi · Art generated with ChatGPT</span>
        </div>
      </div>
    </footer>
  );
}
