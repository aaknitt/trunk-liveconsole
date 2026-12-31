// A card's sound: live audio from the Host, the scan logic that picks what plays, its volume and
// pan, and the replay of a recorded call. The card's face shows what this reports.

import { PlayArbiter } from "./arbiter.ts";
import { cardName, keyOf, listenWant, matchedKey, scanOptions, type CardConfig } from "./cards.ts";
import type { ConsoleHost, HostChunk, HostPlayer } from "./host.ts";
import { callKeys, callTalkgroups, type PatchBook } from "./patches.ts";
import { ScanController, tgKey } from "./scan.ts";
import type { CallEntry } from "./types.ts";

export interface RuntimeState {
  listening: boolean;
  current: string | null;
  held: string | null;
  skipped: string[];
  canHold: boolean;
  replaying: string | null;
  replayError: string | null;
}

export interface Levels {
  audio: boolean;
  muted: boolean;
  order: number;
}

/** What the cards of a page share. */
export interface Shared {
  arbiter: PlayArbiter;
  book: PatchBook;
  host: ConsoleHost;
}

interface Output {
  ctx: AudioContext;
  input: GainNode;
  pan: StereoPannerNode;
}

const TICK_MS = 250;

export class CardRuntime {
  private controller: ScanController;
  private player: HostPlayer | null = null;
  private out: Output | null = null;
  private el: HTMLAudioElement | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();
  private muted = false;
  private order = 0;
  private audioOn = false;
  state: RuntimeState = {
    listening: false,
    current: null,
    held: null,
    skipped: [],
    canHold: false,
    replaying: null,
    replayError: null,
  };

  constructor(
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

  configure(cfg: CardConfig, levels: Levels): void {
    this.cfg = cfg;
    this.muted = levels.muted;
    this.order = levels.order;
    this.controller.configure(scanOptions(cfg));
    this.applyLevels();
    if (levels.audio && !this.audioOn) this.startAudio();
    else if (!levels.audio && this.audioOn) this.stopAudio();
    else if (this.audioOn) {
      this.shared.host.setListen(this.cfg.id, () => listenWant(this.cfg, this.shared.book), (c) => this.onChunk(c));
    }
    this.syncArbiter();
    this.refresh();
  }

  hold(on: boolean): void {
    this.controller.hold(on);
    this.refresh();
  }

  skip(key: string): void {
    if (this.controller.skip(key, performance.now()).cut) this.cut();
    this.refresh();
  }

  unskip(key: string): void {
    this.controller.unskip(key);
    this.refresh();
  }

  clearSkips(): void {
    this.controller.clearSkips();
    this.refresh();
  }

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
    this.el.src = this.shared.host.callUrl(entry, this.shared.host.features.multiRecorder ? "wav" : "m4a");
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

  private applyLevels(): void {
    const o = this.out;
    if (!o) return;
    const t = o.ctx.currentTime;
    o.input.gain.setTargetAtTime(this.muted ? 0 : this.cfg.volume, t, 0.015);
    o.pan.pan.setTargetAtTime(this.cfg.pan, t, 0.015);
  }

  private ensureOutput(): Output {
    if (this.out) return this.out;
    this.shared.host.ensureAudio();
    const ctx = (globalThis as unknown as { __liveconsoleAudioCtx?: AudioContext }).__liveconsoleAudioCtx;
    if (!ctx) throw new Error("host.ensureAudio did not provide an AudioContext");
    if (ctx.state === "suspended") void ctx.resume();
    const input = ctx.createGain();
    const pan = ctx.createStereoPanner();
    input.connect(pan).connect(ctx.destination);
    this.out = { ctx, input, pan };
    this.applyLevels();
    return this.out;
  }

  private startAudio(): void {
    const out = this.ensureOutput();
    this.player = this.shared.host.createPlayer(out.input);
    this.audioOn = true;
    this.shared.host.setListen(this.cfg.id, () => listenWant(this.cfg, this.shared.book), (c) => this.onChunk(c));
    this.timer = setInterval(() => {
      this.controller.tick(performance.now());
      this.refresh();
    }, TICK_MS);
    this.set({ listening: true });
  }

  private stopAudio(): void {
    this.shared.host.removeListen(this.cfg.id);
    this.audioOn = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.player?.stop();
    this.player = null;
    this.controller.reset();
    this.set({ listening: false });
    this.refresh();
  }

  private onChunk(chunk: HostChunk): void {
    if (!this.player || this.state.replaying) return;
    const now = performance.now();
    const recorder = chunk.recorder ?? this.cfg.talkgroups[0]?.recorder;
    const live = this.shared.host.live(recorder);
    const call = live.calls.find((c) => c.id === chunk.callId);
    const tgs = callTalkgroups(chunk.system, { talkgroup: chunk.talkgroup, patched: call?.patched }, this.shared.book, recorder);
    const key = matchedKey(this.cfg, chunk.system, chunk.talkgroup, tgs, recorder);
    if (key === null) return;
    const keys = callKeys(chunk.system, { talkgroup: chunk.talkgroup, patched: call?.patched }, this.shared.book, recorder);
    if (this.shared.arbiter.playsElsewhere(this.cfg.id, chunk.callId, keys, now) !== null) {
      if (this.controller.release(key, now).cut) this.cut();
      this.refresh();
      return;
    }
    const d = this.controller.feed(key, now);
    if (d.cut) this.cut();
    if (d.play) {
      this.shared.arbiter.claim(this.cfg.id, chunk.callId, now);
      // Mute = gain 0, still schedule (0.1.4); levels already applied.
      this.player.play(chunk);
    }
    this.refresh();
  }

  private cut(): void {
    if (!this.player) return;
    this.player.stop();
    void this.player.resume().catch(() => {});
  }

  private refresh(): void {
    const c = this.controller;
    this.set({ current: c.current, held: c.held, skipped: [...c.skipped], canHold: c.canHold });
  }

  private set(patch: Partial<RuntimeState>): void {
    const next = { ...this.state, ...patch };
    const same = (Object.keys(next) as (keyof RuntimeState)[]).every((k) =>
      Array.isArray(next[k]) ? JSON.stringify(next[k]) === JSON.stringify(this.state[k]) : next[k] === this.state[k],
    );
    if (same) return;
    this.state = next;
    this.syncArbiter();
    for (const l of this.listeners) l();
  }

  private syncArbiter(): void {
    const c = this.cfg;
    const rec = c.talkgroups[0]?.recorder;
    this.shared.arbiter.update(c.id, {
      name: cardName(c, (s, n) => this.shared.host.tgName(s, n, rec)),
      order: this.order,
      single: c.mode === "single" && c.talkgroups[0] ? keyOf(c.talkgroups[0]) : null,
      live: this.state.listening && !this.state.replaying,
    });
  }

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

export { tgKey };
