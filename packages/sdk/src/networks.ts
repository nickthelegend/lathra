/** Lathra deployments. The source of truth is deployments/testnet.json. */
export interface LathraNetwork {
  name: string;
  rpcUrl: string;
  passphrase: string;
  explorer: string;
  friendbot?: string;
  /** the attested SessionHub: signing keys need an Intel-signed TDX quote */
  sessionHub: string;
  /** the UNATTESTED practice SessionHub, a separate contract (same escrow, anyone's key) */
  practiceHub: string;
  beacon: string;
  nativeToken: string;
  /** USDC Stellar Asset Contract: the perps margin token */
  usdcToken: string;
  /** SEP-40 price feed for the perps mark price (Reflector) */
  oracle: string;
  /** an existing account used as the source of read-only simulations */
  readAccount: string;
}

export const TESTNET: LathraNetwork = {
  name: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  explorer: "https://stellar.expert/explorer/testnet",
  friendbot: "https://friendbot.stellar.org",
  sessionHub: "CD4S2EKGYAQUXAQJ5SAS64D22X5AQ5C4QK3WNA4GMRAHLK5XVKI5GJNN",
  practiceHub: "CDVXL6JESPEO45DKLDC2QG2DVDCML5KQJL7VYNTUK7RKLUEUKP44MSCC",
  beacon: "CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G",
  nativeToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdcToken: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  oracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  readAccount: "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS",
};

/** The same network with the unattested practice hub in place of the attested one. */
export const practiceNet = (n: LathraNetwork): LathraNetwork => ({ ...n, sessionHub: n.practiceHub });

export const txUrl = (n: LathraNetwork, hash: string) => `${n.explorer}/tx/${hash}`;
export const contractUrl = (n: LathraNetwork, id: string) => `${n.explorer}/contract/${id}`;
export const accountUrl = (n: LathraNetwork, id: string) => `${n.explorer}/account/${id}`;
