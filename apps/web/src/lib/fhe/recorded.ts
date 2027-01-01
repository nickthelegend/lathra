/** Real runs of the examples, written down as the page heard them. They stand in, marked, while the engine is not there. */
import type { Heard } from "./run.worker";

export const RECORDED: Record<string, { on: string; heard: Heard[] } | undefined> = {};
