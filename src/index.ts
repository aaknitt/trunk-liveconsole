/** Public API for embedding Live Console (TRP interface or Live Console Hub). */

export { App } from "./App.tsx";
export { PlayArbiter } from "./arbiter.ts";
export {
  cardName,
  DEFAULT_PRIORITY,
  isScan,
  keyOf,
  listenWant,
  matchedKey,
  MAX_CARDS,
  newCard,
  newId,
  recordersOf,
  reorder,
  scanOptions,
  type CardConfig,
  type CardMode,
  type CardTg,
  type ListenWant,
} from "./cards.ts";
export type {
  ChunkHandler,
  ConsoleHost,
  HostAccount,
  HostCatalog,
  HostChunk,
  HostFeatures,
  HostLiveCall,
  HostLiveSnapshot,
  HostPlayer,
  HostRecorderRef,
  HostSystemRef,
  HostTalkgroup,
  ListenWantFn,
} from "./host.ts";
export { TrpHost } from "./hosts/trp.ts";
export { listenFiltersForInterest } from "./interest.ts";
export { PatchBook, callKeys, callTalkgroups, type StandingPatch } from "./patches.ts";
export { CardRuntime, type Levels, type RuntimeState, type Shared } from "./runtime.ts";
export { ScanController, QUIET_MS, splitKey, tgKey } from "./scan.ts";
export {
  deletePreset,
  emptyLayout,
  exportLayout,
  importLayout,
  LAYOUT_KEY,
  LAYOUT_VERSION,
  listPresets,
  loadLayout,
  PRESETS_KEY,
  readLayout,
  saveLayout,
  savePreset,
  scopedKv,
  type KV,
  type Layout,
  type Preset,
} from "./storage.ts";
export type { CallEntry, CallRecord } from "./types.ts";
