import { listenWant, type CardConfig } from "./cards.ts";
import type { PatchBook } from "./patches.ts";

/** Flatten listenWant filters for hub `interest` / listen (one row per system or TG). */
export function listenFiltersForInterest(
  cards: readonly CardConfig[],
  book: PatchBook,
): { recorder?: string; system: string; talkgroup?: number }[] {
  const out: { recorder?: string; system: string; talkgroup?: number }[] = [];
  const seen = new Set<string>();
  for (const c of cards) {
    const w = listenWant(c, book);
    const rows = w.filters?.length
      ? w.filters
      : w.system
        ? [{ recorder: w.recorder, system: w.system, talkgroup: w.talkgroup }]
        : [];
    for (const f of rows) {
      if (!f.system) continue;
      const k = `${f.recorder ?? ""}|${f.system}|${f.talkgroup ?? "*"}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(f.recorder ? { recorder: f.recorder, system: f.system, talkgroup: f.talkgroup } : { system: f.system, talkgroup: f.talkgroup });
    }
  }
  return out;
}
