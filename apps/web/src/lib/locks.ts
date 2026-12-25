/** Turns on the landing's FHE and zero-knowledge tiles, once /trade shows the encrypted accounts and the auction pays on a proof. */
export const THREE_LOCKS = false;

/**
 * One account of a real round of private perps on encrypted accounts (Dec 25, our own server, against our bot): what the trader saw, and
 * 32 bytes out of the middle of what the server held for the same number, before and after a trade of 1,000 XLM.
 */
export const ACCOUNT = {
  bytes: 526_872,
  position: [
    ["0", "1b6ddfbafea9fe53ff79cffa2cef074300bf074fefa0c86f8f5d3fd302bb052f"],
    ["1,000", "3d94bf0a000000407358472600000070c6fa794a000000c0c04589ad000000c0"],
  ],
  cost: [
    ["0.00", "174ef16f66d790ac9dff287a34c059faa7c8278ad3b891a796bafc11fd932767"],
    ["120.80", "12941fe8000000e004414d5900000000e866caa20000004051e2ce4e00000060"],
  ],
} as const;
