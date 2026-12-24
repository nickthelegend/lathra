/**
 * Is this server a secure machine? Stellar checked its quote when the key was registered: Intel's signature, the program, the signing
 * keys. What only the player's own computer can check is here: that this server shows that very quote, and that the key messages are
 * sealed to is in it too. Without the first, somebody in the middle could show a quote of their own making with their own key in it.
 */
import { hexToBytes } from "@noble/hashes/utils.js";
import type { Enclave, SessionHub } from "./hub.js";
import { parseTdxQuote } from "./quote.js";
import { checkAttestationKeys, type SequencerAttestation, type SequencerStatus } from "./sequencer.js";

/** The machine as Stellar has it, or an error that says what is wrong. `status` and `attestation` are the server's own answers. */
export async function checkMachine(hub: SessionHub, status: SequencerStatus, attestation: SequencerAttestation): Promise<Enclave> {
  const no = (why: string) => new Error(`this server is not proven to be a secure machine: ${why}`);
  const bound = checkAttestationKeys(attestation);
  if (attestation.sessionKey !== status.enclaveKey || attestation.orderKey !== status.orderKey || !bound.enclaveBound || !bound.orderKeyBound) throw no("its keys are not the ones in its quote");
  const quote = parseTdxQuote(hexToBytes(attestation.quote));
  if (quote.debug) throw no("it runs in debug mode, where its memory can be read");
  const on = await hub.getEnclave(attestation.sessionKey);
  if (!on?.attested || on.revoked) throw no("its key is not registered on Stellar");
  if (on.quoteHash !== quote.quoteHash) throw no("it shows another quote than the one Stellar checked");
  // a session that starts now has to be paid out before that
  if (on.expiresAt < Date.now() / 1000 + 3600) throw no("its key on Stellar runs out");
  if (!(await hub.isMeasurementAllowed(on.measurement)).allowed) throw no("its program is no longer on Stellar's list");
  return on;
}
