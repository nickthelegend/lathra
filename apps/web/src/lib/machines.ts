/**
 * The secure machines that ran for Lathra. The chain says that a machine's key was accepted, and until when.
 * It cannot say that the machine was switched off, so that is written down here.
 */
export interface Machine { /** its signing key, as rounds name it */ key: string; quoteHash: string; ran: string; deleted: string }
const MACHINES: Machine[] = [
  { key: "0e90cb6a943e7cc76c374c49b3a37c07c0d7b417960924051166645b03a2786c", quoteHash: "db33ebc4904ea0cf6118ad932c3a8412d40adf7223899a64431551ba8e2e3be8", ran: "Dec 23", deleted: "2026-12-23" },
];
export const machineOf = (keyOrQuote: string) => MACHINES.find((m) => m.key === keyOrQuote || m.quoteHash === keyOrQuote);
