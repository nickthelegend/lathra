/** Lathra deployments. The source of truth is deployments/testnet.json. */
export interface LathraNetwork {
  name: string;
  rpcUrl: string;
  passphrase: string;
  explorer: string;
  friendbot?: string;
  /** Horizon, for balances and the DEX. Testnet's when left out */
  horizon?: string;
  /** the attested SessionHub: signing keys need an Intel-signed TDX quote */
  sessionHub: string;
  /** the UNATTESTED practice SessionHub, a separate contract (same escrow, anyone's key) */
  practiceHub: string;
  beacon: string;
  openTender?: string;
  /** the auction that pays only on a proof */
  provenAuction?: string;
  /** random numbers with a proof */
  vrf?: string;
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
  sessionHub: "CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P",
  practiceHub: "CAVM2KO2QAR3K5WEQD6N37XHMTLAJ6TRQEEIIRBFMTQP3IVFWFUEGR3O",
  provenAuction: "CAWJJ6EO25FDX7ZRIK5IUJBPQSAUENZYNUXWO5JTHMJF27HZ3JXDUSJC",
  vrf: "CBV7DHOWDO4HT3JQXYZKRNPCESYMV3CDZAHZTXS76TQNKQGTF4ID66ZZ",
  beacon: "CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G",
  openTender: "CDE4YBJZBDHRTCQXB47L7EOAHTUGFEMUTIT4A2TGZMSFCVFIOIO3FNAR",
  nativeToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdcToken: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  oracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  readAccount: "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS",
};

/** Lathra's public server. Not attested: whoever runs it can read what the players send. */
export const PUBLIC_SERVER = "https://lathra-api.201-18-198-162.sslip.io";

/** The server when you name none: LATHRA_SERVER on your own computer, or else the public one. */
export const usualServer = (): string => (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LATHRA_SERVER || PUBLIC_SERVER;

/** The same network with the unattested practice hub in place of the attested one. */
export const practiceNet = (n: LathraNetwork): LathraNetwork => ({ ...n, sessionHub: n.practiceHub });

export const txUrl = (n: LathraNetwork, hash: string) => `${n.explorer}/tx/${hash}`;
export const contractUrl = (n: LathraNetwork, id: string) => `${n.explorer}/contract/${id}`;
export const accountUrl = (n: LathraNetwork, id: string) => `${n.explorer}/account/${id}`;
