/** /explorer/verify: a TDX quote under the scanner. The SessionHub contract checks it in a simulated call. */
import { useEffect, useRef, useState } from "react";
import { LathraError, parseTdxQuote, type Attestation, type TdxQuoteInfo } from "@lathra/sdk";
import { PARTS, QuotePlate, layout, type Part } from "../components/QuotePlate";
import { AttestationSheet } from "../components/AttestationSheet";
import { readHub } from "../lib/net";
import { bytesOf, hexOf } from "../lib/format";
import { AnimatePresence, Btn, EASE, motion } from "../motion/kit";

type Result = { ok: true; att: Attestation; info: TdxQuoteInfo } | { ok: false; part: Part | null; why: string; raw: string };

/** The contract's answer in four words, and the part of the quote it is about. */
const WHY: Record<string, [Part, string]> = {
  QeReportDataMismatch: ["signer", "The signer doesn't match."],
  QeIdentityMismatch: ["signer", "Not Intel's signer."],
  QuoteUnknownQeVendor: ["report", "Not made by Intel."],
  PckChainMalformed: ["certificates", "A certificate is damaged."],
  PckIssuerMismatch: ["certificates", "The certificates don't chain."],
  PckIntermediateNotIntelCa: ["certificates", "Not an Intel certificate."],
  PckLeafNotPck: ["certificates", "Wrong certificate."],
  PckRootNotIntel: ["certificates", "The root isn't Intel's."],
  PckCertificateExpired: ["certificates", "A certificate has expired."],
};
function explain(e: Error, bytes: Uint8Array, flipped: number | null): Result {
  const code = e instanceof LathraError ? e.code : "";
  if (WHY[code]) return { ok: false, part: WHY[code][0], why: WHY[code][1], raw: e.message };
  // the host's P-256 check traps without naming the signature, so point at the byte that changed
  if (/crypto/i.test(e.message)) return { ok: false, part: flipped === null ? null : layout(bytes)(flipped), why: "A signature doesn't match.", raw: e.message };
  if (/^(Quote|quote|not a TDX|unsupported)/.test(code || e.message)) return { ok: false, part: null, why: "Not a TDX quote.", raw: e.message };
  return { ok: false, part: null, why: "Stellar did not answer.", raw: e.message };
}

export function VerifyPage() {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [sample, setSample] = useState(true);
  const [flipped, setFlipped] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [own, setOwn] = useState(false);
  const [badHex, setBadHex] = useState(false);
  const [sheet, setSheet] = useState(false);
  const run = useRef(0);

  const load = async () => {
    setBytes(new Uint8Array(await (await fetch("/samples/tdx_quote_v4.bin")).arrayBuffer()));
    setSample(true); setFlipped(null); setRes(null); setOwn(false);
  };
  useEffect(() => void load(), []);

  async function check(b: Uint8Array, flip: number | null = null) {
    const id = ++run.current;
    setBusy(true); setRes(null); setSheet(false);
    let next: Result;
    try {
      const att = await (await readHub()).checkAttestation(b);
      next = { ok: true, att, info: parseTdxQuote(b) };
    } catch (e) {
      next = explain(e as Error, b, flip);
    }
    if (id !== run.current) return;
    setRes(next);
    setBusy(false);
  }
  function flip(at: number) {
    const b = bytes!.slice();
    if (flipped !== null) b[flipped] ^= 1;
    if (flipped === at) return setBytes(b), setFlipped(null), setRes(null);
    b[at] ^= 1;
    setBytes(b); setFlipped(at);
    void check(b, at);
  }
  function take(b: Uint8Array) {
    setBytes(b); setSample(false); setFlipped(null); setOwn(false);
    void check(b);
  }
  const intact = flipped === null;
  const loose = res?.ok && !intact; // the byte sits where no signature looks
  const say = own ? (badHex ? "That is not hex" : "Your quote") : busy ? "Checking" : !res ? "Is this machine real?" : res.ok ? (loose ? "Still passes" : "Real") : res.why === "Stellar did not answer." ? "No answer" : "Refused";

  return (
    <main className="vf" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void f.arrayBuffer().then((b) => take(new Uint8Array(b))); }}>
      <h1 className="sr">Verify a quote</h1>
      <div className={`vf-frame ${busy ? "" : !res ? "" : res.ok ? "ok" : "no"}`}>
        {own ? <Own take={take} bad={badHex} setBad={setBadHex} /> : bytes && <QuotePlate bytes={bytes} busy={busy} bad={res && !res.ok ? res.part : null} flipped={flipped} onFlip={flip} />}
        <i /><i /><i /><i />
      </div>
      <div className="vf-key" aria-hidden={own}>
        {!own && (Object.entries(PARTS) as [Part, string][]).map(([k, label]) => <span key={k} className={`k-${k}`}>{label}</span>)}
        {sample && !own && <span className="c4 end">Intel sample</span>}
      </div>
      <div className="vf-dock">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={say} className="vf-say" role="status" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.26, ease: EASE }}>
            <p>{say}</p>
            {res && !res.ok && <span>{res.why}</span>}
            {loose && <span>Nobody signs that byte.</span>}
          </motion.div>
        </AnimatePresence>
        <div className="row4">
          {own ? <Btn className="btn4 xl" onClick={() => setOwn(false)}>Back</Btn> : (
            <>
              {!res && <Btn className="btn4 hot xl" disabled={busy || !bytes} onClick={() => void check(bytes!, flipped)}>Ask the contract</Btn>}
              {res?.ok && intact && <Btn className="btn4 hot xl" onClick={() => flip(48 + 136)}>Break one bit</Btn>}
              {res && !res.ok && intact && <Btn className="btn4 hot xl" onClick={() => void check(bytes!)}>Try again</Btn>}
              {res && !intact && <Btn className="btn4 hot xl" onClick={() => flip(flipped)}>Repair it</Btn>}
              {res && <Btn className="btn4 xl" onClick={() => setSheet(true)}>Details</Btn>}
              {!res && <Btn className="btn4 xl" disabled={busy} onClick={() => setOwn(true)}>Use your own</Btn>}
              {res && !sample && <Btn className="btn4 xl" onClick={() => void load()}>Intel sample</Btn>}
            </>
          )}
        </div>
      </div>
      <AnimatePresence>
        {sheet && res && <AttestationSheet key="s" att={res.ok ? res.att : null} error={res.ok ? undefined : res.raw} simulated sample={sample} hex={bytes ? hexOf(bytes) : undefined} close={() => setSheet(false)} />}
      </AnimatePresence>
    </main>
  );
}

function Own({ take, bad, setBad }: { take: (b: Uint8Array) => void; bad: boolean; setBad: (b: boolean) => void }) {
  useEffect(() => () => setBad(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [hex, setHex] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const go = () => {
    try {
      take(bytesOf(hex));
    } catch {
      setBad(true);
    }
  };
  return (
    <div className="own4">
      <textarea aria-label="Quote as hex" aria-invalid={bad} spellCheck={false} placeholder="Paste hex, or drop a file" value={hex} onChange={(e) => { setHex(e.target.value); setBad(false); }} />
      <div className="row4">
        <Btn className="btn4 white" disabled={!hex.trim()} onClick={go}>Check it</Btn>
        <Btn className="btn4" onClick={() => file.current?.click()}>Choose a file</Btn>
      </div>
      <input ref={file} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.arrayBuffer().then((b) => take(new Uint8Array(b))); }} />
    </div>
  );
}
