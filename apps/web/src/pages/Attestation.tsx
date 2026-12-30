/** /explorer/attestation/:hash: a quote a SessionHub verified in a transaction, drawn as its five measurements. */
import { useState } from "react";
import { useParams } from "react-router-dom";
import { AttestationSheet } from "../components/AttestationSheet";
import { Blank, Unread, Wait } from "../components/Blank";
import { Bytes } from "../components/Bytes";
import type { SheetRow } from "../components/Sheet";
import { NET, RETIRED, contractUrl, isQuoteHash, quoteTx, readHub, readRetiredHub, txUrl } from "../lib/net";
import { machineOf } from "../lib/machines";
import { short, utc } from "../lib/format";
import { useAsync } from "../lib/useAsync";
import { AnimatePresence, Btn, BtnLink } from "../motion/kit";

export function AttestationPage() {
  const { hash = "" } = useParams();
  const h = hash.toLowerCase();
  const valid = isQuoteHash(hash);
  const [sheet, setSheet] = useState(false);
  const q = useAsync(async () => {
    if (!valid) return null;
    const hub = await readHub();
    const att = await hub.getAttestation(h);
    if (att) return { att, allowed: (await hub.isMeasurementAllowed(att.measurement)).allowed, retired: undefined };
    for (const r of RETIRED) {
      // an older hub without this reader is skipped
      const old = await readRetiredHub(r.contract).then((x) => x.getAttestation(h)).catch(() => null);
      if (old) return { att: old, allowed: false, retired: r };
    }
    return null;
  }, [h, valid]);
  if (!valid) return <main className="atp"><Blank art="error" title="That is not a quote hash." alert><BtnLink className="btn4 hot xl" to="/explorer?tab=attestations">All quotes</BtnLink></Blank></main>;
  if (q.error) return <main className="atp"><Unread error={q.error} retry={q.reload} /></main>;
  if (q.data === undefined) return <main className="atp"><Wait /></main>;
  if (!q.data) return <main className="atp"><Blank art="att-none" title="Not found here"><a className="btn4 xl" href={txUrl(NET, h)} target="_blank" rel="noreferrer">Stellar Expert ↗</a><BtnLink className="btn4 hot xl" to="/explorer/verify">Check a quote</BtnLink></Blank></main>;
  const { att, allowed, retired } = q.data;
  const tx = quoteTx(h);
  const ran = machineOf(h);
  const sample = !!tx?.label.includes("SAMPLE");
  const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer">{text}</a>;
  const extra: SheetRow[] = [
    null,
    ["Contract", link(contractUrl(NET, retired?.contract ?? NET.sessionHub), `${retired ? `${retired.version}, retired · ` : ""}${short(retired?.contract ?? NET.sessionHub, 6, 6)}`)],
    ["On our allowlist", allowed ? "Yes" : "No"],
    ["Recorded", `${utc(att.verifiedAt)} · ledger ${att.ledger}`],
    ...(tx?.tx ? [["Transaction", link(txUrl(NET, tx.tx), short(tx.tx, 8, 6))] as SheetRow] : []),
  ];
  return (
    <main className="atp">
      <div className="at-rows" role="img" aria-label="The five measurements of this machine, one bar per byte">
        {([["Firmware", att.mrtd], ["Config", att.rtmr0], ["Kernel", att.rtmr1], ["Boot", att.rtmr2], ["App", att.rtmr3]] as const).map(([k, v]) => (
          <div key={k}><span>{k}</span><Bytes hex={[v]} tall /></div>
        ))}
      </div>
      <div className="vf-dock">
        <div className="vf-say"><h1>Genuine Intel</h1></div>
        <div className="row4">
          {sample && <span className="c4">Sample</span>}
          {retired && <span className="c4 warn">Old contract</span>}
          {ran && <span className="c4">Our machine, {ran.ran}, since deleted</span>}
          <Btn className="btn4 white xl" onClick={() => setSheet(true)}>On chain</Btn>
        </div>
      </div>
      <AnimatePresence>{sheet && <AttestationSheet key="s" att={att} whose={ran ? `Our machine, ${ran.ran}, since deleted` : sample ? "Intel sample, not our machine" : undefined} extra={extra} close={() => setSheet(false)} />}</AnimatePresence>
    </main>
  );
}
