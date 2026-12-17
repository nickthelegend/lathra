// stellar-sdk expects Node's Buffer; give the browser one before anything else loads.
import { Buffer } from "buffer";
(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;
