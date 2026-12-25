import { createContext, useContext, useEffect, useState } from "react";

/** What time it is. A recorded round has a clock of its own (components/Replay.tsx). */
export const Time = createContext<() => number>(Date.now);

/** The time, re-read every `every` ms. */
export function useNow(every = 1000): number {
  const read = useContext(Time);
  const [now, setNow] = useState(read);
  useEffect(() => {
    const id = setInterval(() => setNow(read()), every);
    return () => clearInterval(id);
  }, [every, read]);
  return now;
}
