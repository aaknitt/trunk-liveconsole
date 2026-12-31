// Saving the console: the layout in use (kept as it changes), named presets to come back to, and
// files to move a layout between browsers. An interface has no server side, so it all lives in the
// browser's storage for this port (or in a file); nothing here touches the recorder.
//
// What's read is never trusted: a layout may come from an older version of this page, a file
// someone edited, or a browser that kept something else under the key. `readLayout` takes any
// value and gives back a layout that works, or says why not.

import { DEFAULT_PRIORITY, MAX_CARDS, newId, type CardConfig, type CardMode, type CardTg } from "./cards.ts";

/** This format's version: raise it, and read the older one in `readLayout`, when a field changes meaning. */
export const LAYOUT_VERSION = 1;

export interface Layout {
  version: typeof LAYOUT_VERSION;
  cards: CardConfig[];
  /** Everything muted: the cards keep their audio on and their settings. */
  muted: boolean;
  /** Cards drawn small, to fit more on a phone: a setting of the layout, so a saved layout keeps it. */
  compact: boolean;
  /**
   * Hub: only request live/history/patches for cards with Audio on. Default true.
   * Ignored on a single-recorder TRP interface.
   */
  activeOnly: boolean;
}

export interface Preset {
  name: string;
  layout: Layout;
  /** Unix ms, when it was saved. */
  saved: number;
}

/** The part of `Storage` used: a browser's `localStorage`, or a stand-in in tests. */
export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const LAYOUT_KEY = "liveconsole.layout";
export const PRESETS_KEY = "liveconsole.presets";
export const MAX_PRESETS = 50;

/**
 * Namespace layout/presets keys per hub user so cards stay private.
 * Anonymous / auth-off keeps the shared keys.
 */
export function scopedKv(base: KV, userId: string | null | undefined): KV {
  if (!userId) return base;
  const prefix = `liveconsole.u.${userId}.`;
  return {
    getItem: (key) => base.getItem(prefix + key),
    setItem: (key, value) => base.setItem(prefix + key, value),
    removeItem: (key) => base.removeItem(prefix + key),
  };
}

export const emptyLayout = (): Layout => ({ version: LAYOUT_VERSION, cards: [], muted: false, compact: false, activeOnly: true });

export type Read<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const num = (x: unknown, lo: number, hi: number, dflt: number) => (typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : dflt);
const bool = (x: unknown, dflt: boolean) => (typeof x === "boolean" ? x : dflt);
const MODES: CardMode[] = ["single", "scan", "priority"];

function readTg(x: unknown): CardTg | null {
  if (!isObj(x) || typeof x.system !== "string" || !x.system) return null;
  const tg = x.tg;
  if (typeof tg !== "number" || !Number.isInteger(tg) || tg < 0) return null;
  const recorder = typeof x.recorder === "string" && x.recorder ? x.recorder : undefined;
  return {
    ...(recorder ? { recorder } : {}),
    system: x.system,
    tg,
    priority: Math.round(num(x.priority, 1, 9, DEFAULT_PRIORITY)),
  };
}

function readCard(x: unknown, taken: Set<string>): CardConfig | null {
  if (!isObj(x)) return null;
  const mode = MODES.includes(x.mode as CardMode) ? (x.mode as CardMode) : "single";
  const seen = new Set<string>();
  const talkgroups: CardTg[] = [];
  for (const t of Array.isArray(x.talkgroups) ? x.talkgroups : []) {
    const tg = readTg(t);
    const k = tg && `${tg.recorder ?? ""}|${tg.system}:${tg.tg}`;
    if (tg && k && !seen.has(k)) {
      seen.add(k);
      talkgroups.push(tg);
    }
  }
  if (!talkgroups.length) return null;
  let id = typeof x.id === "string" && x.id ? x.id : newId();
  while (taken.has(id)) id = newId();
  taken.add(id);
  return {
    id,
    title: typeof x.title === "string" ? x.title.slice(0, 80) : "",
    mode,
    talkgroups: mode === "single" ? talkgroups.slice(0, 1) : talkgroups,
    volume: num(x.volume, 0, 1, 1),
    pan: num(x.pan, -1, 1, 0),
    audioOn: bool(x.audioOn, false),
    collapsed: bool(x.collapsed, true),
    resume: bool(x.resume, true),
  };
}

/**
 * Any value as a layout. Cards that make no sense (no talkgroups, not an object) are left out and
 * counted in `skipped`; numbers are put back in range; ids made unique. A layout from a newer
 * version of this page is refused rather than half-read.
 */
