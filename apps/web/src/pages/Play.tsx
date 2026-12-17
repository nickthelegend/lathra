import { useEffect, useMemo, useRef, useState } from "react";
import { Buffer } from "buffer";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Keypair } from "@stellar/stellar-sdk";
import {
  SessionHub,
  SequencerClient,
  SequencerError,
  friendbot,
  keypairSigner,
  type GameState,
  type HandResult,
  type ServerMsg,
} from "@lathra/sdk";
import { Cup, Die } from "../components/Art";
import { ErrorState, Ext, Loading, SetupRequired, Tray } from "../components/Ui";
import { NET, SEQUENCER_URL, accountUrl, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { short, xlm } from "../lib/format";

const seq = new SequencerClient(SEQUENCER_URL);

/** A testnet burner key kept in this browser only (two browsers = two players). */
function useBurner() {
  const [kp] = useState(() => {
    const saved = localStorage.getItem("lathra.burner");
    if (saved) return Keypair.fromSecret(saved);
    const k = Keypair.random();
    localStorage.setItem("lathra.burner", k.secret());
    return k;
  });
  return kp;
}

function Rules() {
  return (
    <Tray title="How Liar's Dice plays here">
      <ol className="muted" style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 8, fontSize: 15 }}>
        <li>Two players, five dice each, three chips each. Each hand, both cups are shaken by the enclave from a drand round that was named before it existed.</li>
        <li>You see only your own cup. Bid a quantity and a face ("four 5s"), counted over both cups. Ones are wild unless the bid is on ones.</li>
        <li>Raise the bid, or call "Liar". The enclave counts the matching dice on encrypted values (tfhe-rs) and reveals only the count and who was right.</li>
        <li>The loser of each hand pays one chip. After three hands the pot is split by the chips, and the enclave signs that result. One settle transaction pays both players.</li>
      </ol>
    </Tray>
  );
}

function Unavailable({ reason, unreachable }: { reason: string; unreachable?: boolean }) {
  return (
    <Tray title="Sequencer" end={<span className="chip warn">{unreachable ? "unreachable" : "not attested"}</span>} foot={<span className="mono">{SEQUENCER_URL}</span>}>
      <SetupRequired title={unreachable ? "No sequencer is reachable" : "The sequencer has no TDX quote"}>
        <p className="mono" style={{ margin: 0, color: "var(--ink)" }}>{reason}</p>
        <p style={{ margin: 0 }}>
          Games run only inside an attested Intel TDX enclave, and the sequencer refuses to start a session anywhere else.
          There is no mock enclave and no dev mode, so the game cannot be played until the sequencer runs on Phala Cloud.
        </p>
        <p style={{ margin: 0 }}>
          Needed: a Phala Cloud account and API key, one TDX CVM running <code>deploy/phala/docker-compose.yml</code>, then
          <code>allow_measurement</code> and <code>register_enclave</code> on SessionHub. The rest of Lathra (beacon, quote
          verifier, sessions, refunds) is live: see the <Link to="/explorer" style={{ color: "#ff9a7a" }}>explorer</Link>.
        </p>
      </SetupRequired>
    </Tray>
  );
}

