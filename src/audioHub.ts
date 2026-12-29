// One live-audio connection for every card that wants sound: the recorder is asked once for the
// union of their filters, and each chunk is handed to the cards that might play it. Without that,
// each card opened its own WebSocket and paid again for hello (talkgroups, history, units) and
// for the ongoing status stream — painful over Tailscale with many cards (issue #2).
//
// A recorder that doesn't take `filters` still gets one socket per card (the old behaviour).

import { takesFilters, type ListenWant } from "./cards.ts";
import type { AudioChunk, ClientModule, Recorder } from "./types.ts";

export type WantFn = () => ListenWant;
export type ChunkFn = (chunk: AudioChunk) => void;

interface Client {
  want: WantFn;
  onChunk: ChunkFn;
}

/**
 * Merge what several cards ask to hear into one `listen` argument. A whole-system filter drops
 * any talkgroup-only filter on the same system. An empty list means listen to nothing (`false`).
 */
export function mergeWants(wants: readonly ListenWant[]): ListenWant | false {
  if (wants.length === 0) return false;
  const raw: { system: string; talkgroup?: number }[] = [];
  for (const w of wants) {
    if (w.filters?.length) {
      for (const f of w.filters) raw.push({ system: f.system, ...(f.talkgroup !== undefined ? { talkgroup: f.talkgroup } : {}) });
    } else if (w.system !== undefined && w.talkgroup !== undefined) {
      raw.push({ system: w.system, talkgroup: w.talkgroup });
    } else if (w.system !== undefined) {
      raw.push({ system: w.system });
    } else {
      // A card that asks for everything: the union is everything.
      return {};
    }
  }
  const whole = new Set(raw.filter((f) => f.talkgroup === undefined).map((f) => f.system));
  const seen = new Set<string>();
  const filters: { system: string; talkgroup?: number }[] = [];
  for (const f of raw) {
    if (f.talkgroup !== undefined && whole.has(f.system)) continue;
    const k = f.talkgroup === undefined ? `${f.system}:*` : `${f.system}:${f.talkgroup}`;
    if (seen.has(k)) continue;
    seen.add(k);
    filters.push(f);
  }
  if (filters.length === 1) {
    const f = filters[0];
    return { system: f.system, ...(f.talkgroup !== undefined ? { talkgroup: f.talkgroup } : {}), filters };
  }
  return { filters };
}

/**
 * The page's live-audio sockets: one shared connection when the recorder takes `filters`, else one
 * per card. Cards call {@link set} while their audio is on and {@link remove} when it turns off.
 */
export class AudioHub {
  private clients = new Map<string, Client>();
  /** Shared socket (recorders that take filters). */
  private shared: Recorder | null = null;
  /** Per-card sockets (older recorders). */
  private each = new Map<string, Recorder>();
  private filter = "";
  private offConfig: (() => void) | null = null;

  constructor(
    private mod: ClientModule,
    private meta: Recorder,
    /** Resolve a short name to a system id for TRP 0.8.3+ `listen`. */
    private idOf: (system: string) => number | undefined,
  ) {}

  /** True when cards share one audio WebSocket. */
  get sharing(): boolean {
    return takesFilters(this.meta.capabilities);
  }

  /** A card wants live audio: `want` is re-read whenever the hub rebuilds its listen. */
  set(id: string, want: WantFn, onChunk: ChunkFn): void {
    this.clients.set(id, { want, onChunk });
    this.sync();
  }

  remove(id: string): void {
    if (!this.clients.delete(id)) return;
    this.each.get(id)?.listen(false);
    this.each.get(id)?.close();
    this.each.delete(id);
    this.sync();
  }

  /** Patches or config changed: rebuild what the shared socket asks for. */
  refresh(): void {
    this.sync();
  }

  dispose(): void {
    this.clients.clear();
    this.closeShared();
    this.closeEach();
  }

  private sync(): void {
    if (this.clients.size === 0) {
      this.closeShared();
      this.closeEach();
      return;
    }
    if (this.sharing) {
      this.closeEach();
      this.ensureShared();
      this.applyShared();
    } else {
      this.closeShared();
      this.applyEach();
    }
  }

  private ensureShared(): void {
    if (this.shared) return;
    const rec = new this.mod.TrunkClient();
    this.shared = rec;
    this.filter = "";
    rec.on("audio", (chunk: AudioChunk) => {
      for (const c of this.clients.values()) c.onChunk(chunk);
    });
    // System ids arrive with config; a card on from the start can be ahead of them.
    this.offConfig = this.meta.on("config", () => this.applyShared());
  }

  private applyShared(): void {
    if (!this.shared) return;
    const merged = mergeWants([...this.clients.values()].map((c) => c.want()));
    const want = merged === false ? false : this.mod.systemId ? this.byId(merged) : merged;
    const f = JSON.stringify(want);
    if (f === this.filter) return;
    this.filter = f;
    this.shared.listen(want === false ? false : want);
  }

  private applyEach(): void {
    for (const [id, c] of this.clients) {
      let rec = this.each.get(id);
      if (!rec) {
        rec = new this.mod.TrunkClient();
        this.each.set(id, rec);
        const onChunk = c.onChunk;
        rec.on("audio", (chunk: AudioChunk) => onChunk(chunk));
      }
      const named = c.want();
      const want = this.mod.systemId ? this.byId(named) : named;
      rec.listen(want);
    }
    for (const id of [...this.each.keys()]) {
      if (!this.clients.has(id)) {
        this.each.get(id)?.listen(false);
        this.each.get(id)?.close();
        this.each.delete(id);
      }
    }
  }

  private byId(want: ListenWant) {
    const idOf = this.idOf;
    const byId = <T extends { system?: string }>(f: T) => ({ ...f, system: f.system === undefined ? undefined : (idOf(f.system) ?? 0) });
    return { ...byId(want), ...(want.filters && { filters: want.filters.map(byId) }) };
  }

  private closeShared(): void {
    this.offConfig?.();
    this.offConfig = null;
    this.shared?.listen(false);
    this.shared?.close();
    this.shared = null;
    this.filter = "";
  }

  private closeEach(): void {
    for (const rec of this.each.values()) {
      rec.listen(false);
      rec.close();
    }
    this.each.clear();
  }
}
