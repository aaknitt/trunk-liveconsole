// Who plays a call, when several cards would: so a call is heard once, not once per card (which
// sounds like an echo, a little apart in time).
//
// A call is one thing to hear, whatever talkgroups it is for (a patch joins several). When more
// than one card wants it:
//   1. A card dedicated to one of its talkgroups (a "one talkgroup" card with its audio live)
//      plays it. If several are, the first in the layout does.
//   2. Otherwise the scan card that began playing it first keeps it.
// Every other card leaves the call alone: a scan card moves on as if it weren't there (nothing
// the user skipped, nothing to clear), a dedicated card says where it is playing.
//
// Pure: the cards report themselves, and ask.

import { QUIET_MS } from "./scan.ts";

export interface ArbiterCard {
  name: string;
  /** Its place in the layout: lower is earlier. */
  order: number;
  /** The one talkgroup of a one-talkgroup card (`system:number`); null for a scan card. */
  single: string | null;
  /** Its audio is on, connected and not replaying: it could be heard playing the call. */
  live: boolean;
}

interface Claim {
  card: string;
  last: number;
}

export class PlayArbiter {
  private cards = new Map<string, ArbiterCard>();
  private claims = new Map<number, Claim>();

  constructor(private quietMs = QUIET_MS) {}

  update(id: string, card: ArbiterCard): void {
    this.cards.set(id, card);
  }

  remove(id: string): void {
    this.cards.delete(id);
    for (const [call, c] of this.claims) if (c.card === id) this.claims.delete(call);
  }

  name(id: string): string {
    return this.cards.get(id)?.name ?? "another card";
  }

  /**
   * The card that plays call `callId` (for talkgroups `keys`) instead of `card`, or null when
   * `card` may play it. Asking changes nothing; see `claim`.
   */
  playsElsewhere(card: string, callId: number, keys: ReadonlySet<string>, now: number): string | null {
    let best: [string, ArbiterCard] | null = null;
    for (const entry of this.cards) {
      const [, c] = entry;
      if (c.single === null || !c.live || !keys.has(c.single)) continue;
      if (!best || c.order < best[1].order) best = entry;
    }
    if (best) return best[0] === card ? null : best[0];

    const claim = this.claims.get(callId);
    if (claim && claim.card !== card && now - claim.last <= this.quietMs && this.cards.get(claim.card)?.live) return claim.card;
    return null;
  }

  /** `card` is playing call `callId` (its audio just went to the speakers). */
  claim(card: string, callId: number, now: number): void {
    this.claims.set(callId, { card, last: now });
    if (this.claims.size > 64) for (const [id, c] of this.claims) if (now - c.last > this.quietMs * 20) this.claims.delete(id);
  }
}