function Lobby({ kp }: { kp: Keypair }) {
  const nav = useNavigate();
  const [opponent, setOpponent] = useState("");
  const [stake, setStake] = useState("1");
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function start() {
    setErr(null);
    try {
      const stroops = BigInt(Math.round(Number(stake) * 1e7));
      if (stroops <= 0n) throw new Error("stake must be more than 0 XLM");
      setStep("Funding your burner with friendbot…");
      await friendbot(NET, kp.publicKey());
      setStep("Asking the enclave for a game…");
      const g = await seq.createGame(kp.publicKey(), opponent.trim(), stroops);
      setStep("Opening the session on SessionHub…");
      const hub = await SessionHub.connect(NET, keypairSigner(kp, NET.passphrase));
      const opened = await hub.openSession(kp.publicKey(), {
        enclave: g.enclaveKey,
        token: g.token,
        players: g.players,
        stake: stroops,
        beaconRound: BigInt(g.beaconRound),
        seedCommitment: g.seedCommitment,
        timeoutSecs: g.timeoutSecs,
      });
      await seq.bindSession(g.gameId, opened.result);
      setStep("Depositing your stake…");
      await hub.deposit(opened.result, kp.publicKey());
      nav(`/play/${g.gameId}`);
    } catch (e) {
      setErr((e as Error).message);
      setStep(null);
    }
  }
  return (
    <Tray title="New game" foot={<span>Share the game link with your opponent once it opens.</span>}>
      <div style={{ display: "grid", gap: 14 }}>
        <label className="burner">
          <span className="label">You (burner key in this browser)</span>
          <a className="mono" href={accountUrl(NET, kp.publicKey())} target="_blank" rel="noreferrer" style={{ overflowWrap: "anywhere" }}>{kp.publicKey()}</a>
        </label>
        <label className="burner">
          <span className="label">Opponent's address (their burner, from their browser)</span>
          <input className="mono" value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder="G…" style={inputStyle} />
        </label>
        <label className="burner">
          <span className="label">Stake per player (testnet XLM)</span>
          <input className="mono" inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} style={{ ...inputStyle, maxWidth: 160 }} />
        </label>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn primary" disabled={!!step || !opponent.trim().startsWith("G")} onClick={start}>Open session and deposit</button>
          {step && <span className="muted" role="status">{step}</span>}
        </div>
        {err && <div className="banner bad" role="alert"><div className="ico">✕</div><div><h4>Could not start</h4><p className="mono" style={{ fontSize: 13 }}>{err}</p></div></div>}
      </div>
    </Tray>
  );
}

const inputStyle = { width: "100%", minHeight: 44, background: "#0c0a0e", color: "var(--ink)", border: "1px solid var(--line-2)", borderRadius: 10, padding: "0 12px", fontSize: 14 } as const;