export function readLayout(raw: unknown): Read<Layout> & { skipped?: number } {
  if (!isObj(raw)) return { ok: false, error: "That isn't a console layout." };
  if (typeof raw.version !== "number") return { ok: false, error: "That isn't a console layout (it has no version)." };
  if (raw.version > LAYOUT_VERSION) return { ok: false, error: `That layout is from a newer version of the console (layout version ${raw.version}; this one reads up to ${LAYOUT_VERSION}).` };
  if (raw.version < 1) return { ok: false, error: "That layout's version isn't one this console knows." };
  if (!Array.isArray(raw.cards)) return { ok: false, error: "That layout has no list of cards." };
  const taken = new Set<string>();
  const cards: CardConfig[] = [];
  let skipped = 0;
  for (const c of raw.cards) {
    const card = cards.length < MAX_CARDS ? readCard(c, taken) : null;
    if (card) cards.push(card);
    else skipped++;
  }
  return {
    ok: true,
    value: {
      version: LAYOUT_VERSION,
      cards,
      muted: bool(raw.muted, false),
      compact: bool(raw.compact, false),
      activeOnly: raw.activeOnly !== false,
    },
    skipped,
  };
}

function parse(text: string | null): unknown {
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The layout last kept: empty when there's none, or it can't be read. */
export function loadLayout(kv: KV): Layout {
  const r = readLayout(parse(kv.getItem(LAYOUT_KEY)));
  return r.ok ? r.value : emptyLayout();
}

/** Keep the layout in use. False when the browser won't (private browsing, a full disk). */
export function saveLayout(kv: KV, layout: Layout): boolean {
  try {
    kv.setItem(LAYOUT_KEY, JSON.stringify(layout));
    return true;
  } catch {
    return false;
  }
}

// ── files ────────────────────────────────────────────────────────────────────

/** A layout as the text of a file to keep: its name is for the file only. */
export function exportLayout(layout: Layout, name?: string): string {
  return JSON.stringify({ ...layout, ...(name ? { name } : {}), exported: "trunk-liveconsole" }, null, 2) + "\n";
}

/** A file's text as a layout (or why it can't be). */
export function importLayout(text: string): Read<Layout> & { skipped?: number; name?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't JSON." };
  }
  const r = readLayout(raw);
  if (!r.ok) return r;
  if (!r.value.cards.length) return { ok: false, error: "That layout has no usable cards." };
  const name = isObj(raw) && typeof raw.name === "string" ? raw.name : undefined;
  return { ...r, ...(name ? { name } : {}) };
}

// ── presets ──────────────────────────────────────────────────────────────────

/** Saved presets, newest first. Ones that can't be read are left out. */
export function listPresets(kv: KV): Preset[] {
  const raw = parse(kv.getItem(PRESETS_KEY));
  if (!Array.isArray(raw)) return [];
  const out: Preset[] = [];
  for (const p of raw) {
    if (!isObj(p) || typeof p.name !== "string" || !p.name) continue;
    const l = readLayout(p.layout);
    if (l.ok) out.push({ name: p.name, layout: l.value, saved: typeof p.saved === "number" ? p.saved : 0 });
  }
  return out.sort((a, b) => b.saved - a.saved);
}

function writePresets(kv: KV, presets: Preset[]): boolean {
  try {
    kv.setItem(PRESETS_KEY, JSON.stringify(presets));
    return true;
  } catch {
    return false;
  }
}

/** Keep `layout` as preset `name` (replacing one of that name). False when it couldn't be kept. */
export function savePreset(kv: KV, name: string, layout: Layout, now = Date.now()): boolean {
  const n = name.trim().slice(0, 60);
  if (!n) return false;
  const rest = listPresets(kv).filter((p) => p.name !== n);
  return writePresets(kv, [{ name: n, layout, saved: now }, ...rest].slice(0, MAX_PRESETS));
}

export function deletePreset(kv: KV, name: string): boolean {
  return writePresets(kv, listPresets(kv).filter((p) => p.name !== name));
}

/** Rename a preset; false when there's none of that name or the new one is taken. */
export function renamePreset(kv: KV, from: string, to: string): boolean {
  const n = to.trim().slice(0, 60);
  const all = listPresets(kv);
  if (!n || !all.some((p) => p.name === from) || (n !== from && all.some((p) => p.name === n))) return false;
  return writePresets(kv, all.map((p) => (p.name === from ? { ...p, name: n } : p)));
}
