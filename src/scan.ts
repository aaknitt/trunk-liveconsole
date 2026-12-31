// Which of a card's talkgroups is heard. A card listens to one talkgroup, or scans several: the
// recorder can only filter live audio by one system and one talkgroup, so a scanning card is sent
// more than it plays, and this decides what plays. Pure logic: no browser, no clock of its own
// (callers pass `now`, in ms), so it can be tested exactly.
//
//   • "single": one talkgroup, always heard.
//   • "scan": first come, first served. A call plays until it has been quiet for `quietMs`; then
//     the call that has waited longest plays.
//   • "priority": the same, except that a call from a talkgroup of higher priority takes over at
//     once. When it ends the interrupted call goes on if it's still on the air (`resume`; without,
//     it stays dropped until its next call), else the best of what's waiting plays.
//
// A call is on the air while its audio keeps arriving, so this follows the chunks and never needs
// the recorder's list of calls. Talkgroups are `system:tg`, or `recorder|system|tg` on a hub.

export type CardMode = "single" | "scan" | "priority";

export interface ScanTg {
  key: string;
  /** Higher is heard first in priority mode (ignored otherwise). */
  priority: number;
}

export interface ScanOptions {
  mode: CardMode;
  tgs: ScanTg[];
  /** A call is over after this long without audio, ms. */
  quietMs?: number;
  /** Priority mode: go back to a call a higher-priority one interrupted, while it's still on the air. */
  resume?: boolean;
}

/** What to do with the audio of one chunk: play it (`play`), and first throw away what's queued (`cut`). */
export interface Decision {
  play: boolean;
  cut: boolean;
}

/** Talkgroup key: `system:tg` (TRP), or `recorder|system|tg` when a recorder id is set (hub). */
export const tgKey = (system: string, talkgroup: number, recorder?: string) =>
  recorder ? `${recorder}|${system}|${talkgroup}` : `${system}:${talkgroup}`;

/** A talkgroup key's parts. */
export function splitKey(key: string): { recorder?: string; system: string; talkgroup: number } {
  const pipe = key.indexOf("|");
  if (pipe >= 0) {
    const last = key.lastIndexOf("|");
    if (last > pipe) {
      return {
        recorder: key.slice(0, pipe),
        system: key.slice(pipe + 1, last),
        talkgroup: Number(key.slice(last + 1)),
      };
    }
  }
  const i = key.lastIndexOf(":");
  return { system: key.slice(0, i), talkgroup: Number(key.slice(i + 1)) };
}

interface Air {
  first: number;
  last: number;
}

export const QUIET_MS = 1500;
/** How long after a talkgroup last had the audio it can still be held (calls are short). */
export const HOLD_GRACE_MS = 10_000;

export class ScanController {
  private mode: CardMode = "single";
  private priorities = new Map<string, number>();
  private quietMs = QUIET_MS;
  private resume = true;
  /** Calls on the air, by talkgroup. */
  private air = new Map<string, Air>();
  /** Interrupted for good (priority mode without resume), until its call is over. */
  private dropped = new Set<string>();
  private _current: string | null = null;
  private _held: string | null = null;
  /** The talkgroup that last had the audio, and when its audio last arrived (or it was picked). */
  private lastPlayed: { key: string; at: number } | null = null;
  /** The latest time the controller was told of (`feed`, `tick`). */
  private clock = 0;
  private _skipped = new Set<string>();

  constructor(opts: ScanOptions) {
    this.configure(opts);
  }

  /** New talkgroups or mode (an edited card): what's still valid carries on. */
  configure(opts: ScanOptions): void {
    this.mode = opts.mode;
    this.quietMs = opts.quietMs ?? QUIET_MS;
    this.resume = opts.resume ?? true;
    this.priorities = new Map(opts.tgs.map((t) => [t.key, t.priority]));
    for (const k of [...this.air.keys()]) if (!this.priorities.has(k)) this.air.delete(k);
    for (const k of [...this.dropped]) if (!this.priorities.has(k)) this.dropped.delete(k);
    for (const k of [...this._skipped]) if (!this.priorities.has(k)) this._skipped.delete(k);
    if (this._current && !this.priorities.has(this._current)) this._current = null;
    if (this._held && !this.priorities.has(this._held)) this._held = null;
    if (this.lastPlayed && !this.priorities.has(this.lastPlayed.key)) this.lastPlayed = null;
  }

  /** The talkgroup that has the audio now: null when nothing is on the air (a held one included). */
  get current(): string | null {
    return this._current;
  }
  /** The talkgroup held: only it plays, until it's let go. */
  get held(): string | null {
    return this._held;
  }
  /** Talkgroups skipped until the skips are cleared. */
  get skipped(): ReadonlySet<string> {
    return this._skipped;
  }
  /** Whether a hold can be made (or let go of) now: a talkgroup is playing, or played a moment ago. */
  get canHold(): boolean {
    return this._held !== null || this._current !== null || this.recent() !== null;
  }
  /** The talkgroups with a call on the air now. */
  active(now: number): string[] {
    return [...this.air].filter(([, a]) => now - a.last <= this.quietMs).map(([k]) => k);
  }

