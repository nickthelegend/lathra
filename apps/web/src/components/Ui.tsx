import type { ReactNode } from "react";
import { Art, More, type MoreName } from "./Art";
import { Btn } from "../motion/kit";

export function Tray(props: {
  title: ReactNode;
  art?: ReactNode;
  count?: ReactNode;
  end?: ReactNode;
  foot?: ReactNode;
  footEnd?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`tray ${props.className ?? ""}`}>
      <div className="tray-head">
        {props.art}
        <h3>{props.title}</h3>
        {props.count !== undefined && <span className="count">{props.count}</span>}
        {props.end && <div className="end">{props.end}</div>}
      </div>
      <div className={`well${props.flush ? " flush" : ""}`}>{props.children}</div>
      {(props.foot || props.footEnd) && (
        <div className="tray-foot">
          {props.foot}
          {props.footEnd && <span className="end">{props.footEnd}</span>}
        </div>
      )}
    </section>
  );
}

export function Fresh({ at, loading }: { at?: number; loading?: boolean }) {
  if (loading) return <span className="chip plain">reading chain…</span>;
  if (!at) return null;
  return <span className="chip ok">read {new Date(at).toISOString().slice(11, 19)} UTC</span>;
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="state" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ width: `${90 - i * 18}%` }} />
      ))}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div className="state error" role="alert">
      <More name="error-unplugged" size={56} float={false} />
      <span className="tag">Error</span>
      <h4>Could not read this from the chain</h4>
      <p className="mono" style={{ fontSize: 13 }}>{error.message}</p>
      {retry && <Btn className="btn small" onClick={retry}>Try again</Btn>}
    </div>
  );
}

export function Empty({ title, children, art }: { title: string; children?: ReactNode; art?: MoreName }) {
  return (
    <div className="state empty">
      {art ? <More name={art} size={56} float={false} /> : <Art name="empty" alt="Idle enclave chip" size={56} float={false} />}
      <span className="tag">Empty</span>
      <h4>{title}</h4>
      {children && <p>{children}</p>}
    </div>
  );
}

export function SetupRequired({ title, children, art = true }: { title: string; children: ReactNode; art?: boolean }) {
  return (
    <div className="state setup" role="status">
      {art && <img className="state-art" src="/art/ui/setup-socket.webp" width={72} height={72} alt="An empty chip socket waiting for its enclave" loading="lazy" decoding="async" />}
      <span className="tag">Setup required</span>
      <h4>{title}</h4>
      <div className="muted" style={{ fontSize: 14.5, maxWidth: "68ch", display: "grid", gap: 8 }}>{children}</div>
    </div>
  );
}

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children} <span aria-hidden="true">↗</span>
    </a>
  );
}
