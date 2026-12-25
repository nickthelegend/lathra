/**
 * The secure machines that ran for Lathra. The chain says that a machine's key was accepted, and until when.
 * It cannot say that the machine was switched off, so that is written down here.
 */
export interface Machine { /** its signing key, as rounds name it */ key: string; quoteHash: string; ran: string; deleted: string }
const MACHINES: Machine[] = [
  { key: "0e90cb6a943e7cc76c374c49b3a37c07c0d7b417960924051166645b03a2786c", quoteHash: "db33ebc4904ea0cf6118ad932c3a8412d40adf7223899a64431551ba8e2e3be8", ran: "Dec 23", deleted: "2026-12-23" },
  { key: "3a3ca201bf295dda6b6db298350857a88b2d929c293331831dd7e635195f94d0", quoteHash: "b5dcb604520c61eadecadeecb3dc423b772f5df0288b6d0a2d80b04575e85ba5", ran: "Dec 25", deleted: "2026-12-25" },
];
export const machineOf = (keyOrQuote: string) => MACHINES.find((m) => m.key === keyOrQuote || m.quoteHash === keyOrQuote);

/** The one that ran the apps, on December 25 (docs/PROOF.md): the transaction in which Stellar took its key, and its quote as this site has it. */
export const MACHINE = { tx: "a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21", quote: "/samples/our_machine_2026-12-25.bin" } as const;
