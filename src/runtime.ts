// A card's sound: its own audio connection (opened only while its audio is on), the scan logic
// that picks what plays, its volume and pan, and the replay of a recorded call. The card's face
// (components/Card.tsx) shows what this reports and tells it what to do; none of the Web Audio
// lives anywhere else.
//
//   live audio  → audio connection (the recorder sends just this card's) → ScanController gate
//               → LivePlayer → input gain (volume) → panner → the page's output
//   a recording → <audio> element ────────────────────────────────────↗
//
// Turning audio off closes the audio connection, so the recorder stops sending it at all; the
// card's metadata comes from the shared `meta` connection and carries on.

import type { PlayArbiter } from "./arbiter.ts";
import { cardName, keyOf, listenWant, matchedKey, scanOptions, wantById, type CardConfig } from "./cards.ts";
import { tgName } from "./format.ts";
import { callTalkgroups, type PatchBook } from "./patches.ts";
import { systemNameOf } from "./recorder.ts";
import { ScanController, tgKey } from "./scan.ts";
import type { AudioChunk, CallEntry, ClientModule, LivePlayerLike, Recorder } from "./types.ts";

export interface RuntimeState {
  /** Its audio connection is open: the recorder is sending it live audio. */
  listening: boolean;
  /** The talkgroup (`system:number`) that has the audio now. */
  current: string | null;
  held: string | null;
  skipped: string[];
  canHold: boolean;
  /** The recorded call being played (its path). */
  replaying: string | null;
  replayError: string | null;
}

export interface Levels {
  audio: boolean;
  muted: boolean;
  /** The card's place in the layout (the first of two cards for one talkgroup plays it). */
  order: number;
}

/** What the cards of a page share: who plays each call, and the patches standing. */
export interface Shared {
  arbiter: PlayArbiter;
  book: PatchBook;
}

interface Output {
  ctx: AudioContext;
  /** The card's volume: live audio and replays both go through it. */
  input: GainNode;
  pan: StereoPannerNode;
}

const TICK_MS = 250;

export class CardRuntime {
  private controller: ScanController;
  private audio: Recorder | null = null;
  private player: LivePlayerLike | null = null;
  private out: Output | null = null;
  private el: HTMLAudioElement | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private filter = "";
  private offConfig: (() => void) | null = null;
  private muted = false;
  private order = 0;
  state: RuntimeState = { listening: false, current: null, held: null, skipped: [], canHold: false, replaying: null, replayError: null };