function Game({ kp, gameId }: { kp: Keypair; gameId: string }) {
  const [state, setState] = useState<GameState | null>(null);
  const [you, setYou] = useState<0 | 1 | null>(null);
  const [dice, setDice] = useState<number[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [last, setLast] = useState<HandResult | null>(null);
  const [qty, setQty] = useState(1);
  const [face, setFace] = useState(2);
  const [settleTx, setSettleTx] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const conn = useRef<ReturnType<SequencerClient["connect"]> | null>(null);
  const initial = useAsync(() => seq.game(gameId), [gameId]);

  useEffect(() => {
    const c = seq.connect(gameId, kp.publicKey(), (m) => Buffer.from(kp.sign(Buffer.from(m, "utf8"))).toString("hex"), (m: ServerMsg) => {
      switch (m.type) {
        case "welcome": setYou(m.you); setState(m.state); break;
        case "state": case "bid": setState(m.state); break;
        case "your-dice": setDice(m.dice); break;
        case "resolving": setResolving(true); break;
        case "reveal": setResolving(false); setLast(m.result); setState(m.state); break;
        case "error": setMsg(m.message); break;
      }
    });
    conn.current = c;
    return () => c.close();
  }, [gameId, kp]);

  const top = state?.bids.at(-1);
  useEffect(() => {
    if (top) { setQty(top.quantity + (top.face === 6 ? 1 : 0)); setFace(top.face === 6 ? 1 : top.face + 1); }
  }, [top?.quantity, top?.face]);

  if (initial.loading && !state) return <Loading rows={4} />;
  if (initial.error && !state) return <ErrorState error={initial.error} retry={initial.reload} />;
  const g = state ?? initial.data!;
  const me = you ?? (g.players.indexOf(kp.publicKey()) as 0 | 1 | -1);
  const isPlayer = me === 0 || me === 1;
  const myTurn = isPlayer && g.turn === me && g.phase === "bidding";

  async function deposit() {
    setBusy("Depositing…");
    try {
      await friendbot(NET, kp.publicKey());
      const hub = await SessionHub.connect(NET, keypairSigner(kp, NET.passphrase));
      await hub.deposit(BigInt(g.sessionId!), kp.publicKey());
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(null); }
  }
  async function settle() {
    const s = g.settlement!;
    setBusy("Settling on chain…");
    try {
      const hub = await SessionHub.connect(NET, keypairSigner(kp, NET.passphrase));
      const r = await hub.settle({ id: BigInt(s.sessionId), payouts: s.payouts.map(BigInt), stateRoot: s.stateRoot, nonce: BigInt(s.nonce), deadline: BigInt(s.deadline), signature: s.signature });
      setSettleTx(r.txHash);
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(null); }
  }

  const opp = isPlayer ? (1 - me) as 0 | 1 : 1;
  return (
    <div className="stack">
      <Tray
        title={`Game ${gameId}`}
        count={g.sessionId != null ? `session #${g.sessionId}` : undefined}
        end={<span className="chip hot">{g.phase.replace("-", " ")}</span>}
        foot={<span>Hand {Math.min(g.hand + 1, g.hands)} of {g.hands} · pot {xlm(BigInt(g.stake) * 2n)} XLM</span>}
        footEnd={<button className="btn small" onClick={() => navigator.clipboard?.writeText(location.href)}>Copy game link</button>}
      >
        <div className="table-felt">
          <div className="seat">
            <span className="who">OPPONENT · {short(g.players[opp], 4, 4)}{g.finalChips ? ` · ${g.finalChips[opp]} chips` : ""}</span>
            <Cup size={64} label="opponent's cup, closed" />
            <div className="dice-row">{[0, 1, 2, 3, 4].map((i) => <Die key={i} face={0} />)}</div>
          </div>
          <div className="bid-now" aria-live="polite">
            {resolving ? <span className="muted">Counting encrypted dice in the enclave…</span> : top ? (
              <>
                <div className="label">{top.player === me ? "Your bid" : "Their bid"}</div>
                <div className="q">{top.quantity} × <span style={{ display: "inline-block", verticalAlign: "middle" }}><Die face={top.face} size={40} /></span></div>
              </>
            ) : g.phase === "bidding" ? <span className="muted">{myTurn ? "Open the bidding." : "Waiting for the first bid."}</span> : (
              <span className="muted">
                {g.phase === "awaiting-deposits" && `Waiting for deposits (${g.deposited.filter(Boolean).length}/2 on chain).`}
                {g.phase === "awaiting-beacon" && `Waiting for drand round ${g.beaconRound}.`}
                {g.phase === "awaiting-session" && "Waiting for the session to open."}
                {g.phase === "finished" && "Match over."}
                {g.phase === "closed" && (g.error ?? "Session closed.")}
              </span>
            )}
          </div>
          <div className="seat">
            <div className="dice-row">{(dice.length ? dice : [0, 0, 0, 0, 0]).map((d, i) => <Die key={i} face={d} hot={!!top && (d === top.face || (d === 1 && top.face !== 1))} />)}</div>
            <Cup size={64} lifted label="your cup, lifted for you only" />
            <span className="who">YOU · {short(kp.publicKey(), 4, 4)}{g.finalChips && isPlayer ? ` · ${g.finalChips[me]} chips` : ""}</span>
          </div>
        </div>

        {isPlayer && g.phase === "awaiting-deposits" && !g.deposited[me] && (
          <div style={{ marginTop: 14 }}><button className="btn primary" disabled={!!busy} onClick={deposit}>{busy ?? `Deposit ${xlm(g.stake)} XLM`}</button></div>
        )}

        {isPlayer && g.phase === "bidding" && (
          <div className="dock">
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <div className="stepper" aria-label="Quantity">
                <button onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Fewer">−</button>
                <output>{qty}</output>
                <button onClick={() => setQty((q) => Math.min(10, q + 1))} aria-label="More">+</button>
              </div>
              <div className="faces" role="group" aria-label="Face">
                {[1, 2, 3, 4, 5, 6].map((f) => (
                  <button key={f} aria-pressed={face === f} onClick={() => setFace(f)} aria-label={`face ${f}`}><Die face={f} size={34} /></button>
                ))}
              </div>
            </div>
            <button className="btn primary" disabled={!myTurn || resolving} onClick={() => conn.current?.bid(qty, face)}>Bid {qty} × {face}</button>
            <button className="btn" disabled={!myTurn || !top || resolving} onClick={() => conn.current?.liar()}>Liar!</button>
          </div>
        )}
        {msg && <p className="mono" role="alert" style={{ color: "var(--bad)", fontSize: 13, marginTop: 12 }}>{msg}</p>}
      </Tray>

      {(g.results.length > 0 || last) && (
        <Tray title="Hands" count={g.results.length} flush>
          <div className="table-scroll">
            <table className="t">
              <thead><tr><th>Hand</th><th>Bid</th><th className="num">Count</th><th>Verdict</th><th>Winner</th><th className="num">FHE time</th><th>Die ciphertext (sha256)</th></tr></thead>
              <tbody>
                {g.results.map((r) => (
                  <tr key={r.hand}>
                    <td className="mono">{r.hand + 1}</td>
                    <td className="mono">{r.quantity} × {r.face}</td>
                    <td className="num mono">{r.count}</td>
                    <td>{r.holds ? <span className="chip ok">bid held</span> : <span className="chip bad">liar caught</span>}</td>
                    <td>{r.winner === me ? "you" : "opponent"}</td>
                    <td className="num mono">{(r.fhe_ms / 1000).toFixed(2)} s</td>
                    <td className="mono">{short(r.dice_ct_digests[0][0], 8, 4)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Tray>
      )}

      {g.settlement && (
        <Tray title="Signed result" foot={<span>Digest {short(g.settlement.digest, 10, 6)} · enclave {short(g.settlement.enclaveKey, 6, 4)}</span>}>
          <div style={{ display: "grid", gap: 12 }}>
            <div className="mono" style={{ fontSize: 14 }}>
              Payouts: {g.settlement.payouts.map((p, i) => `${i === me ? "you" : "opponent"} ${xlm(p)} XLM`).join(" · ")}
            </div>
            {settleTx ? (
              <div className="banner ok"><div className="ico">✓</div><div><h4>SETTLED</h4><p><Ext href={txUrl(NET, settleTx)}>{short(settleTx, 10, 8)}</Ext></p></div></div>
            ) : (
              <button className="btn felt" disabled={!!busy} onClick={settle}>{busy ?? "Settle on chain"}</button>
            )}
          </div>
        </Tray>
      )}
    </div>
  );
}

export function Play() {
  const { gameId } = useParams();
  const kp = useBurner();
  const status = useAsync(() => seq.status());
  const content = useMemo(() => {
    if (status.loading) return <Tray title="Sequencer"><Loading /></Tray>;
    if (status.error) {
      const e = status.error as SequencerError;
      return <Unavailable reason={e.message} unreachable={e.status === 0} />;
    }
    if (!status.data?.ready) return <Unavailable reason={status.data?.reason ?? "not ready"} />;
    return gameId ? <Game kp={kp} gameId={gameId} /> : <Lobby kp={kp} />;
  }, [status.loading, status.error, status.data, gameId, kp]);

  return (
    <main className="wrap">
      <div className="page-head">
        <div>
          <h1>Liar's Dice</h1>
          <p>Heads-up, three hands, one deposit and one settle. Your opponent's dice never reach your browser or the chain.</p>
        </div>
        <div className="stamp">
          {status.data?.ready ? <><i /> enclave {short(status.data.enclaveKey ?? "", 6, 4)}</> : "sequencer · " + SEQUENCER_URL.replace(/^https?:\/\//, "")}
        </div>
      </div>
      <div className="stack">
        {content}
        <Rules />
      </div>
    </main>
  );
}
