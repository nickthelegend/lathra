/** Lathra deployments. The source of truth is deployments/testnet.json. */
export interface LathraNetwork {
  name: string;
  rpcUrl: string;
  passphrase: string;
  explorer: string;
  friendbot?: string;
  sessionHub: string;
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
  sessionHub: "CDX2GDVRSAHUEGG5XHD5IKSEVFMILJOYNZ32PCO7FJQ5BPDN6S5UZBIF",
  beacon: "CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7",
  nativeToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  usdcToken: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  oracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  readAccount: "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS",
};

export const txUrl = (n: LathraNetwork, hash: string) => `${n.explorer}/tx/${hash}`;
export const contractUrl = (n: LathraNetwork, id: string) => `${n.explorer}/contract/${id}`;
export const accountUrl = (n: LathraNetwork, id: string) => `${n.explorer}/account/${id}`;
