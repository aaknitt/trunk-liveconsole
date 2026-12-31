// ConsoleHost backed by Trunk Recorder Pro's client.js (single recorder).

import { AudioHub } from "../audioHub.ts";
import { systemNames } from "../format.ts";
import type {
  ChunkHandler,
  ConsoleHost,
  HostCatalog,
  HostChunk,
  HostFeatures,
  HostLiveSnapshot,
  HostPlayer,
  ListenWantFn,
} from "../host.ts";
import { PatchBook, type StandingPatch } from "../patches.ts";
import { systemNameOf } from "../recorder.ts";
import type { AudioChunk, CallEntry, ClientModule, Recorder } from "../types.ts";

const FEATURES: HostFeatures = {
  multiRecorder: false,
  activeOnly: false,
  showAdmin: false,
  recordingPhase: true,
  autoAllowAudio: typeof navigator !== "undefined" && /LiveConsoleApp\//.test(navigator.userAgent),
};

export class TrpHost implements ConsoleHost {
  readonly features = FEATURES;
  readonly book = new PatchBook();
  private hub: AudioHub;
  private listeners = new Set<() => void>();
  private offs: (() => void)[] = [];

  constructor(
    private mod: ClientModule,
    private meta: Recorder,
  ) {
    const idOf = (s: string) => {
      const { systems = [], conventional = [] } = meta.config ?? {};
      return [...systems, ...conventional].find((x) => x.shortName === s)?.id;
    };
    this.hub = new AudioHub(mod, meta, idOf);

    const bump = () => {
      for (const l of this.listeners) l();
    };
    this.offs.push(meta.on("status", bump));
    this.offs.push(meta.on("history", bump));
    this.offs.push(meta.on("connection", () => {
      this.hub.refresh();
      bump();
    }));
    this.offs.push(meta.on("config", bump));
    this.offs.push(
      meta.on("decodeDetail", (m: { system: string; patches?: StandingPatch[] }) => {
        if (this.book.set(m.system, m.patches ?? [])) {
          this.hub.refresh();
          bump();
        }
      }),
    );
  }

  get connected(): boolean {
    return this.meta.connected;
  }

  get exited(): boolean {
    return this.meta.exited;
  }

  get phase(): { phase: string; error: string | null } {
    return this.meta.phase;
  }

  /** The underlying TRP meta client (Card UI that still needs Recorder-shaped helpers). */
  get recorder(): Recorder {
    return this.meta;
  }

  get clientModule(): ClientModule {
    return this.mod;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  catalog(): HostCatalog {
    const systems = systemNames(this.meta).map((shortName) => ({ shortName }));
    const talkgroups = [];
    for (const shortName of systemNames(this.meta)) {
      for (const [n, info] of this.meta.talkgroups(shortName)) {
        if (info.ignore) continue;
        talkgroups.push({
          system: shortName,
          talkgroup: n,
          alphaTag: info.alphaTag,
          description: info.description,
          tag: info.tag,
          group: info.group,
        });
      }
    }
    return {
      recorders: [{ id: "", connected: this.meta.connected, name: "Recorder" }],
      systems,
      talkgroups,
    };
  }

  live(): HostLiveSnapshot {
    const units: Record<string, Record<string, string>> = {};
    const calls = this.meta.calls.map((c) => {
      for (const u of c.sources) {
        const name = this.meta.unitName(c.systemName, u);
        if (name) {
          units[c.systemName] ??= {};
          units[c.systemName][String(u)] = name;
        }
      }
      return {
        id: c.id,
        system: c.systemName,
        talkgroup: c.talkgroup,
        alphaTag: c.alphaTag,
        freqHz: c.freqHz,
        state: c.state,
        reason: c.reason,
        encrypted: c.encrypted,
        decrypted: c.decrypted,
        emergency: c.emergency,
        startS: c.startS,
        sources: c.sources,
        patched: c.patched,
      };
    });
    return { nowS: this.meta.status?.nowS ?? 0, calls, units };
  }

  history(): CallEntry[] {
    return this.meta.history;
  }

  patches(_recorder: string | undefined, system: string): StandingPatch[] {
    return this.book.get(system);
  }

  tgName(system: string, tg: number): string {
    return this.meta.talkgroups(system).get(tg)?.alphaTag || `TG ${tg}`;
  }

  unitName(system: string, unit: number): string {
    return this.meta.unitName(system, unit);
  }

  queryCalls(query: { system?: string; talkgroup?: number; limit?: number; cursor?: string }) {
    return this.meta.queryCalls(query);
  }

  callUrl(entry: CallEntry, ext?: "wav" | "m4a" | "json"): string {
    return this.meta.callUrl(entry, ext);
  }

  setListen(cardId: string, want: ListenWantFn, onChunk: ChunkHandler): void {
    this.hub.set(cardId, want, (chunk: AudioChunk) => {
      const system = systemNameOf(this.meta, chunk.system);
      if (!system) return;
      onChunk({
        system,
        talkgroup: chunk.talkgroup,
        callId: chunk.callId,
        pcm: chunk.samples,
        raw: chunk,
      });
    });
  }

  removeListen(cardId: string): void {
    this.hub.remove(cardId);
  }

  refreshListen(): void {
    this.hub.refresh();
  }

  setDecodeSystems(systems: string[]): void {
    this.meta.subscribe(systems.map((s) => `decode:${s}`));
  }

  ensureAudio(): void {
    const ctx = this.mod.audioOut();
    (globalThis as unknown as { __liveconsoleAudioCtx?: AudioContext }).__liveconsoleAudioCtx = ctx;
  }

  createPlayer(output: AudioNode): HostPlayer {
    const player = new this.mod.LivePlayer({ followCall: false, output });
    void player.resume().catch(() => {});
    return {
      play(chunk: HostChunk) {
        if (chunk.raw) player.play(chunk.raw as AudioChunk);
        else {
          player.play({
            system: 0,
            callId: chunk.callId,
            talkgroup: chunk.talkgroup,
            samples: chunk.pcm,
          });
        }
      },
      stop: () => player.stop(),
      resume: () => player.resume(),
    };
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.listeners.clear();
    this.hub.dispose();
  }
}
