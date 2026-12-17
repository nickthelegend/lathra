import { useCallback, useEffect, useRef, useState } from "react";

export type Async<T> = { data?: T; error?: Error; loading: boolean; at?: number; reload: () => void };

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []): Async<T> {
  const [state, set] = useState<{ data?: T; error?: Error; loading: boolean; at?: number }>({ loading: true });
  const n = useRef(0);
  const run = useCallback(() => {
    const id = ++n.current;
    set((s) => ({ ...s, loading: true, error: undefined }));
    fn().then(
      (data) => id === n.current && set({ data, loading: false, at: Date.now() }),
      (error: Error) => id === n.current && set({ error, loading: false, at: Date.now() }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(run, [run]);
  return { ...state, reload: run };
}
