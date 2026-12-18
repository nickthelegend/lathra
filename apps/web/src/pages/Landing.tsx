import { Link } from "react-router-dom";
import { Art } from "../components/Art";
import { Ext, Tray } from "../components/Ui";
import { BeaconOrbit, BentoCell, Eyebrow, PillCta, ProofMeter, ProofTerminal, Reveal, SectionHead, StatTicker, StepRail, Trace, TxMarquee } from "../components/Kit";
import { NET, RUNS, readBeacon, readHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { short } from "../lib/format";
import { Reveal as RowIn } from "../motion/kit";

const QUOTE_TX = RUNS.find((r) => r.label.startsWith("verify_quote"));
const REFUND_TX = RUNS.find((r) => /^refund #\d+: no attested settle before the timeout; 5 USDC/.test(r.label));
const PQ_TX = RUNS.find((r) => r.label.startsWith("check_hybrid_signature"));
const MARK_TX = RUNS.find((r) => r.label.startsWith("verify_mark"));
const REVEAL_TX = RUNS.find((r) => r.label.startsWith("beacon.reveal"));
const SUBMIT_TX = RUNS.find((r) => /beacon\.submit/.test(r.label));
const tx = (h: string) => txUrl(NET, h);

/** Measured on testnet (README "Proof transactions", TESTING.md "On-chain costs"). */
const LIMIT = 400_000_000;
const COSTS = [
  { label: "verify_quote", what: "Intel TDX v4 quote, full DCAP chain (SAMPLE quote)", instr: 20_412_952, fee: "5,380,333 stroops", tx: "7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7" },
  { label: "check_hybrid_signature", what: "ed25519 + ML-DSA-65 over one digest", instr: 4_274_648, fee: "14,623 stroops", tx: "8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf" },
  { label: "verify_mark", what: "cross-contract read of Reflector XLM/USD", instr: 1_585_576, fee: "2,517 stroops", tx: "3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90" },
];

const SNIPPET_VERIFY = `import { SessionHub, TESTNET } from "@lathra/sdk";

const hub = await SessionHub.connect(TESTNET);     // read-only
const att = await hub.checkAttestation(quoteBytes); // on-chain DCAP verifier, by simulation
att.measurement;  // sha256(MRTD ‖ RTMR0..3), the allowlist key
att.reportData;   // binds the ed25519 + ML-DSA-65 keys
await hub.isMeasurementAllowed(att.measurement);`;

const SNIPPET_SETTLE = `const hub = await SessionHub.connect(TESTNET, signer);

const { result: id } = await hub.openSession(signer.publicKey, {
  enclave, token: TESTNET.usdcToken, players: [alice, bob],
  stake: 50_000_000n,                       // 5 USDC each
  beaconRound, seedCommitment, timeoutSecs,
  oracle: { contract: TESTNET.oracle, asset: "XLM" },
});
await hub.deposit(id, signer.publicKey);

// the enclave's hybrid-signed result; the contract checks both halves
await hub.settle({ id, payouts, stateRoot, nonce, deadline, mark, signature, pqSignature });`;

function useLive() {
  return useAsync(async () => {
    const [hub, beacon] = await Promise.all([readHub(), readBeacon()]);
    const [sessions, latest] = await Promise.all([hub.sessionCount(), beacon.latest()]);
    return { sessions: Number(sessions), latest: latest.toString() };
  });
}

function Hero({ live }: { live: ReturnType<typeof useLive> }) {
  return (
    <section className="hero">
      <div className="stage">
        <div className="stage-word" aria-hidden="true">LATHRA</div>
        <img
          className="stage-art"
          src="/art/hero.webp"
          width={1536}
          height={1024}
          alt="A black-glass enclave chip with a glowing pink core: scrambled light enters one side and leaves the other as straight beams"
          fetchPriority="high"
          decoding="async"
        />
        <div className="stage-copy">
          <span className="kicker"><img src="/art/mark-512.png" width={18} height={18} alt="" /> Stellar testnet · Protocol 30</span>
          <h1>
            Post-quantum private sessions for <em>Stellar</em>.
          </h1>
          <p className="lede">
            Deposit USDC once on Soroban. Perps orders are sealed to an Intel TDX enclave and matched there, unseen. The
            contract checks the enclave's attestation, its ed25519 <b>and</b> ML-DSA-65 signatures and the oracle price, then
            settles everyone in one transaction.
          </p>
          <div className="ctas">
            <PillCta to="/trade" primary>Trade XLM-PERP privately</PillCta>
            <PillCta to="/docs/sdk">Start building</PillCta>
          </div>
        </div>
        <div className="beam" aria-hidden="true" />
      </div>
      <div className="wrap hero-stats">
        <StatTicker
          stats={[
            { label: "Sessions opened on SessionHub v2", value: live.data?.sessions, loading: live.loading, error: !!live.error, live: true },
            { label: "Latest drand round verified on chain", value: live.data ? Number(live.data.latest) : undefined, loading: live.loading, error: !!live.error, live: true },
            { label: "of a tx budget to verify a TDX quote", value: "5.1", unit: "%", note: QUOTE_TX?.tx && <a href={tx(QUOTE_TX.tx)} target="_blank" rel="noreferrer" className="mono">20,412,952 / 400M ↗</a> },
            { label: "testnet txs recorded by this repo", value: RUNS.length, note: <Link to="/explorer" className="mono">see them all</Link> },
          ]}
        />
      </div>
      <TxMarquee runs={RUNS} txUrl={tx} />
    </section>
  );
}

function Rails({ live }: { live: ReturnType<typeof useLive> }) {
  return (
    <section className="section">
      <div className="wrap">
        <SectionHead
          eyebrow="Four rails"
          title={<>Each rail checked where it <em>can</em> be checked.</>}
          lede="Private sessions built on Soroban's own host functions: P-256 for Intel's quote, BLS12-381 for drand, ed25519 and Protocol 30's ML-DSA for settlement."
        />
        <div className="bento">
          <BentoCell n="01" title="TEE sessions" chip={<span className="chip ok">live</span>} art="/art/enclave-chip.png" artAlt="Pink-chrome enclave chip" className="span-2">
            <p>
              <code>register_enclave</code> parses a TDX DCAP quote and verifies, on chain, the quote signature, the QE report,
              the PCK chain up to the pinned Intel SGX Root CA, the measurement allowlist, and that report_data binds both the
              ed25519 and the ML-DSA-65 key.
            </p>
            <dl className="facts">
              <div><dt>Quote check</dt><dd>20.4M instr</dd></div>
              <div><dt>Hybrid signature check</dt><dd>3.85M instr</dd></div>
              <div><dt>Mark price</dt><dd>Reflector, re-read at settle</dd></div>
            </dl>
          </BentoCell>
          <BentoCell n="02" title="Post-quantum signatures" chip={<span className="chip ok">live</span>} art="/art/pq-seal.png" artAlt="Pink-chrome seal with a lattice face" delay={80}>
            <p>
              Every settlement and checkpoint carries an ed25519 <b>and</b> an ML-DSA-65 (FIPS 204) signature over the same
              digest. SessionHub checks both with <code>ml_dsa_65_verify</code>; a forger has to break both.
            </p>
            <dl className="facts">
              <div><dt>Signature</dt><dd>3,309 bytes</dd></div>
              <div><dt>On testnet</dt><dd>4.27M instr</dd></div>
            </dl>
          </BentoCell>
          <BentoCell n="03" title="Beacon randomness" chip={<span className="chip ok">live</span>} delay={40}>
            <div className="bento-orbit">
              <BeaconOrbit round={live.data?.latest} loading={live.loading} error={!!live.error} size={188} caption="read from the beacon contract" />
            </div>
            <p>
              drand quicknet rounds are checked with a BLS12-381 pairing in the beacon contract. A verified round fixes the
              fill order of each batch; this is beacon randomness, not a VRF.
            </p>
          </BentoCell>
          <BentoCell n="04" title="FHE rail" chip={<span className="chip warn">experimental</span>} art="/art/fhe.png" artAlt="Glass cube holding a pink lattice: encrypted state" className="span-2" delay={120}>
            <p>
              Inside the enclave every position, cost basis and margin is a tfhe-rs <code>FheInt64</code> ciphertext. Fills,
              funding, margin and liquidation checks run homomorphically; only yes/no answers are decrypted. The contract cannot
              check this maths, so its trust equals the TEE's.
            </p>
            <dl className="facts">
              <div><dt>Margin check</dt><dd>10.1 s (M4)</dd></div>
              <div><dt>2-trader batch</dt><dd>54.4 s (M4)</dd></div>
              <div><dt>Trust</dt><dd>same as the TEE</dd></div>
            </dl>
          </BentoCell>
        </div>
      </div>
    </section>
  );
}

function Proof() {
  return (
    <section className="section sheet">
      <div className="wrap proof">
        <Reveal className="proof-copy">
          <Eyebrow>Proof, not promises</Eyebrow>
          <h2>Every settle carries proof the contract checks itself.</h2>
          <p className="muted">
            Bars are each call's instruction count next to the largest one; the percentage is its share of Soroban's
            400,000,000-instruction transaction limit. Each one was measured in a real testnet transaction.
          </p>
          <div className="meters">
            {COSTS.map((c) => (
              <ProofMeter
                key={c.label}
                label={<><code>{c.label}</code> <span className="dim">{c.what}</span></>}
                value={c.instr}
                max={COSTS[0].instr}
                right={`${(c.instr / 1e6).toFixed(2)}M · ${((c.instr / LIMIT) * 100).toFixed(2)}%`}
                sub={<a href={tx(c.tx)} target="_blank" rel="noreferrer" className="mono">fee {c.fee} · tx {short(c.tx, 8, 6)} ↗</a>}
              />
            ))}
          </div>
        </Reveal>
        <Reveal className="proof-term" delay={120}>
          <img className="term-glyph float" src="/art/ui/terminal-glyph.webp" width={120} height={120} alt="" aria-hidden="true" loading="lazy" decoding="async" />
          <ProofTerminal
            tabs={[
              { name: "verify.ts", code: SNIPPET_VERIFY },
              { name: "settle.ts", code: SNIPPET_SETTLE },
            ]}
            foot={<span>From <Link to="/docs/sdk">docs/SDK.md</Link>. Reads are simulations: no fee, no signer.</span>}
          />
        </Reveal>
      </div>
    </section>
  );
}

function Flow() {
  return (
    <section className="section">
      <div className="wrap">
        <SectionHead
          eyebrow="How a market runs"
          title="One deposit. Sealed orders. One settle."
          lede="Only the first two steps and the last touch the chain. Orders, fills and positions never leave the enclave in the clear."
        />
        <StepRail
          steps={[
            { title: "Open a market", art: "/art/ui/step-open.webp", artAlt: "A small stage switching on", body: "Traders, USDC margin, the enclave key, a future drand round and the Reflector XLM/USD feed for the mark.", where: <span className="chip hot">on chain</span> },
            { title: "Deposit margin", art: "/art/ui/step-deposit.webp", artAlt: "A coin sliding into a vault", body: "Each trader moves USDC into SessionHub through its SAC. The timeout starts now.", where: <span className="chip hot">on chain</span> },
            { title: "Sealed orders, batch clearing", art: "/art/ui/step-batch.webp", artAlt: "An hourglass of pink cubes", body: "Long or short up to 10x. Orders are encrypted to the enclave; each batch clears at one price against the oracle.", where: <span className="chip ok">in the enclave</span> },
            { title: "Settle, or refund", art: "/art/ui/step-settle.webp", artAlt: "Two halves of a seal pressed together", body: "The contract pays PnL only on a result with both signatures and the exact oracle price. After the timeout, anyone can refund.", where: <span className="chip hot">on chain</span> },
          ]}
        />
      </div>
    </section>
  );
}

function Status() {
  const rows: { piece: string; status: "live" | "sample" | "blocked"; tx?: string | null; note?: string }[] = [
    { piece: "drand rounds verified by pairing check in the beacon contract", status: "live", tx: SUBMIT_TX?.tx },
    { piece: "Commit to a future round, reveal from the verified signature", status: "live", tx: REVEAL_TX?.tx },
    { piece: "TDX quote verified in Soroban (Intel's sample quote from dcap-qvl, not our enclave)", status: "sample", tx: QUOTE_TX?.tx },
    { piece: "ed25519 + ML-DSA-65 hybrid signature verified in a transaction (CAP-87)", status: "live", tx: PQ_TX?.tx },
    { piece: "Mark price checked against Reflector XLM/USD by SessionHub", status: "live", tx: MARK_TX?.tx },
    { piece: "USDC margin session open → deposit → refund after the timeout", status: "live", tx: REFUND_TX?.tx },
    { piece: "Our sequencer's own enclave registered; a perps market settled by its hybrid signature", status: "blocked", note: "Needs a Phala Cloud account to run the TDX CVM" },
  ];
  return (
    <section className="section">
      <div className="wrap">
        <SectionHead
          eyebrow="Status on Stellar testnet"
          title="What runs today, and what does not yet."
          lede="Every live row links to a testnet transaction you can check yourself. Nothing here fakes the enclave."
          end={<Art name="attest" alt="Shield with a check: verified on chain" size={88} />}
        />
        <Reveal>
          <Tray title="Status" count={`${rows.filter((r) => r.status === "live").length} live`} flush className="status-list">
            <div className="table-scroll">
              <table className="t">
                <thead>
                  <tr><th>Piece</th><th>Status</th><th>Proof</th></tr>
                </thead>
                <tbody>
                  {rows.map((r, ri) => (
                    <RowIn as="tr" i={ri} key={r.piece}>
                      <td>{r.piece}</td>
                      <td><span className={`chip ${r.status === "live" ? "ok" : r.status === "sample" ? "warn" : "bad"}`}>{r.status}</span></td>
                      <td>{r.tx ? <Ext href={tx(r.tx)}><span className="mono">{short(r.tx)}</span></Ext> : <span className="muted wrap-cell">{r.note}</span>}</td>
                    </RowIn>
                  ))}
                </tbody>
              </table>
            </div>
          </Tray>
        </Reveal>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section className="section">
      <div className="wrap">
        <Reveal className="cta-band">
          <div className="cta-copy">
            <Eyebrow>Build with Lathra</Eyebrow>
            <h2>Build a private session on Stellar.</h2>
            <p>
              One SDK for the hub, the beacon, hybrid signatures, the oracle and sealed orders. The private XLM-PERP market is
              the showcase; the same escrow fits auctions, games and any flow that should stay unseen until it settles.
            </p>
            <div className="ctas">
              <PillCta to="/docs/sdk" primary>Read the SDK docs</PillCta>
              <PillCta to="/explorer">Open the explorer</PillCta>
            </div>
          </div>
          <Art name="perps" alt="Pink candles behind a privacy veil" size={260} className="cta-art" />
        </Reveal>
      </div>
    </section>
  );
}

export function Landing() {
  const live = useLive();
  return (
    <main>
      <Hero live={live} />
      <Rails live={live} />
      <Trace />
      <Proof />
      <Flow />
      <Status />
      <Closing />
    </main>
  );
}
