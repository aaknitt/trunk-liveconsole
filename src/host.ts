// What a Live Console page needs from wherever it runs: a Trunk Recorder Pro
// interface, or a Live Console Hub. Cards, scan, arbiter, and UI stay the same;
// each flavor supplies a Host.

import type { ListenWant } from "./cards.ts";
import type { PatchBook, StandingPatch } from "./patches.ts";
import type { CallEntry } from "./types.ts";

/** UI / behaviour switches for the shell that embeds the console. */
export interface HostFeatures {
  /** Cards pick a recorder; talkgroups carry `recorder`. */
  multiRecorder: boolean;
  /** Layouts ▾ can toggle "Active cards only" (bandwidth). */
  activeOnly: boolean;
  /** Show an Admin link in the top bar. */
  showAdmin: boolean;
  /** Show "recorder isn't recording" from `phase`. */
  recordingPhase: boolean;
  /** Skip the click-to-start audio banner (e.g. Android WebView). */
  autoAllowAudio: boolean;
  /** Status pill label when connected (default "Recording" / phase). */
  connectedLabel?: string;
  adminHref?: string;
  /** Optional Setup / docs link next to Admin (hub). */
  docsHref?: string;
}

/** Signed-in hub user (absent on TRP / auth-off). */
export interface HostAccount {
  id: string;
  email?: string;
  name?: string;
  hubAdmin?: boolean;
}

export interface HostRecorderRef {
  id: string;
  connected: boolean;
  name?: string;
}

export interface HostSystemRef {
  shortName: string;
  name?: string;
  recorder?: string;
  enabled?: boolean;
}

export interface HostTalkgroup {
  system: string;
  talkgroup: number;
  recorder?: string;
  alphaTag?: string;
  description?: string;
  tag?: string;
  group?: string;
}

export interface HostCatalog {
  recorders: HostRecorderRef[];
  systems: HostSystemRef[];
  talkgroups: HostTalkgroup[];
}

/** A call on the air, normalized for the console (system is always a short name). */
export interface HostLiveCall {
  id: number;
  system: string;
  talkgroup: number;
  recorder?: string;
  alphaTag?: string;
  freqHz?: number;
  state?: string;
  reason?: string | null;
  encrypted?: boolean;
  decrypted?: boolean;
  emergency?: boolean;
  startS?: number;
  sources: number[];
  patched?: { talkgroup: number; alphaTag?: string }[];
}

/** PCM handed to a card's runtime (system already resolved to a short name). */
export interface HostChunk {
  system: string;
  talkgroup: number;
  callId: number;
  pcm: Float32Array;
  recorder?: string;
  /** TRP LivePlayer path: original chunk when the player needs system index. */
  raw?: unknown;
}

export interface HostLiveSnapshot {
  recorder?: string;
  nowS: number;
  calls: HostLiveCall[];
  /** system → unit id → name */
  units: Record<string, Record<string, string>>;
}

/** Plays live PCM for one card (TRP LivePlayer or hub CardPlayer). */
export interface HostPlayer {
  play(chunk: HostChunk): void;
  stop(): void;
  resume(): Promise<void>;
}

export type ListenWantFn = () => ListenWant;
export type ChunkHandler = (chunk: HostChunk) => void;

/**
 * Backend for the shared console. Pure UI never imports TRP client.js or the hub WS.
 */
export interface ConsoleHost {
  features: HostFeatures;
  /** Shared patch book (host keeps it updated). */
  book: PatchBook;

  connected: boolean;
  exited: boolean;
  /** Engine phase when `features.recordingPhase`. */
  phase: { phase: string; error: string | null };

  /** Hub auth mode; omit or `"off"` when unused. */
  authMode?: "off" | "oidc";
  /** Current user when signed in (hub OIDC). */
  account?: HostAccount | null;

  /** Re-render when catalog / live / connection changes. */
  subscribe(fn: () => void): () => void;

  catalog(): HostCatalog;
  /** Live calls (+ units) for a recorder; omit recorder on single-recorder hosts. */
  live(recorder?: string): HostLiveSnapshot;
  history(recorder?: string): CallEntry[];
  patches(recorder: string | undefined, system: string): StandingPatch[];

  tgName(system: string, tg: number, recorder?: string): string;
  unitName(system: string, unit: number, recorder?: string): string;

  queryCalls(query: {
    system?: string;
    talkgroup?: number;
    recorder?: string;
    limit?: number;
    cursor?: string;
  }): Promise<{ entries: CallEntry[]; next?: string; error?: string }>;

  callUrl(entry: CallEntry, ext?: "wav" | "m4a" | "json"): string;

  /** Register a card for live PCM (Audio on). */
  setListen(cardId: string, want: ListenWantFn, onChunk: ChunkHandler): void;
  removeListen(cardId: string): void;
  /** Rebuild listen after patches / layout interest change. */
  refreshListen(): void;

  /**
   * Optional: tell the host which talkgroups the page cares about for metadata
   * (hub interest). TRP ignores this (meta socket already has everything).
   */
  setInterest?(filters: { recorder?: string; system: string; talkgroup?: number }[]): void;

  /** Optional: TRP decode subscriptions for patch updates. */
  setDecodeSystems?(systems: string[]): void;

  ensureAudio(): void;
  /** Build a per-card live player feeding `output`. */
  createPlayer(output: AudioNode): HostPlayer;

  dispose(): void;
}
