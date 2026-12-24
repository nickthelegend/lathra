/** Plain names for the transactions in deployments/testnet-runs.jsonl. */
export type Kind = "round" | "beacon" | "quote" | "refused" | "setup";
const NAMES: [RegExp, Kind, string][] = [
  [/revoke_enclave/, "quote", "Machine revoked"], // its key "is refused from now on"
  [/refused/i, "refused", "Refused"],
  [/: failed for/, "refused", "Failed"],
  [/open_session|: opened/, "round", "Round opened"],
  [/deposit/, "round", "Deposit"],
  [/refund/, "round", "Refund"],
  [/settle/, "round", "Payout"],
  [/verify_mark/, "round", "Price check"],
  [/beacon\.commit/, "beacon", "Number locked"],
  [/beacon\.reveal/, "beacon", "Number revealed"],
  [/beacon\.submit|: random/, "beacon", "Random number"],
  [/register_enclave/, "quote", "Machine registered"],
  [/verify_quote/, "quote", "Quote check"],
  [/check_hybrid/, "quote", "Signature check"],
  [/disallow/, "quote", "Machine removed"],
  [/allow_/, "quote", "Machine allowed"],
  [/^upload/, "setup", "Contract uploaded"],
  [/^deploy/, "setup", "Contract deployed"],
  [/^usdc/, "setup", "USDC swap"],
];
/** A recorded transaction in a word or two, and the colour it gets. */
export const named = (label: string): { kind: Kind; name: string } => {
  const hit = NAMES.find(([re]) => re.test(label));
  return hit ? { kind: hit[1], name: hit[2] } : { kind: "setup", name: label.split(/[:(]/)[0].trim() };
};
