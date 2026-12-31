// What a card is: its saved configuration, and what follows from it. Pure.

import type { PatchBook } from "./patches.ts";
import { tgKey, type CardMode, type ScanOptions } from "./scan.ts";

export type { CardMode };

/** One talkgroup of a card, by its system's short name and number (and recorder on a hub). */
export interface CardTg {
  /** Hub only: which upstream recorder. Omitted on a single-recorder TRP interface. */
  recorder?: string;
  system: string;
  tg: number;
  /** Priority scan: higher is heard first. */
  priority: number;
}

export interface CardConfig {
  id: string;
  title: string;
  mode: CardMode;
  /** "single": exactly one. */
  talkgroups: CardTg[];
  /** 0 to 1. */
  volume: number;
  /** -1 (left) to 1 (right). */
  pan: number;
  /** Whether its live audio is wanted on (it starts again after a click). */
  audioOn: boolean;
  /** Collapsed: the live display only. Expanded: the controls and recent recordings too. */
  collapsed: boolean;
  /** Priority scan: go back to a call that a higher priority one interrupted. */
  resume: boolean;
}

export const DEFAULT_PRIORITY = 5;
export const MAX_CARDS = 24;

export const keyOf = (t: CardTg) => tgKey(t.system, t.tg, t.recorder);

export const isScan = (c: Pick<CardConfig, "mode">) => c.mode !== "single";

/** A card with its settings as a new one has them. */
export function newCard(id: string, mode: CardMode, talkgroups: CardTg[], title = ""): CardConfig {
  return {
    id,
    title,
    mode,
    talkgroups: mode === "single" ? talkgroups.slice(0, 1) : talkgroups,
    volume: 1,
    pan: 0,
    audioOn: false,
    collapsed: true,
    resume: true,
  };
}

/** The scan controller's options for a card. */
export function scanOptions(c: CardConfig): ScanOptions {
  return { mode: c.mode, tgs: c.talkgroups.map((t) => ({ key: keyOf(t), priority: t.priority })), resume: c.resume };
}

/** The systems a card's talkgroups are in. */
export function systemsOf(c: CardConfig): string[] {
  return [...new Set(c.talkgroups.map((t) => t.system))];
}

/**
 * What to ask the recorder to send a card's live audio: the recorder filters by one system and
 * one talkgroup, or everything. One talkgroup: just it. Several in one system: that system's
 * calls (the rest dropped here). Several systems: every call. The talkgroups are chosen here
 * either way.
 *
 * A patched call is sent under one talkgroup (usually the patch's supergroup), so a one-talkgroup
 * card whose talkgroup is in a patch standing now asks for its whole system while it stands,
 * and picks its calls out here.
 */
export function listenFilter(c: CardConfig, book?: PatchBook): { recorder?: string; system?: string; talkgroup?: number } {
  const systems = systemsOf(c);
  const recorder = c.talkgroups[0]?.recorder;
  if (c.talkgroups.length === 1) {
    const t = c.talkgroups[0];
    const base = book?.has(t.system, t.tg, t.recorder) ? { system: t.system } : { system: t.system, talkgroup: t.tg };
    return recorder ? { recorder, ...base } : base;
  }
  if (systems.length === 1) return recorder ? { recorder, system: systems[0] } : { system: systems[0] };
  return recorder ? { recorder } : {};
}

/** What `listen` is given: the one system / talkgroup an older recorder reads, and `filters` for one that takes several. */
export interface ListenWant {
  recorder?: string;
  system?: string;
  talkgroup?: number;
  filters?: { recorder?: string; system: string; talkgroup?: number }[];
}

/**
 * What to ask for a card's live audio: [`listenFilter`]'s one system or talkgroup, which is all a
 * recorder from before `filters` reads (it sends at least what the card plays, and the rest is
 * dropped here), and for a card of several talkgroups exactly its own: each as its own filter, except
 * that a system with one of the card's talkgroups in a patch standing now is asked for whole, as a
 * single talkgroup's card is (a patched call is sent under one talkgroup, so the card picks its calls out here).
 * A card of one talkgroup has nothing to add.
 */
