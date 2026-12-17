// Patches: talkgroups the radio system has joined together, so a call on one (usually on the
// patch's "supergroup") is heard on all of them. The recorder records it once, labelled with one
// talkgroup, and lists the others on the call. Pure.

import { tgKey } from "./scan.ts";

export interface PatchMember {
  talkgroup: number;
  alphaTag: string;
}

/** A patch standing now (`decodeDetail.patches`): the supergroup, and the talkgroups patched into it. */
export interface StandingPatch {
  supergroup: PatchMember;
  members: PatchMember[];
}

/** The patches standing now on each system, as the recorder last said. */
export class PatchBook {
  private bySystem = new Map<string, StandingPatch[]>();

  /** Replace a system's patches. True when they differ from what was there. */
  set(system: string, patches: readonly StandingPatch[]): boolean {
    const next = patches.filter((p) => p?.supergroup && Array.isArray(p.members));
    const before = JSON.stringify(this.bySystem.get(system) ?? []);
    if (before === JSON.stringify(next)) return false;
    if (next.length) this.bySystem.set(system, next);
    else this.bySystem.delete(system);
    return true;
  }

  /** Whether `tg` is in a standing patch (as its supergroup or a member). */
  has(system: string, tg: number): boolean {
    return (this.bySystem.get(system) ?? []).some((p) => p.supergroup.talkgroup === tg || p.members.some((m) => m.talkgroup === tg));
  }

  /** `tg` and every talkgroup patched with it. Just `[tg]` when it's in no patch. */
  group(system: string, tg: number): number[] {
    const all = new Set<number>([tg]);
    for (const p of this.bySystem.get(system) ?? []) {
      if (p.supergroup.talkgroup !== tg && !p.members.some((m) => m.talkgroup === tg)) continue;
      all.add(p.supergroup.talkgroup);
      for (const m of p.members) all.add(m.talkgroup);
    }
    return [...all];
  }
}

/** What a call's talkgroups are: its own, those the recorder lists as patched with it, and those of a patch standing with it. */
export function callTalkgroups(system: string, call: { talkgroup: number; patched?: readonly { talkgroup: number }[] }, book: PatchBook): Set<number> {
  const all = new Set<number>(book.group(system, call.talkgroup));
  for (const p of call.patched ?? []) all.add(p.talkgroup);
  return all;
}

/** The same, as `system:number` keys. */
export const callKeys = (system: string, call: Parameters<typeof callTalkgroups>[1], book: PatchBook): Set<string> => new Set([...callTalkgroups(system, call, book)].map((t) => tgKey(system, t)));
