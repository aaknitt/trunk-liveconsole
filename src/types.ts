// The parts of the recorder's API this interface uses. The recorder serves the real client at
// /api/client.js (docs/api/README.md in trunk-recorder-pro) and the full types at /api/protocol.ts;
// only what's read here is described, so a field added later doesn't break the build.

/** A call on the air now (`status.calls`). */
export interface CallView {
  id: number;
  system: number;
  systemName: string;
  /** Hub: which upstream recorder this call came from (scan cards may mix recorders). */
  recorder?: string;
  site?: string;
  talkgroup: number;
  alphaTag: string;
  freqHz: number;
  analog: boolean;
  state: "recording" | "monitoring";
  /** Why it isn't recorded, when `state` is "monitoring". */
  reason: string | null;
  encrypted: boolean;
  decrypted: boolean;
  emergency: boolean;
  /** Engine time (s) it started: `status.nowS` minus this is how long it has gone on. */
  startS: number;
  /** The radios heard on it, in order: the last is talking now. */
  sources: number[];
  patched?: { talkgroup: number; alphaTag: string }[];
  alsoOn?: string[];
}

/** A recorded call (`CallEntry.record`): the fields the console shows. */
export interface CallRecord {
  call_num: number;
  short_name?: string;
  talkgroup: number;
  talkgroup_tag: string;
  talkgroup_description: string;
  talkgroup_group_tag: string;
  talkgroup_group: string;
  freq: number;
  start_time_ms: number;
  call_length_ms: number;
  emergency: number;
  encrypted: number;
  decrypted?: number;
  srcList?: { src: number; tag?: string; tag_ota?: string }[];
  patched_talkgroups?: number[];
}

export interface CallEntry {
  /** The call's file, without its extension: `/calls/<path>.m4a`. */
  path: string;
  record: CallRecord;
  /** false: its audio isn't kept (or is about to go). Absent: kept. */
  audio?: boolean;
  /** Hub: which upstream recorder holds this call. */
  recorder?: string;
}

/** One talkgroup as `TrunkClient.talkgroups()` gives it. */
export interface TalkgroupInfo {
  talkgroup: number;
  alphaTag: string;
  description: string;
  tag: string;
  group: string;
  ignore?: boolean;
}

export interface AudioChunk {
  system: number;
  callId: number;
  talkgroup: number;
  samples: Float32Array;
}

export interface EngineStatusLike {
  nowS: number;
  systemNames: string[];
}

export interface SystemRef {
  /** Its number, the same across renames: what `listen` names it by, from Trunk Recorder Pro 0.8.3. */
  id?: number;
  shortName: string;
  enabled?: boolean;
}

/** The slice of `TrunkClient` (client.js) used here. */
export interface Recorder {
  connected: boolean;
  exited: boolean;
  access: "listen" | "control" | null;
  status: EngineStatusLike | null;
  calls: CallView[];
  history: CallEntry[];
  phase: { phase: string; error: string | null };
  /** Each system's talkgroup rows, replaced when the recorder sends them again: a cheap way to tell they changed. */
  talkgroupRows: Record<string, unknown>;
  config: { systems?: SystemRef[]; conventional?: SystemRef[] } | null;
  // biome-ignore lint/suspicious/noExplicitAny: each message type has its own shape (protocol.ts)
  on(type: string, fn: (value: any) => void): () => void;
  /** `filters`: several at once (a client.js from before them ignores it, and the one `system` / `talkgroup` is what it asks for). Opus is asked for by client.js itself when it can. */
  listen(filter: false | { system?: string | number | null; talkgroup?: number | null; filters?: { system?: string | number | null; talkgroup?: number | null }[] }): void;
  /** What the recorder can do beyond recording (`hello.capabilities`): `audioOpus`, … (see `takesFilters`). */
  capabilities: string[];
  /** The costly topics to receive (`decode:<system>`: its patches among them); replaces the last, kept across reconnects. */
  subscribe(topics: string[]): void;
  queryCalls(query: { system?: string; talkgroup?: number; limit?: number; cursor?: string }): Promise<{ entries: CallEntry[]; next?: string; error?: string }>;
  talkgroups(shortName: string): Map<number, TalkgroupInfo>;
  unitName(shortName: string, unit: number): string;
  callUrl(entry: CallEntry | string, ext?: "wav" | "m4a" | "json"): string;
  close(): void;
}

/** `LivePlayer` (client.js). */
export interface LivePlayerLike {
  gain: number;
  pan: number;
  followCall: boolean;
  nowPlaying: { callId: number; system: number; talkgroup: number } | null;
  resume(): Promise<void>;
  play(chunk: AudioChunk): void;
  stop(): void;
}

export interface LivePlayerOptions {
  followCall?: boolean;
  quietS?: number;
  gain?: number;
  pan?: number;
  output?: AudioNode;
  onNowPlaying?: (call: LivePlayerLike["nowPlaying"]) => void;
}

/** What `/api/client.js` exports that's used here. */
export interface ClientModule {
  TrunkClient: new (opts?: { server?: string; token?: string }) => Recorder;
  LivePlayer: new (opts?: LivePlayerOptions) => LivePlayerLike;
  /** Only in the client.js of a recorder whose `listen` names a system by its id (0.8.3 and later). */
  systemId?: unknown;
  audioOut(): AudioContext;
  duration(seconds: number): string;
  mhz(hz: number): string;
}
