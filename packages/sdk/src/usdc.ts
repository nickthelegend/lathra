/**
 * Testnet USDC, the perps margin token. Circle's testnet issuer; the SAC id is
 * `stellar contract id asset --asset USDC:<issuer> --network testnet`.
 * There is no USDC faucet here: a burner buys some on the testnet DEX with
 * friendbot XLM (path payment), which is a real trade on testnet.
 */
import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import type { LathraNetwork } from "./networks.js";

export const USDC_ISSUER_TESTNET = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
export const USDC_SAC_TESTNET = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";
export const usdc = new Asset("USDC", USDC_ISSUER_TESTNET);

export interface Balances {
  xlm: string;
  usdc: string | null;
}

export async function balances(address: string, horizonUrl = HORIZON_TESTNET): Promise<Balances> {
  const acc = await new Horizon.Server(horizonUrl).loadAccount(address);
  const native = acc.balances.find((b) => b.asset_type === "native");
  const u = acc.balances.find(
    (b) => "asset_code" in b && b.asset_code === "USDC" && "asset_issuer" in b && b.asset_issuer === USDC_ISSUER_TESTNET,
  );
  return { xlm: native ? native.balance : "0", usdc: u ? u.balance : null };
}

/**
 * Adds the USDC trustline if missing, then swaps `xlm` XLM for USDC on the
 * testnet DEX (strict-send path payment, at most 2% below the quoted amount).
 * Returns the tx hash and the USDC received.
 */
export async function buyTestUsdc(
  net: LathraNetwork,
  kp: Keypair,
  xlm: string,
  horizonUrl = net.horizon ?? HORIZON_TESTNET,
): Promise<{ txHash: string; received: string }> {
  const server = new Horizon.Server(horizonUrl);
  const paths = await server.strictSendPaths(Asset.native(), xlm, [usdc]).call();
  const best = paths.records.sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0];
  if (!best) throw new Error("no XLM -> USDC path on the testnet DEX right now");
  const destMin = (Number(best.destination_amount) * 0.98).toFixed(7);
  const acc = await server.loadAccount(kp.publicKey());
  const hasLine = acc.balances.some((b) => "asset_code" in b && b.asset_code === "USDC" && "asset_issuer" in b && b.asset_issuer === USDC_ISSUER_TESTNET);
  const b = new TransactionBuilder(acc, { fee: "1000", networkPassphrase: net.passphrase });
  if (!hasLine) b.addOperation(Operation.changeTrust({ asset: usdc }));
  b.addOperation(
    Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(),
      sendAmount: xlm,
      destination: kp.publicKey(),
      destAsset: usdc,
      destMin,
      path: best.path.map((p) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!))),
    }),
  );
  const tx = b.setTimeout(60).build();
  tx.sign(kp);
  let res;
  try {
    res = await server.submitTransaction(tx);
  } catch (e) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const codes = (e as any)?.response?.data?.extras?.result_codes;
    throw new Error(`USDC swap failed${codes ? `: ${JSON.stringify(codes)}` : `: ${(e as Error).message}`}`);
  }
  const after = await balances(kp.publicKey(), horizonUrl);
  return { txHash: res.hash, received: after.usdc ?? "0" };
}

/** USDC stroops (7 decimals) to a display string. */
export function formatUsdc(stroops: bigint | string | number, digits = 2): string {
  const v = Number(BigInt(stroops)) / 1e7;
  return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
