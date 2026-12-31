// Small helpers for showing what the recorder says. Pure.

import type { HostLiveSnapshot } from "./host.ts";
import type { CallEntry, CallView, Recorder } from "./types.ts";

/** A system's colour: the same one every time, from the categorical set the recorder's own pages use. */
export function systemColor(shortName: string): string {
  let h = 0;
  for (const ch of shortName) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return `var(--cat-${(h % 6) + 1})`;
}

export const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;

export const mhzOf = (hz: number) => (hz ? `${(hz / 1e6).toFixed(4)} MHz` : "—");

/** A talkgroup's name where the recorder knows it, else "TG 101". */
export function tgName(meta: Recorder, system: string, tg: number): string {
  return meta.talkgroups(system).get(tg)?.alphaTag || `TG ${tg}`;
}

/** A radio by its name where there is one, else its ID. */
export function unitLabel(meta: Recorder, system: string, unit: number, tag = ""): string {
  return meta.unitName(system, unit) || tag || String(unit);
}

/** Who is talking on a call on the air now: the last radio heard. */
export function talkerOf(meta: Recorder, c: CallView): string {
  const unit = c.sources.at(-1);
  return unit === undefined ? "" : unitLabel(meta, c.systemName, unit);
}

/** Who is talking: the last radio's name from the live snapshot, else its id. */
export function hostTalker(snap: HostLiveSnapshot, call: { systemName: string; sources: number[] }): string {
  const unit = call.sources.at(-1);
  if (unit === undefined) return "";
  return snap.units[call.systemName]?.[String(unit)] || String(unit);
}

/** The label of a recorded call: its talkgroup's name. */
export const entryName = (e: CallEntry) => e.record.talkgroup_tag || `TG ${e.record.talkgroup}`;

/** Every system the recorder has, by short name (those that record, and any a call came from). */
export function systemNames(meta: Recorder): string[] {
  const names = new Set<string>();
  for (const s of meta.config?.systems ?? []) if (s.enabled !== false) names.add(s.shortName);
  for (const s of meta.config?.conventional ?? []) if (s.enabled !== false) names.add(s.shortName);
  for (const n of meta.status?.systemNames ?? []) if (n) names.add(n);
  return [...names].sort();
}
