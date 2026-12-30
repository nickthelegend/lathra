/** SessionHub and Beacon contract error codes, mirrored from the Rust enums. */
export const HUB_ERRORS: Record<number, string> = {
  1: "QuoteTooLarge",
  2: "QuoteTruncated",
  3: "QuoteUnsupportedVersion",
  4: "QuoteUnsupportedKeyType",
  5: "QuoteNotTdx",
  6: "QuoteUnknownQeVendor",
  7: "QuoteUnsupportedBody",
  8: "QuoteUnsupportedCertData",
  9: "PckChainMalformed",
  10: "QeReportDataMismatch",
  11: "PckRootNotIntel",
  12: "PckIssuerMismatch",
  13: "PckIntermediateNotIntelCa",
  14: "PckLeafNotPck",
  15: "PckCertificateExpired",
  16: "QeIdentityMismatch",
  17: "TdDebugMode",
  18: "MeasurementNotAllowed",
  19: "ReportDataMismatch",
  20: "QuoteAlreadyUsed",
  21: "UnknownEnclave",
  22: "EnclaveRevoked",
  23: "EnclaveExpired",
  24: "InvalidPlayers",
  25: "InvalidStake",
  26: "InvalidTimeout",
  27: "BeaconRoundNotInFuture",
  28: "UnknownSession",
  29: "NotAPlayer",
  30: "AlreadyDeposited",
  31: "SessionNotOpen",
  32: "NotFunded",
  33: "DeadlinePassed",
  34: "BadNonce",
  35: "BadPayouts",
  36: "BeaconRoundNotVerified",
  37: "TimeoutNotReached",
  38: "SessionTimedOut",
  39: "PqSignatureMissing",
  40: "OraclePriceMismatch",
  41: "SessionExists",
  42: "PracticeKeyTaken",
};

export const BEACON_ERRORS: Record<number, string> = {
  1: "InvalidSignature",
  2: "SignatureNotInSubgroup",
  3: "InvalidRound",
  4: "RoundNotInFuture",
  5: "RoundTooFarAhead",
  6: "UnknownCommitment",
  7: "AlreadyRevealed",
  8: "RoundNotPublished",
  9: "AlreadyCommitted",
};

/** The proven auction's. */
export const PROVEN_ERRORS: Record<number, string> = {
  1: "ProofRefused",
  2: "BadResult",
  3: "InvalidPlayers",
  4: "InvalidStake",
  5: "InvalidReserve",
  6: "InvalidTimeout",
  7: "InvalidItem",
  8: "SessionExists",
  9: "UnknownSession",
  10: "SessionNotOpen",
  11: "SessionTimedOut",
  12: "TimeoutNotReached",
  13: "NotAPlayer",
  14: "AlreadyDeposited",
  15: "BadCommitment",
  16: "NotFunded",
  17: "NothingToClaim",
  18: "ShortDelivery",
};

/** Lathra VRF's. */
export const VRF_ERRORS: Record<number, string> = {
  1: "AlreadyDrawn",
  2: "UnknownDraw",
  3: "AlreadyProved",
  4: "InvalidProof",
  5: "NotProved",
  6: "AlreadyFinished",
  7: "RoundNotPosted",
  8: "InvalidRoundSignature",
  9: "NotFinished",
  10: "EmptyRange",
  11: "InvalidKey",
};

export const TENDER_ERRORS: Record<number, string> = {
  1: "BadTerms", 2: "BadRound", 3: "AlreadyExists", 4: "UnknownTender", 5: "Closed",
  6: "BadDeposit", 7: "DuplicateBid", 8: "Full", 9: "NotPublished", 10: "UnknownBid",
  11: "AlreadyOpened", 12: "WrongOpening", 13: "TooSoon", 14: "AlreadySettled",
  15: "ShortDelivery", 16: "NothingOwed",
};

const tenderMessages: Record<number, string> = {
  1: "Check the budget, deposit and opening window.",
  2: "Choose a later quicknet round within 30 days.",
  3: "This tender already exists.",
  4: "Stellar has no tender with that id.",
  5: "The deadline for this step has passed.",
  6: "The deposit differs from the tender terms.",
  7: "The buyer and previous bidders cannot bid.",
  8: "All sixteen bidding places are taken.",
  9: "The beacon has not verified this round yet.",
  10: "This wallet did not bid here.",
  11: "This price is already open.",
  12: "The opening does not match the sealed price.",
  13: "The ledger has not reached the deadline yet.",
  14: "This tender has already settled.",
  15: "The contract received a different token amount.",
  16: "This address has no outstanding payment.",
};

/** A contract call that the chain (or its simulation) refused. */
export class LathraError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "LathraError";
  }
}

/** Turns an RPC / simulation error into a LathraError with the contract's error name. */
export function explain(e: unknown, table: Record<number, string>): LathraError {
  const text = e instanceof Error ? e.message : typeof e === "string" ? e : JSON.stringify(e);
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  if (m) {
    const name = table[Number(m[1])] ?? `ContractError${m[1]}`;
    if (table === TENDER_ERRORS && tenderMessages[Number(m[1])]) return new LathraError(name, tenderMessages[Number(m[1])]);
    return new LathraError(name, `${name} (contract error #${m[1]})`);
  }
  if (/secp256r1|ecdsa/i.test(text)) return new LathraError("SignatureInvalid", "a P-256 signature in the quote did not verify");
  if (/ml.?dsa/i.test(text)) return new LathraError("PqSignatureInvalid", "the enclave's ML-DSA-65 signature did not verify");
  if (/ed25519/i.test(text)) return new LathraError("SignatureInvalid", "the enclave signature did not verify");
  if ((table === PROVEN_ERRORS || table === VRF_ERRORS) && /Error\(Crypto, /.test(text)) return new LathraError("BadProof", "that is no proof: its numbers are no points of the curve (Crypto, InvalidInput)");
  return new LathraError("Rpc", text.split("\n")[0].slice(0, 400));
}
