import type { ReactNode } from "react";
import { Obj, type V2Name } from "./Art";
import { Btn } from "../motion/kit";

export function Tray(props: {
  title: ReactNode;
  art?: V2Name;
  count?: ReactNode;
  end?: ReactNode;
  foot?: ReactNode;
  footEnd?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={`tray ${props.className ?? ""}`} id={props.id}>
      <div className="tray-head">
        {props.art && <Obj name={props.art} size={28} alt="" className="t-art" />}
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
    <div className="sk-rows" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" style={{ width: `${92 - i * 16}%` }} />
      ))}
    </div>
  );
}

type Kind = "empty" | "setup" | "error" | "ok" | "info";
const TAG: Record<Kind, string> = { empty: "Empty", setup: "Setup required", error: "Error", ok: "Verified", info: "Note" };

/** The one state layout (w86 take): object, tag, heading, sentence, action. */
export function StateCard(props: { kind: Kind; art: V2Name; title: ReactNode; children?: ReactNode; action?: ReactNode; tag?: string; center?: boolean; big?: boolean; alt?: string; role?: "alert" | "status" }) {
  return (
    <div className={`state ${props.kind}${props.center ? " center" : ""}`} role={props.role ?? (props.kind === "error" ? "alert" : undefined)}>
      <Obj name={props.art} size={props.big ? 112 : 88} className={`st-art${props.big ? " lg" : ""}`} alt={props.alt} />
      <span className="tag">{props.tag ?? TAG[props.kind]}</span>
      <h4>{props.title}</h4>
      {props.children && <div className="st-body">{props.children}</div>}
      {props.action && <div className="st-act">{props.action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry, title = "Could not read this from the chain" }: { error: Error; retry?: () => void; title?: string }) {
  return (
    <StateCard kind="error" art="error" title={title} action={retry && <Btn className="btn small" onClick={retry}>Try again</Btn>}>
      <div className="st-err">{error.message}</div>
    </StateCard>
  );
}

export function Empty({ title, children, art = "empty-fills", action }: { title: string; children?: ReactNode; art?: V2Name; action?: ReactNode }) {
  return <StateCard kind="empty" art={art} title={title} action={action}>{children}</StateCard>;
}

export function SetupRequired({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <StateCard kind="setup" art="setup" title={title} action={action} role="status">{children}</StateCard>;
}

export function Ext({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {children} <span aria-hidden="true">↗</span>
    </a>
  );
}

/** Lit/unlit cell cluster (w09 take) for small real counts. */
export function Cells({ n, of, label }: { n: number; of: number; label: string }) {
  return (
    <span className="cells" role="img" aria-label={label}>
      {Array.from({ length: of }, (_, i) => <i key={i} className={i < n ? "on" : ""} />)}
    </span>
  );
}
