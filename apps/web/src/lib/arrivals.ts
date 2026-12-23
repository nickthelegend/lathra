/** Which of this trader's orders the venue has. After a broken line that is the only way to tell whether an order got through. */
import type { AccountMsg } from "@lathra/sdk";

/** Every order an account message names: the ones that wait, and the ones that are over. */
const named = (m: Pick<AccountMsg, "openOrders" | "events">) => [...m.openOrders.map((o) => o.id), ...m.events.flatMap((e) => ("order" in e ? [e.order] : []))];

export class Arrivals {
  private readonly known = new Set<number>();
  /** the venue's own word on one order */
  accepted(id: number) {
    this.known.add(id);
  }
  /** `m` is the first account message on a new line: it names every order of the round. Returns how many of them this page did not know. */
  news(m: Pick<AccountMsg, "openOrders" | "events">): number {
    const before = this.known.size;
    for (const id of named(m)) this.known.add(id);
    return this.known.size - before;
  }
}
