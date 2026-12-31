import { useEffect, useState } from "preact/hooks";
import type { CardConfig } from "./cards.ts";
import type { ConsoleHost } from "./host.ts";
import { recentQueries } from "./recents.ts";
import type { CardRuntime, RuntimeState } from "./runtime.ts";
import type { CallEntry, Recorder } from "./types.ts";

/** Re-render when the host's catalog / live / connection changes. */
export function useHost(host: ConsoleHost): number {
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
    const off = host.subscribe(bump);
    bump();
    return () => {
      off();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [host]);
  return n;
}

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
 * A card's recent calls from the host (or recorder), asked when the card appears (and again if
 * its talkgroups change, or the connection comes back).
 */
export function useFetchedRecents(host: ConsoleHost, cfg: CardConfig): Fetched {
  const [got, setGot] = useState<Fetched>({ entries: [], error: null, loading: true });
  const asked = JSON.stringify(recentQueries(cfg));
  const connected = host.connected;
  useEffect(() => {
    if (!connected) return;
    let live = true;
    setGot((g) => ({ ...g, loading: true }));
    const qs = JSON.parse(asked) as { system?: string; talkgroup?: number; recorder?: string; limit?: number }[];
    void Promise.all(qs.map((q) => host.queryCalls(q))).then((answers) => {
      if (live) setGot({ entries: answers.flatMap((a) => a.entries), error: answers.find((a) => a.error)?.error ?? null, loading: false });
    });
    return () => {
      live = false;
    };
  }, [host, asked, connected]);
  return got;
}