  /** A chunk of audio of talkgroup `key` arrived at `now`. */
  feed(key: string, now: number): Decision {
    const none: Decision = { play: false, cut: false };
    this.clock = now;
    if (!this.priorities.has(key) || this._skipped.has(key)) return none;

    const a = this.air.get(key);
    if (!a || now - a.last > this.quietMs) {
      this.air.set(key, { first: now, last: now });
      this.dropped.delete(key);
    } else a.last = now;
    this.expire(now);

    const play = (k: string): Decision => {
      this.setCurrent(k, now);
      return { play: true, cut: false };
    };

    if (this._held) return this._held === key ? play(key) : none;
    if (this._current === key) return play(key);
    if (this._current === null) {
      this.setCurrent(this.pick(), now);
      return this._current === key ? play(key) : none;
    }
    // Something else is playing: only a better talkgroup takes over.
    if (this.mode === "priority" && !this.dropped.has(key) && this.rank(key) > this.rank(this._current)) {
      if (!this.resume) this.dropped.add(this._current);
      this.setCurrent(key, now);
      return { play: true, cut: true };
    }
    return none;
  }

  /** Time has passed with no audio of one: calls that went quiet are over, and the next plays. */
  tick(now: number): void {
    this.clock = now;
    this.expire(now);
  }

  /** Hold what's playing (or played in the last few seconds): only it is heard, until `hold(false)`. */
  hold(on: boolean): void {
    if (!on) {
      this._held = null;
      return;
    }
    this._held = this._current ?? this.recent();
  }

  /** Skip talkgroup `key` until the skips are cleared: its audio is dropped, and nothing is asked of the recorder. */
  skip(key: string, now: number): Decision {
    if (!this.priorities.has(key)) return { play: false, cut: false };
    this._skipped.add(key);
    this.air.delete(key);
    this.dropped.delete(key);
    if (this._held === key) this._held = null;
    if (this.lastPlayed?.key === key) this.lastPlayed = null;
    const wasPlaying = this._current === key;
    if (wasPlaying) {
      this._current = null;
      this.expire(now);
    }
    return { play: false, cut: wasPlaying };
  }

  /**
   * Another card plays this talkgroup's call: leave it alone (not a skip: nothing to clear, and
   * the next chunk is asked about again). If it was playing, the next waiting call plays.
   */
  release(key: string, now: number): Decision {
    this.air.delete(key);
    this.dropped.delete(key);
    const wasPlaying = this._current === key;
    if (wasPlaying) {
      this._current = null;
      this.expire(now);
    }
    return { play: false, cut: wasPlaying };
  }

  /** Hear a skipped talkgroup again. */
  unskip(key: string): void {
    this._skipped.delete(key);
  }

  /** Hear every skipped talkgroup again. (A hold is left as it is.) */
  clearSkips(): void {
    this._skipped.clear();
  }

  /** Forget the calls on the air (audio was switched off: it starts afresh). What was skipped stays skipped. */
  reset(): void {
    this.air.clear();
    this.dropped.clear();
    this._current = null;
    this._held = null;
    this.lastPlayed = null;
  }

  private rank(key: string): number {
    return this.mode === "priority" ? (this.priorities.get(key) ?? 0) : 0;
  }

  private expire(now: number): void {
    for (const [k, a] of this.air) {
      if (now - a.last <= this.quietMs) continue;
      this.air.delete(k);
      this.dropped.delete(k);
      if (this._current === k) this._current = null;
    }
    if (this._current === null && this._held === null) this.setCurrent(this.pick(), now);
  }

  /** Give the audio to `key` (or to nobody), remembering who had it last. */
  private setCurrent(key: string | null, now: number): void {
    this._current = key;
    if (key !== null) this.lastPlayed = { key, at: now };
  }

  /** The talkgroup that had the audio within the last few seconds, if it isn't skipped. */
  private recent(): string | null {
    const p = this.lastPlayed;
    return p && !this._skipped.has(p.key) && this.clock - p.at <= HOLD_GRACE_MS ? p.key : null;
  }

  /** The call to play: the highest priority (priority mode), then the one that's waited longest. */
  private pick(): string | null {
    let best: string | null = null;
    for (const [k, a] of this.air) {
      if (this.dropped.has(k) || this._skipped.has(k)) continue;
      if (best === null) {
        best = k;
        continue;
      }
      const b = this.air.get(best)!;
      const r = this.rank(k) - this.rank(best);
      if (r > 0 || (r === 0 && a.first < b.first)) best = k;
    }
    return best;
  }
}
