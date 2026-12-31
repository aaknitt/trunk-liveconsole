// The recent recordings of a card's talkgroups: what the recorder's call store gave when the card
// was opened, with the calls that have been recorded since (the connection's history, which each
// new recording joins), newest first. Pure.

import type { CardConfig } from "./cards.ts";
import { keyOf } from "./cards.ts";
import { entryKey } from "./live.ts";
import type { CallEntry } from "./types.ts";

export const RECENTS = 30;

/** How a card asks the call store for its recent calls: one query for each talkgroup, or for each system when there are many. */
export function recentQueries(
  cfg: CardConfig,
): { system: string; talkgroup?: number; recorder?: string; limit: number }[] {
  if (cfg.talkgroups.length <= 6) {
    return cfg.talkgroups.map((t) => ({
      system: t.system,
      talkgroup: t.tg,
      limit: 20,
      ...(t.recorder ? { recorder: t.recorder } : {}),
    }));
  }
  const seen = new Set<string>();
  const out: { system: string; recorder?: string; limit: number }[] = [];
  for (const t of cfg.talkgroups) {
    const k = `${t.recorder ?? ""}|${t.system}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ system: t.system, limit: 100, ...(t.recorder ? { recorder: t.recorder } : {}) });
  }
  return out;
}

/** `fetched` and `history` joined: this card's calls only, each once, newest first, at most `limit`. */
export function mergeRecents(cfg: CardConfig, fetched: readonly CallEntry[], history: readonly CallEntry[], skipped: ReadonlySet<string> = new Set(), limit = RECENTS): CallEntry[] {
  const keys = new Set(cfg.talkgroups.map(keyOf));
  const seen = new Set<string>();
  const out: CallEntry[] = [];
  for (const e of [...history, ...fetched]) {
    if (seen.has(e.path)) continue;
    const key = entryKey(keys, e);
    if (key === null || skipped.has(key)) continue;
    seen.add(e.path);
    out.push(e);
  }
  return out.sort((a, b) => b.record.start_time_ms - a.record.start_time_ms).slice(0, limit);
}

/** Whether a recorded call can be played: its audio is kept, and it isn't encrypted without having been decrypted. */
export function playable(e: CallEntry): boolean {
  return e.audio !== false && (!e.record.encrypted || !!e.record.decrypted);
}
