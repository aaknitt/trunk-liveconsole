// What a card shows: the call on the air that it follows (or the best of those that match), and
// when there's none, the last call it had. Pure: the recorder's state in, a view out.

import { keyOf, matchedKey, type CardConfig } from "./cards.ts";
import { callTalkgroups, PatchBook } from "./patches.ts";
import { tgKey } from "./scan.ts";
import type { CallEntry, CallView } from "./types.ts";

export interface LiveView {
  /** The call on the air this card is about: the one it plays, else the best of those on the air. */
  call: CallView | null;
  /** More on the air at once (a scanning card), not counting `call`. */
  others: CallView[];
  /** The latest recorded call of the card's talkgroups: what's shown while none is on the air. */
  last: CallEntry | null;
}

/**
 * Which of `keys` (a card's talkgroups, `system:number`) a recorded call is for: its own talkgroup,
 * else one it was patched with. Null: none.
 */
export function entryKey(keys: ReadonlyMap<string, number> | ReadonlySet<string>, e: CallEntry): string | null {
  const system = e.record.short_name ?? "";
  const recorder = e.recorder;
  const candidates = (tg: number) => {
    const plain = tgKey(system, tg);
    return recorder ? [tgKey(system, tg, recorder), plain] : [plain];
  };
  for (const k of candidates(e.record.talkgroup)) if (keys.has(k)) return k;
  for (const t of e.record.patched_talkgroups ?? []) {
    for (const k of candidates(t)) if (keys.has(k)) return k;
  }
  return null;
}

/** Whether a recorded call is one of these talkgroups', or was patched with one. */
export const entryMatches = (keys: ReadonlyMap<string, number> | ReadonlySet<string>, e: CallEntry): boolean => entryKey(keys, e) !== null;

export interface LiveOptions {
  /** The patches standing now: a call patched with a talkgroup of the card counts as its. */
  book?: PatchBook;
  /** Calls (by id) another card plays: left out, because this card won't play them. */
  exclude?: ReadonlySet<number>;
}

const noPatches = new PatchBook();

export function liveView(cfg: CardConfig, calls: readonly CallView[], history: readonly CallEntry[], skipped: ReadonlySet<string>, followed: string | null, opts: LiveOptions = {}): LiveView {
  const keys = new Map(cfg.talkgroups.map((t) => [keyOf(t), t.priority]));
  const book = opts.book ?? noPatches;
  const rank = (key: string) => (cfg.mode === "priority" ? (keys.get(key) ?? 0) : 0);
  const onAir = calls
    .map((call) => {
      const recorder = call.recorder ?? cfg.talkgroups[0]?.recorder;
      return {
        call,
        key: matchedKey(cfg, call.systemName, call.talkgroup, callTalkgroups(call.systemName, call, book, recorder), recorder),
      };
    })
    .filter((x): x is { call: CallView; key: string } => x.key !== null && !skipped.has(x.key) && !opts.exclude?.has(x.call.id))
    .sort((a, b) => {
      // The one playing, then a call that's recorded (it has audio), then the best, then the longest on the air.
      const f = Number(b.key === followed) - Number(a.key === followed);
      return f || Number(b.call.state === "recording") - Number(a.call.state === "recording") || rank(b.key) - rank(a.key) || a.call.startS - b.call.startS;
    })
    .map((x) => x.call);
  const last = history.find((e) => {
    const k = entryKey(keys, e);
    return k !== null && !skipped.has(k);
  }) ?? null;
  return { call: onAir[0] ?? null, others: onAir.slice(1), last };
}
/** The last radio heard on a recorded call: who spoke last. */
export function lastTalker(e: CallEntry): { unit: number; tag: string } | null {
  const list = e.record.srcList?.filter((s) => s.src > 0) ?? [];
  const s = list.at(-1);
  return s ? { unit: s.src, tag: s.tag || s.tag_ota || "" } : null;
}
