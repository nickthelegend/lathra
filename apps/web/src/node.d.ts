/** The SDK looks whether it runs in Node. Here it never does. */
declare const process: { versions?: { node?: string } } | undefined;
