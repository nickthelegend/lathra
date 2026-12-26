/** Why a failed transaction failed, read from the events Stellar's node recorded for real transactions of ours. */
import { readFileSync } from "node:fs";
import { xdr } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { HUB_ERRORS, PROVEN_ERRORS, reasonOf } from "../../src/index.js";

const { events } = JSON.parse(readFileSync(new URL("../../../../docs/proof/refusals.json", import.meta.url), "utf8")) as { events: Record<string, string[]> };
const why = (list: string[], errors = HUB_ERRORS) => reasonOf(list.map((e) => xdr.DiagnosticEvent.fromXDR(e, "base64")), errors);

it("names the contract's own error", () => {
  // the last one is the proven auction's, which has error names of its own
  const all = Object.values(events);
  expect(all.map((e, i) => why(e, i < 4 ? HUB_ERRORS : PROVEN_ERRORS).code)).toEqual(["BadPayouts", "PqSignatureMissing", "UnknownEnclave", "MeasurementNotAllowed", "ProofRefused"]);
});

/** 61cafdf6…3130, December 23: sent to show PqSignatureMissing, but the call lacked the beacon's keys, so the contract never looked at a signature. */
const LACKED_A_KEY = [
  "AAAAAAAAAAAAAAABKs0p2oAjtXbEgPzd/udk1gT6cYEIhEQlZOD9oqWxaEMAAAACAAAAAAAAAAIAAAAPAAAABWVycm9yAAAAAAAAAgAAAAMAAAAFAAAAEAAAAAEAAAACAAAADgAAADt0cnlpbmcgdG8gYWNjZXNzIGNvbnRyYWN0IGluc3RhbmNlIG91dHNpZGUgb2YgdGhlIGZvb3RwcmludAAAAAASAAAAAf/gDFUazqhvREkjlePHu9wHvxOGuKcXQD/WVbEAOliy",
  "AAAAAAAAAAAAAAAAAAAAAgAAAAAAAAACAAAADwAAAA5ob3N0X2ZuX2ZhaWxlZAAAAAAAAgAAAAMAAAAFAAAAAQ==",
];
it("doesn't take a call that lacked a key for a refusal", () => {
  const { code, message } = why(LACKED_A_KEY);
  expect(code).toBe("Rpc");
  expect(message).toContain("Error(Storage, ExceededLimit)");
  expect(message).toContain("outside of the footprint");
});

it("throws when the node kept no reason", () => {
  expect(() => why([])).toThrow("no reason");
});