export function listenWant(c: CardConfig, book?: PatchBook): ListenWant {
  const legacy = listenFilter(c, book);
  const recorders = new Set(c.talkgroups.map((t) => t.recorder).filter(Boolean));
  // Several talkgroups, or one card spanning several hub recorders: emit an exact filter list.
  if (c.talkgroups.length < 2 && recorders.size <= 1) return legacy;
  const whole = new Set(
    c.talkgroups.filter((t) => book?.has(t.system, t.tg, t.recorder)).map((t) => `${t.recorder ?? ""}|${t.system}`),
  );
  const filters: { recorder?: string; system: string; talkgroup?: number }[] = [];
  const seen = new Set<string>();
  for (const t of c.talkgroups) {
    const sk = `${t.recorder ?? ""}|${t.system}`;
    if (whole.has(sk)) {
      if (seen.has(sk)) continue;
      seen.add(sk);
      filters.push(t.recorder ? { recorder: t.recorder, system: t.system } : { system: t.system });
    } else {
      const k = keyOf(t);
      if (seen.has(k)) continue;
      seen.add(k);
      filters.push(
        t.recorder
          ? { recorder: t.recorder, system: t.system, talkgroup: t.tg }
          : { system: t.system, talkgroup: t.tg },
      );
    }
  }
  return { ...legacy, filters };
}

/** Distinct recorder ids on a card (hub). Empty when none are set. */
export function recordersOf(c: CardConfig): string[] {
  return [...new Set(c.talkgroups.map((t) => t.recorder).filter((r): r is string => !!r))];
}

/**
 * `want` with each system named by its id (`idOf`, by short name), as `listen` takes it from Trunk Recorder
 * Pro 0.8.3. A system that isn't in the config is 0, no system's id.
 */
export function wantById(want: ListenWant, idOf: (system: string) => number | undefined) {
  const byId = <T extends { system?: string }>(f: T) => ({ ...f, system: f.system === undefined ? undefined : (idOf(f.system) ?? 0) });
  return { ...byId(want), ...(want.filters && { filters: want.filters.map(byId) }) };
}

/**
 * Which of a card's talkgroups a call is for: its own talkgroup `callTg` if the card has it, else
 * (a patched call) the best of the card's talkgroups among `tgs`, by priority. Null: not for this card.
 */
export function matchedKey(
  c: CardConfig,
  system: string,
  callTg: number,
  tgs: ReadonlySet<number>,
  recorder?: string,
): string | null {
  const sameRec = (t: CardTg) => (recorder ? t.recorder === recorder : !t.recorder || t.recorder === recorder);
  const own = c.talkgroups.find((t) => sameRec(t) && t.system === system && t.tg === callTg);
  if (own) return keyOf(own);
  let best: CardTg | null = null;
  for (const t of c.talkgroups) {
    if (sameRec(t) && t.system === system && tgs.has(t.tg) && (!best || t.priority > best.priority)) best = t;
  }
  return best ? keyOf(best) : null;
}

/**
 * Whether the recorder with these `hello.capabilities` takes `listen`'s `filters` and sends just what they match.
 * Its first builds with them said so as `listenFilters`; later ones don't (`filters` is `listen`'s only form
 * there), and `audioOpus`, which came with filters, is the sign. A recorder with neither reads one system / talkgroup.
 */
export function takesFilters(capabilities?: readonly string[]): boolean {
  return !!capabilities?.some((c) => c === "listenFilters" || c === "audioOpus");
}

/**
 * Whether a card is sent more live audio than it plays (it filters the rest itself): any card of several
 * talkgroups, unless the recorder takes `filters` (`exact`) and sends just those.
 */
export function overReceives(c: CardConfig, exact = false): boolean {
  return c.talkgroups.length > 1 && !exact;
}

/** A name for a card with no title of its own. */
export function cardName(c: CardConfig, nameOf: (system: string, tg: number) => string): string {
  if (c.title.trim()) return c.title.trim();
  if (c.talkgroups.length === 0) return "Empty card";
  const first = nameOf(c.talkgroups[0].system, c.talkgroups[0].tg);
  return c.talkgroups.length === 1 ? first : `${first} + ${c.talkgroups.length - 1} more`;
}

export function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  return c?.randomUUID ? c.randomUUID() : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The cards with `id` moved to just before (or after) the card `target`: what dropping a dragged
 * card on another does. The same array when nothing would change.
 */
export function reorder<T extends { id: string }>(cards: readonly T[], id: string, target: string, side: "before" | "after"): readonly T[] {
  const from = cards.findIndex((c) => c.id === id);
  if (from < 0 || id === target || !cards.some((c) => c.id === target)) return cards;
  const rest = cards.filter((c) => c.id !== id);
  const at = rest.findIndex((c) => c.id === target) + (side === "after" ? 1 : 0);
  if (at === from) return cards;
  return [...rest.slice(0, at), cards[from], ...rest.slice(at)];
}
