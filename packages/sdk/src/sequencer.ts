/**
 * Client for the Lathra sequencer (the TEE side). Moves go over a WebSocket
 * after an ed25519 challenge signed with the player's Stellar key; the
 * sequencer sends each player only their own dice.
 */
export const SETUP_REQUIRED = "Setup required: no TDX quote (run on Phala Cloud TDX)";

export interface SequencerStatus {
  ready: boolean;
  reason?: string;
  enclaveKey?: string;
  measurement?: string;
  quoteHash?: string;
  registered?: boolean;
  hub: string;
  beacon: string;
  network: string;
  token: string;
}

export interface NewGame {
  gameId: string;
  enclaveKey: string;
  seedCommitment: string;
  beaconRound: number;
  hub: string;
  token: string;
  stake: string;
  players: [string, string];
  timeoutSecs: number;
}

export interface Bid {
  player: number;
  quantity: number;
  face: number;
}

export interface HandResult {
  hand: number;
  bidder: number;
  challenger: number;
  quantity: number;
  face: number;
  count: number;
  holds: boolean;
  winner: number;
  fhe_ms: number;
  dice_ct_digests: [string[], string[]];
}

export interface Settlement {
  sessionId: number;
  payouts: string[];
  stateRoot: string;
  nonce: number;
  deadline: number;
  beaconRound: number;
  randomness: string;
  digest: string;
  signature: string;
  enclaveKey: string;
}

export interface GameState {
  gameId: string;
  sessionId: number | null;
  players: [string, string];
  stake: string;
  beaconRound: number;
  deposited: [boolean, boolean];
  phase: "awaiting-session" | "awaiting-deposits" | "awaiting-beacon" | "bidding" | "finished" | "closed";
  error: string | null;
  hand: number;
  hands: number;
  turn: number;
  bids: Bid[];
  results: HandResult[];
  chipCiphertextDigests: [string, string] | null;
  finalChips: [number, number] | null;
  settlement: Settlement | null;
}

export type ServerMsg =
  | { type: "challenge"; nonce: string }
  | { type: "welcome"; you: 0 | 1; state: GameState }
  | { type: "state"; state: GameState }
  | { type: "your-dice"; hand: number; dice: number[] }
  | { type: "bid"; bid: Bid; state: GameState }
  | { type: "resolving"; by: number }
  | { type: "reveal"; result: HandResult; state: GameState }
  | { type: "error"; message: string };

export class SequencerError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly setupRequired = false,
  ) {
    super(message);
  }
}

/** The message a player signs to join a game's socket. */
export const authMessage = (gameId: string, nonce: string) => `lathra-ws-auth:${gameId}:${nonce}`;

export class SequencerClient {
  constructor(readonly url: string) {}

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.url.replace(/\/$/, "") + path, {
        ...init,
        headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      });
    } catch (e) {
      throw new SequencerError(`sequencer unreachable at ${this.url}: ${(e as Error).message}`, 0);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new SequencerError(String(body.error ?? res.statusText), res.status, body.setupRequired === true);
    }
    return body as T;
  }

  status() {
    return this.call<SequencerStatus>("/status");
  }
  attestation() {
    return this.call<{ quote: string; eventLog: string; sessionKey: string; reportData: string; measurement: string; quoteHash: string }>(
      "/attestation",
    );
  }
  createGame(creator: string, opponent: string, stake: bigint) {
    return this.call<NewGame>("/games", { method: "POST", body: JSON.stringify({ creator, opponent, stake: stake.toString() }) });
  }
  bindSession(gameId: string, sessionId: bigint | number) {
    return this.call<{ ok: true }>(`/games/${gameId}/session`, {
      method: "POST",
      body: JSON.stringify({ sessionId: Number(sessionId) }),
    });
  }
  game(gameId: string) {
    return this.call<GameState>(`/games/${gameId}`);
  }

  /**
   * Opens the game socket. `sign` returns a hex ed25519 signature of the
   * message bytes (a burner Keypair) or of its SEP-53 digest (a wallet).
   */
  connect(
    gameId: string,
    address: string,
    sign: (message: string) => Promise<string> | string,
    onMessage: (m: ServerMsg) => void,
  ): { bid: (quantity: number, face: number) => void; liar: () => void; close: () => void } {
    const ws = new WebSocket(this.url.replace(/^http/, "ws").replace(/\/$/, "") + `/games/${gameId}/ws`);
    ws.onmessage = async (ev) => {
      const m = JSON.parse(String(ev.data)) as ServerMsg;
      if (m.type === "challenge") {
        const signature = await sign(authMessage(gameId, m.nonce));
        ws.send(JSON.stringify({ type: "auth", address, signature }));
        return;
      }
      onMessage(m);
    };
    ws.onclose = () => onMessage({ type: "error", message: "connection to the sequencer closed" });
    const send = (o: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(o));
    return {
      bid: (quantity, face) => send({ type: "bid", quantity, face }),
      liar: () => send({ type: "liar" }),
      close: () => ws.close(),
    };
  }
}
