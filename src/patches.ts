// Patches: talkgroups the radio system has joined together, so a call on one (usually on the
// patch's "supergroup") is heard on all of them. The recorder records it once, labelled with one
// talkgroup, and lists the others on the call. Pure.

import { tgKey } from "./scan.ts";

export interface PatchMember {
  talkgroup: number;
  alphaTag?: string;
}

/** A patch standing now (`decodeDetail.patches`): the supergroup, and the talkgroups patched into it. */
export interface StandingPatch {
  supergroup: PatchMember;
  members: PatchMember[];
}

/** Scope key: `system`, or `recorder|system` on a multi-recorder hub. */
export const patchScope = (system: string, recorder?: string) => (recorder ? `${recorder}|${system}` : system);

/** The patches standing now on each system, as the recorder last said. */
export class PatchBook {
  private bySystem = new Map<string, StandingPatch[]>();

  /** Replace a system's patches. True when they differ from what was there. */
  set(system: string, patches: readonly StandingPatch[], recorder?: string): boolean {
    const k = patchScope(system, recorder);
    const next = patches.filter((p) => p?.supergroup && Array.isArray(p.members));
    const before = JSON.stringify(this.bySystem.get(k) ?? []);
    if (before === JSON.stringify(next)) return false;
    if (next.length) this.bySystem.set(k, next);
    else this.bySystem.delete(k);
    return true;
  }

  get(system: string, recorder?: string): StandingPatch[] {
    return this.bySystem.get(patchScope(system, recorder)) ?? [];
  }

  /** Whether `tg` is in a standing patch (as its supergroup or a member). */
  has(system: string, tg: number, recorder?: string): boolean {
    return (this.bySystem.get(patchScope(system, recorder)) ?? []).some(
      (p) => p.supergroup.talkgroup === tg || p.members.some((m) => m.talkgroup === tg),
    );
  }

  /** `tg` and every talkgroup patched with it. Just `[tg]` when it's in no patch. */
  group(system: string, tg: number, recorder?: string): number[] {
    const all = new Set<number>([tg]);
    for (const p of this.bySystem.get(patchScope(system, recorder)) ?? []) {
      if (p.supergroup.talkgroup !== tg && !p.members.some((m) => m.talkgroup === tg)) continue;
      all.add(p.supergroup.talkgroup);
      for (const m of p.members) all.add(m.talkgroup);
    }
    return [...all];
  }
}

/** What a call's talkgroups are: its own, those the recorder lists as patched with it, and those of a patch standing with it. */
export function callTalkgroups(
  system: string,
  call: { talkgroup: number; patched?: readonly { talkgroup: number }[] },
  book: PatchBook,
  recorder?: string,
): Set<number> {
  const all = new Set<number>(book.group(system, call.talkgroup, recorder));
  for (const p of call.patched ?? []) all.add(p.talkgroup);
  return all;
}

/** The same, as talkgroup keys (`system:tg` or `recorder|system|tg`). */
export const callKeys = (
  system: string,
  call: Parameters<typeof callTalkgroups>[1],
  book: PatchBook,
  recorder?: string,
): Set<string> => new Set([...callTalkgroups(system, call, book, recorder)].map((t) => tgKey(system, t, recorder)));
