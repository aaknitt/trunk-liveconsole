import { useEffect, useState } from "preact/hooks";
import type { CardConfig } from "./cards.ts";
import { recentQueries } from "./recents.ts";
import type { CardRuntime, RuntimeState } from "./runtime.ts";
import type { CallEntry, Recorder } from "./types.ts";

/**
 * A number that changes whenever the recorder's state does (the calls on the air about twice a
 * second): read `meta` while rendering and use this to render again. At most once a frame.
 */
export function useMeta(meta: Recorder): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let frame = 0;
    const bump = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setN((x) => x + 1);
      });
    };
    const off = meta.on("change", bump);
    bump();
    return () => {
      off();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [meta]);
  return n;
}

/** What a card's sound is doing, as it changes. */
export function useRuntime(rt: CardRuntime): RuntimeState {
  const [s, setS] = useState(rt.state);
  useEffect(() => {
    setS(rt.state);
    return rt.subscribe(() => setS(rt.state));
  }, [rt]);
  return s;
}

export interface Fetched {
  entries: CallEntry[];
  error: string | null;
  loading: boolean;
}

/**
 * A card's recent calls from the recorder's call store, asked when the card appears (and again if
 * its talkgroups change, or the connection comes back). The call it was last heard on shows even
 * when the card is collapsed; calls recorded since come from the connection's own list.
 */
export function useFetchedRecents(meta: Recorder, cfg: CardConfig): Fetched {
  const [got, setGot] = useState<Fetched>({ entries: [], error: null, loading: true });
  const asked = JSON.stringify(recentQueries(cfg));
  const connected = meta.connected;
  useEffect(() => {
    if (!connected) return;
    let live = true;
    setGot((g) => ({ ...g, loading: true }));
    void Promise.all((JSON.parse(asked) as Parameters<Recorder["queryCalls"]>[0][]).map((q) => meta.queryCalls(q))).then((answers) => {
      if (live) setGot({ entries: answers.flatMap((a) => a.entries), error: answers.find((a) => a.error)?.error ?? null, loading: false });
    });
    return () => {
      live = false;
    };
  }, [meta, asked, connected]);
  return got;
}