  constructor(
    private mod: ClientModule,
    private meta: Recorder,
    private cfg: CardConfig,
    private shared: Shared,
  ) {
    this.controller = new ScanController(scanOptions(cfg));
    this.syncArbiter();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The card's settings changed, or its audio was switched: make the sound match. Cheap to repeat. */
  configure(cfg: CardConfig, levels: Levels): void {
    this.cfg = cfg;
    this.muted = levels.muted;
    this.order = levels.order;
    this.controller.configure(scanOptions(cfg));
    this.applyLevels();
    if (levels.audio && !this.audio) this.startAudio();
    else if (!levels.audio && this.audio) this.stopAudio();
    else if (this.audio) {
      // (Edited while on: ask for what it needs now.)
      this.ask();
    }
    this.syncArbiter();
    this.refresh();
  }

  // ── scanning ───────────────────────────────────────────────────────────────

  hold(on: boolean): void {
    this.controller.hold(on);
    this.refresh();
  }

  /** Skip a talkgroup until the skips are cleared. Nothing is asked of the recorder. */
  skip(key: string): void {
    if (this.controller.skip(key, performance.now()).cut) this.cut();
    this.refresh();
  }

  unskip(key: string): void {
    this.controller.unskip(key);
    this.refresh();
  }

  /** Hear every skipped talkgroup again. */
  clearSkips(): void {
    this.controller.clearSkips();
    this.refresh();
  }

  // ── recorded calls ─────────────────────────────────────────────────────────

  /** Play a recorded call through this card's volume and pan (live audio waits while it does); again: stop. */
  replay(entry: CallEntry): void {
    if (this.state.replaying === entry.path) return this.stopReplay();
    const out = this.ensureOutput();
    if (!this.el) {
      const el = (this.el = new Audio());
      el.preload = "auto";
      out.ctx.createMediaElementSource(el).connect(out.input);
      el.onended = () => this.endReplay(null);
      el.onerror = () => this.endReplay("That recording can't be played (its audio may be gone).");
    }
    this.cut();
    this.el.src = this.meta.callUrl(entry, "m4a");
    this.set({ replaying: entry.path, replayError: null });
    this.el.play().catch((e: unknown) => {
      if (e instanceof DOMException && e.name === "AbortError") return;
      this.endReplay("The browser wouldn't play it: click the page, then try again.");
    });
  }

  stopReplay(): void {
    this.el?.pause();
    this.endReplay(null);
  }

  private endReplay(error: string | null): void {
    if (!this.state.replaying && !error) return;
    this.set({ replaying: null, replayError: error });
  }

  // ── levels ─────────────────────────────────────────────────────────────────

  private applyLevels(): void {
    const o = this.out;
    if (!o) return;
    const t = o.ctx.currentTime;
    o.input.gain.setTargetAtTime(this.muted ? 0 : this.cfg.volume, t, 0.015);
    o.pan.pan.setTargetAtTime(this.cfg.pan, t, 0.015);
  }

  private ensureOutput(): Output {
    if (this.out) return this.out;
    const ctx = this.mod.audioOut();
    const input = ctx.createGain();
    const pan = ctx.createStereoPanner();
    input.connect(pan).connect(ctx.destination);
    this.out = { ctx, input, pan };
    this.applyLevels();
    return this.out;
  }

  // ── live audio ─────────────────────────────────────────────────────────────

  private startAudio(): void {
    const out = this.ensureOutput();
    this.player = new this.mod.LivePlayer({ followCall: false, output: out.input });
    void this.player.resume().catch(() => {});
    const rec = new this.mod.TrunkClient();
    this.audio = rec;
    this.filter = "";
    this.ask();
    // (The systems' ids come with the config, which a card on from the start is ahead of.)
    this.offConfig = this.meta.on("config", () => this.ask());
    rec.on("audio", (chunk: AudioChunk) => this.onChunk(chunk));
    this.timer = setInterval(() => {
      this.controller.tick(performance.now());
      this.refresh();
    }, TICK_MS);
    this.set({ listening: true });
  }

  /** Ask the recorder for the card's live audio, if that isn't what it was last asked for. */
  private ask(): void {
    const named = listenWant(this.cfg, this.shared.book);
    const { systems = [], conventional = [] } = this.meta.config ?? {};
    // A recorder from before 0.8.3 is asked by short name.
    const want = this.mod.systemId ? wantById(named, (s) => [...systems, ...conventional].find((x) => x.shortName === s)?.id) : named;
    const f = JSON.stringify(want);
    if (f === this.filter) return;
    this.filter = f;
    this.audio?.listen(want);
  }

  private stopAudio(): void {
    this.offConfig?.();
    this.offConfig = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // (Closing the connection ends its listening: the recorder sends nothing more.)
    this.audio?.listen(false);
    this.audio?.close();
    this.audio = null;
    this.player?.stop();
    this.player = null;
    this.controller.reset();
    this.set({ listening: false });
    this.refresh();
  }

  private onChunk(chunk: AudioChunk): void {
    if (!this.player || this.state.replaying) return;
    const system = systemNameOf(this.meta, chunk.system);
    if (!system) return;
    const now = performance.now();
    // The call's talkgroups: its own, and those patched with it (the recorder lists them on the
    // call, and says which patches stand). A patched call is for this card if any is its own.
    const call = this.meta.calls.find((c) => c.id === chunk.callId);
    const tgs = callTalkgroups(system, { talkgroup: chunk.talkgroup, patched: call?.patched }, this.shared.book);
    const key = matchedKey(this.cfg, system, chunk.talkgroup, tgs);
    if (key === null) return;
    // Heard once: if another card plays this call, leave it to that card.
    const keys = new Set([...tgs].map((t) => tgKey(system, t)));
    if (this.shared.arbiter.playsElsewhere(this.cfg.id, chunk.callId, keys, now) !== null) {
      if (this.controller.release(key, now).cut) this.cut();
      this.refresh();
      return;
    }
    const d = this.controller.feed(key, now);
    if (d.cut) this.cut();
    if (d.play) {
      this.shared.arbiter.claim(this.cfg.id, chunk.callId, now);
      this.player.play(chunk);
    }
    this.refresh();
  }

  /** Throw away what's queued to play (another call takes over, or the call is skipped). */
  private cut(): void {
    if (!this.player) return;
    this.player.stop();
    void this.player.resume().catch(() => {});
  }

  // ── state ──────────────────────────────────────────────────────────────────

  private refresh(): void {
    const c = this.controller;
    this.set({ current: c.current, held: c.held, skipped: [...c.skipped], canHold: c.canHold });
  }

  private set(patch: Partial<RuntimeState>): void {
    const next = { ...this.state, ...patch };
    const same = (Object.keys(next) as (keyof RuntimeState)[]).every((k) => (Array.isArray(next[k]) ? JSON.stringify(next[k]) === JSON.stringify(this.state[k]) : next[k] === this.state[k]));
    if (same) return;
    this.state = next;
    this.syncArbiter();
    for (const l of this.listeners) l();
  }

  /** Tell the other cards what this one is, so that a call is played by one of them. */
  private syncArbiter(): void {
    const c = this.cfg;
    this.shared.arbiter.update(c.id, {
      name: cardName(c, (s, n) => tgName(this.meta, s, n)),
      order: this.order,
      single: c.mode === "single" && c.talkgroups[0] ? keyOf(c.talkgroups[0]) : null,
      live: this.state.listening && !this.state.replaying,
    });
  }

  /** The card is gone: stop everything it holds. */
  dispose(): void {
    this.stopAudio();
    this.shared.arbiter.remove(this.cfg.id);
    if (this.el) {
      this.el.pause();
      this.el.removeAttribute("src");
      this.el = null;
    }
    this.out?.input.disconnect();
    this.out?.pan.disconnect();
    this.out = null;
    this.listeners.clear();
  }
}
