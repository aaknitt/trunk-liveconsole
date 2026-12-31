import type { ComponentChildren } from "preact";
import { useMemo } from "preact/hooks";
import { cardName, isScan, keyOf, matchedKey, overReceives, recordersOf, systemsOf, type CardConfig } from "../cards.ts";
import { hostTalker, mhzOf, mmss, systemColor, timeOf } from "../format.ts";
import type { ConsoleHost, HostLiveCall, HostLiveSnapshot, HostTalkgroup } from "../host.ts";
import { useFetchedRecents, useRuntime } from "../hooks.ts";
import { liveView } from "../live.ts";
import { callKeys, callTalkgroups, type PatchBook } from "../patches.ts";
import { mergeRecents } from "../recents.ts";
import type { CardRuntime, Shared } from "../runtime.ts";
import { splitKey } from "../scan.ts";
import type { CallEntry, CallView } from "../types.ts";
import { Menu } from "./Menu.tsx";
import { Recents } from "./Recents.tsx";

export interface CardProps {
  cfg: CardConfig;
  rt: CardRuntime;
  host: ConsoleHost;
  /** Changes as the host's state does: render again. */
  tick: number;
  /** What the cards agree on: who plays each call, and the patches standing. */
  shared: Shared;
  /** The page is allowed to make sound (the user has clicked). */
  audioAllowed: boolean;
  onChange(patch: Partial<CardConfig>): void;
  onToggleAudio(): void;
  onEdit(): void;
  onRemove(): void;
  onMove(by: -1 | 1): void;
  /** Dragging to reorder: this card is the one dragged, or a drop here would go on `dropSide` of it. */
  dragging: boolean;
  dropSide: "before" | "after" | null;
  onDragStart(): void;
  onDragEnd(): void;
  onDragOver(side: "before" | "after"): void;
  onDrop(): void;
  first: boolean;
  last: boolean;
  /** The layout's compact setting: a smaller card, to fit more on a phone. */
  compact: boolean;
  /**
   * Show live on-air metadata even when this card's audio is off
   * (hub "Active cards only" unchecked → interest still flows).
   */
  showLiveMeta?: boolean;
}

/** What a dragged card carries, so that only a card (not a file or some text) is dropped on one. */
const DRAG_TYPE = "application/x-liveconsole-card";

const MODE_LABEL = { single: "", scan: "Scan", priority: "PRI" } as const;

function asCallView(c: HostLiveCall): CallView {
  return {
    id: c.id,
    system: 0,
    systemName: c.system,
    ...(c.recorder ? { recorder: c.recorder } : {}),
    talkgroup: c.talkgroup,
    alphaTag: c.alphaTag ?? "",
    freqHz: c.freqHz ?? 0,
    analog: false,
    state: c.state === "monitoring" ? "monitoring" : "recording",
    reason: c.reason ?? null,
    encrypted: !!c.encrypted,
    decrypted: !!c.decrypted,
    emergency: !!c.emergency,
    startS: c.startS ?? 0,
    sources: c.sources,
    patched: c.patched?.map((p) => ({ talkgroup: p.talkgroup, alphaTag: p.alphaTag ?? "" })),
  };
}

/** Live calls (and units) for every recorder this card follows. */
function liveForCard(host: ConsoleHost, cfg: CardConfig): HostLiveSnapshot {
  const recs = recordersOf(cfg);
  if (recs.length === 0) return host.live();
  if (recs.length === 1) return host.live(recs[0]);
  const calls: HostLiveCall[] = [];
  const units: Record<string, Record<string, string>> = {};
  let nowS = 0;
  for (const r of recs) {
    const snap = host.live(r);
    nowS = Math.max(nowS, snap.nowS);
    for (const c of snap.calls) calls.push({ ...c, recorder: c.recorder ?? r });
    for (const [sys, map] of Object.entries(snap.units)) {
      units[sys] = { ...(units[sys] ?? {}), ...map };
    }
  }
  return { nowS, calls, units };
}

function historyForCard(host: ConsoleHost, cfg: CardConfig): CallEntry[] {
  const recs = recordersOf(cfg);
  if (recs.length === 0) return host.history();
  if (recs.length === 1) return host.history(recs[0]);
  const out: CallEntry[] = [];
  const seen = new Set<string>();
  for (const r of recs) {
    for (const e of host.history(r)) {
      const k = `${r}|${e.path}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(e.recorder ? e : { ...e, recorder: r });
    }
  }
  return out;
}

function tgRow(host: ConsoleHost, system: string, tg: number, recorder?: string): HostTalkgroup | undefined {
  return host.catalog().talkgroups.find(
    (t) => t.system === system && t.talkgroup === tg && (!recorder || !t.recorder || t.recorder === recorder),
  );
}

export function Card(p: CardProps) {
  const { cfg, rt, host } = p;
  const st = useRuntime(rt);
  const skipped = useMemo(() => new Set(st.skipped), [st.skipped]);
  const scanning = isScan(cfg);
  const recorder = cfg.talkgroups[0]?.recorder;
  const snap = liveForCard(host, cfg);
  const fetched = useFetchedRecents(host, cfg);
  // (`p.tick`: the connection's own list changes in place as calls conclude.)
  const history = historyForCard(host, cfg);
  const rows = useMemo(() => mergeRecents(cfg, fetched.entries, history, skipped), [cfg, fetched.entries, skipped, history, p.tick]);
  // A call another card plays (a card dedicated to it, or a scan card that has it): a scan card
  // leaves it out, as it won't play it; a one-talkgroup card keeps it, and says where it plays.
  const { arbiter, book } = p.shared;
  const now = performance.now();
  const calls = snap.calls.map(asCallView);
  // Live face: audio-on cards always; audio-off only when the layout asked for meta on idle cards.
  const showLive = st.listening || !!p.showLiveMeta;
  const elsewhere = new Map<number, string>();
  if (st.listening && !st.replaying) {
    for (const c of calls) {
      const rec = c.recorder ?? recorder;
      if (matchedKey(cfg, c.systemName, c.talkgroup, callTalkgroups(c.systemName, c, book, rec), rec) === null) continue;
      const other = arbiter.playsElsewhere(cfg.id, c.id, callKeys(c.systemName, c, book, rec), now);
      if (other) elsewhere.set(c.id, arbiter.name(other));
    }
  }
  const view = liveView(cfg, showLive ? calls : [], rows, skipped, st.listening ? st.current : null, {
    book,
    exclude: scanning ? new Set(elsewhere.keys()) : undefined,
  });
  const playsOn = view.call ? elsewhere.get(view.call.id) : undefined;
  const name = cardName(cfg, (s, n) => host.tgName(s, n, recorder));
  const recording = !host.features.recordingPhase || host.phase.phase === "running";
  const callRec = (c: CallView | null | undefined) => c?.recorder ?? recorder;
  // Header: on the hub, the TRP instance for what's on the air (or held / last heard); else the card name.
  // System short name sits by the LED in the display.
  const heldParts = st.held ? splitKey(st.held) : null;
  const headerRec =
    callRec(view.call) ?? heldParts?.recorder ?? view.last?.recorder ?? recorder;
  const sys =
    view.call?.systemName ??
    heldParts?.system ??
    view.last?.record.short_name ??
    cfg.talkgroups[0]?.system ??
    "";
  const instance =
    host.features.multiRecorder && headerRec
      ? host.catalog().recorders.find((r) => r.id === headerRec)?.name || headerRec
      : "";
  const header = instance || name;
  const color = systemColor(sys);

  // Playing: this card's sound is coming out of the page now (live audio from its own
  // connection, or a replay). That, and only that, lights the card.
  const playing = !!st.replaying || (st.listening && st.current !== null);

  // Only what needs saying: a card that is working says it by lighting up.
  const status = !host.connected
    ? { cls: "bad", text: "No link" }
    : st.replaying
      ? { cls: "live", text: "Replay" }
      : cfg.audioOn && !st.listening
        ? { cls: "off", text: "Click to start" }
        : cfg.audioOn && !recording
          ? { cls: "off", text: "Not recording" }
          : null;

  // Status and mode tags sit in the display's top line (system short name is by the LED).
  const tags = (
    <>
      {status && <span class={`scan-status ${status.cls}`}>{status.text}</span>}
      {playsOn && (
        <span class="scan-status off" title={`This call is playing on the card "${playsOn}"`}>
          ▶ {playsOn}
        </span>
      )}
      {scanning && (
        <span
          class={`badge warn${st.held ? " hold" : ""}`}
          title={st.held ? "Held on one talkgroup" : cfg.mode === "priority" ? "Priority scan" : "Scan"}
        >
          {st.held ? "HOLD" : MODE_LABEL[cfg.mode]}
        </span>
      )}
    </>
  );

  return (
    <section
      class={`panel card${p.compact ? " compact" : ""}${playing ? " playing" : ""}${p.dragging ? " dragging" : ""}${p.dropSide ? ` drop-${p.dropSide}` : ""}`}
      aria-label={name}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
        e.preventDefault(); // (a drop is allowed here)
        const r = e.currentTarget.getBoundingClientRect();
        p.onDragOver(e.clientX < r.left + r.width / 2 ? "before" : "after");
      }}
      onDrop={(e) => {
        e.preventDefault();
        p.onDrop();
      }}
    >
      <header class="card-head">
        <span
          class="drag-handle"
          draggable
          title="Drag to reorder (or use Move earlier / later in the card menu)"
          aria-hidden="true"
          onDragStart={(e) => {
            if (!e.dataTransfer) return;
            e.dataTransfer.setData(DRAG_TYPE, cfg.id);
            e.dataTransfer.effectAllowed = "move";
            const card = e.currentTarget.closest("section");
            if (card) e.dataTransfer.setDragImage(card, 24, 18);
            p.onDragStart();
          }}
          onDragEnd={p.onDragEnd}
        >
          ⋮⋮
        </span>
        <span class={`led${playing ? " blink" : ""}`} style={{ background: color, color }} aria-hidden="true" />
        <span class="card-title" title={name}>
          {header}
        </span>
        <button class={`audio-btn${cfg.audioOn ? " on" : ""}`} aria-pressed={cfg.audioOn} onClick={p.onToggleAudio} title={cfg.audioOn ? "Stop receiving this card's audio" : "Receive and play this card's audio"}>
          {cfg.audioOn ? "🔊 On" : "🔈 Off"}
        </button>
        <button class="icon-btn big" onClick={() => p.onChange({ collapsed: !cfg.collapsed })} aria-expanded={!cfg.collapsed} title={cfg.collapsed ? "Show recent recordings" : "Show the live display only"} aria-label={cfg.collapsed ? "Expand" : "Collapse"}>
          {cfg.collapsed ? "▾" : "▴"}
        </button>
        <Menu label="⋯" title="Card menu" className="icon-btn big">
          {(close) => (
            <>
              <button role="menuitem" onClick={() => (close(), p.onEdit())}>
                Edit card…
              </button>
              <button role="menuitem" disabled={p.first} onClick={() => (close(), p.onMove(-1))}>
                Move earlier
              </button>
              <button role="menuitem" disabled={p.last} onClick={() => (close(), p.onMove(1))}>
                Move later
              </button>
              <hr />
              <button role="menuitem" class="danger" onClick={() => (close(), p.onRemove())}>
                Remove card
              </button>
            </>
          )}
        </Menu>
      </header>

      <Display host={host} snap={snap} recorder={callRec(view.call) ?? recorder} cfg={cfg} view={view} st={st} scanning={scanning} tags={tags} book={book} compact={p.compact} />

      {scanning && <ScanBar rt={rt} st={st} />}

      <div class="sliders">
        <label for={`vol-${cfg.id}`}>{p.compact ? "Vol" : "Volume"}</label>
        <div class="row" style={{ flexWrap: "nowrap" }}>
          <input id={`vol-${cfg.id}`} type="range" min="0" max="100" value={Math.round(cfg.volume * 100)} onInput={(e) => p.onChange({ volume: Number(e.currentTarget.value) / 100 })} aria-valuetext={`${Math.round(cfg.volume * 100)}%`} />
          <span class="val" style={{ width: "3.2em", textAlign: "right" }}>
            {Math.round(cfg.volume * 100)}%
          </span>
        </div>
        {/* (Compact: the pan is behind the expander, with the recordings.) */}
        {(!p.compact || !cfg.collapsed) && (
          <>
            <label for={`pan-${cfg.id}`}>Pan</label>
            <div class="row" style={{ flexWrap: "nowrap" }}>
              <input id={`pan-${cfg.id}`} class="pan" type="range" min="-100" max="100" value={Math.round(cfg.pan * 100)} onInput={(e) => p.onChange({ pan: Number(e.currentTarget.value) / 100 })} onDblClick={() => p.onChange({ pan: 0 })} title="Double-click to centre" aria-valuetext={panText(cfg.pan)} />
              <span class="val" style={{ width: "3.2em", textAlign: "right" }}>
                {panText(cfg.pan)}
              </span>
            </div>
          </>
        )}
      </div>

      {!cfg.collapsed && (
        <div class="card-extra">
          {scanning && <SkippedChips rt={rt} st={st} host={host} />}
          <Recents
            cfg={cfg}
            rt={rt}
            rows={rows}
            error={fetched.error}
            loading={fetched.loading}
            replaying={st.replaying}
            unitLabel={(system, unit, tag, entryRecorder) => host.unitName(system, unit, entryRecorder ?? recorder) || tag || String(unit)}
          />
          <Notes cfg={cfg} host={host} />
        </div>
      )}
    </section>
  );
}

const panText = (pan: number) => (Math.abs(pan) < 0.02 ? "C" : pan < 0 ? `L${Math.round(-pan * 100)}` : `R${Math.round(pan * 100)}`);

// ── the display ──────────────────────────────────────────────────────────────
//
// The display is one size whatever it shows, so a grid of cards doesn't jump about as calls
// start and end: top line, a one-line name, a one-line description, and (only with a call on the
// air) the fields, at the bottom.

function Display({ host, snap, recorder, cfg, view, st, scanning, tags, book, compact }: { compact: boolean; book: PatchBook; host: ConsoleHost; snap: HostLiveSnapshot; recorder?: string; cfg: CardConfig; view: ReturnType<typeof liveView>; st: ReturnType<typeof useRuntime>; scanning: boolean; tags: ComponentChildren }) {
  const c = view.call;
  const rec = c?.recorder ?? recorder;
  if (c) return <OnAir book={book} host={host} snap={snap} recorder={rec} c={c} others={view.others} playing={st.listening && st.current !== null && callKeys(c.systemName, c, book, rec).has(st.current)} tags={tags} compact={compact} />;

  // Nothing on the air. System short name sits by the LED; the big line is the card's title if set,
  // else the talkgroup name (or SCANNING / HELD / … on a scan card with no title).
  const last = view.last;
  const sys = last?.record.short_name ?? cfg.talkgroups[0]?.system ?? "";
  const custom = cfg.title.trim();
  const lastText = last ? `Last heard ${timeOf(last.record.start_time_ms)}` : host.connected ? "Waiting for a call…" : "Recorder not connected";
  let label: string;
  let state: "scanning" | "held" | "off" | null = null;
  let sub: string;
  if (scanning) {
    const scanState: "scanning" | "held" | "off" = st.held ? "held" : cfg.audioOn && st.listening ? "scanning" : "off";
    const scanLabel = st.held ? "HELD" : scanState === "scanning" ? "SCANNING" : cfg.audioOn ? "READY" : "AUDIO OFF";
    // Custom title when idle; SCANNING / HELD / … only when there is no title.
    label = custom || scanLabel;
    state = custom ? null : scanState;
    sub = st.held ? `On ${splitName(host, st.held)}` : last ? `Last: ${last.record.talkgroup_tag || `TG ${last.record.talkgroup}`} · ${timeOf(last.record.start_time_ms)}` : `${cfg.talkgroups.length} talkgroups`;
  } else {
    label = custom || host.tgName(cfg.talkgroups[0].system, cfg.talkgroups[0].tg, recorder);
    sub = lastText;
  }
  const color = systemColor(sys);
  if (compact) {
    // Top line: LED + system + tags. Main line + talker/held row under it.
    return (
      <div class="scan-display compact idle">
        <div class="scan-top">
          <span class="led" style={{ background: color, color }} aria-hidden="true" />
          {sys && <span class="scan-sys">{sys}</span>}
          <span class="spacer" />
          {tags}
        </div>
        <div class={`scan-label${state ? ` state ${state}` : ""}`} title={label}>
          {label}
        </div>
        <div class="scan-sub talker" title={st.held ? sub : undefined}>
          {st.held ? sub : "\u00a0"}
        </div>
      </div>
    );
  }
  return (
    <div class="scan-display idle">
      <div class="scan-top">
        <span class="led" style={{ background: color, color }} aria-hidden="true" />
        {sys && <span class="scan-sys">{sys}</span>}
        <span class="spacer" />
        {tags}
      </div>
      <div class={`scan-label${state ? ` state ${state}` : ""}`} title={label}>
        {label}
      </div>
      <div class="scan-sub">{sub}</div>
    </div>
  );
}

function OnAir({ host, snap, recorder, c, others, playing, tags, book, compact }: { compact: boolean; book: PatchBook; host: ConsoleHost; snap: HostLiveSnapshot; recorder?: string; c: CallView; others: CallView[]; playing: boolean; tags: ComponentChildren }) {
  const info = tgRow(host, c.systemName, c.talkgroup, recorder);
  const sub = [info?.description, info?.tag, info?.group].filter((x, i, a) => x && a.indexOf(x) === i);
  const elapsed = snap.nowS - c.startS;
  const locked = c.encrypted && !c.decrypted;
  // A patched call is on every talkgroup in the patch: say which, on each card it is on.
  const tgs = [...callTalkgroups(c.systemName, c, book, recorder)].sort((a, b) => Number(b === c.talkgroup) - Number(a === c.talkgroup));
  const patch = tgs.length > 1 ? tgs.map((t) => (t === c.talkgroup && c.alphaTag) || host.tgName(c.systemName, t, recorder)) : null;
  const color = systemColor(c.systemName);
  const talker = hostTalker(snap, c);
  // On the air the big line is always this talkgroup (a scan card's custom title waits until idle).
  const label = c.alphaTag || info?.alphaTag || `TG ${c.talkgroup}`;
  const labelTitle = `Talkgroup ${c.talkgroup}${sub.length ? ` · ${sub.join(" · ")}` : ""}${compact ? ` · ${mhzOf(c.freqHz)}` : ""}`;
  return (
    <div class={`scan-display${compact ? " compact" : ""}${c.emergency ? " emergency" : ""}`}>
      <div class="scan-top">
        <span class={`led${playing ? " blink" : ""}`} style={{ background: color, color }} aria-hidden="true" />
        <span class="scan-sys">{c.systemName}</span>
        {c.emergency && <span class="badge bad">EMERG</span>}
        {locked && <span class="badge warn">Encrypted</span>}
        {c.state === "monitoring" && <span class="badge warn" title={c.reason ?? ""}>Not recorded</span>}
        {patch && (
          <span class="badge warn" title={`Patched together: ${patch.join(", ")}`}>
            Patch ×{patch.length}
          </span>
        )}
        <span class="spacer" />
        {tags}
        {others.length > 0 && (
          <span class="small muted" title={`Also on the air: ${others.map((o) => o.alphaTag || `TG ${o.talkgroup}`).join(", ")}`}>
            +{others.length} on air
          </span>
        )}
        <span class="mono muted">{mmss(elapsed)}</span>
      </div>
      <div class="scan-label" title={labelTitle}>
        {label}
      </div>
      <div class={`scan-sub${talker ? " talker" : ""}`} title={talker || undefined}>
        {talker || "\u00a0"}
      </div>
      {!compact && <Fields tgid={c.talkgroup} freq={c.freqHz} length={mmss(elapsed)} />}
    </div>
  );
}

function Fields({ tgid, freq, length }: { tgid: number; freq: number; length: string }) {
  return (
    <dl class="scan-fields">
      <div>
        <dt>TGID</dt>
        <dd class="mono">{tgid}</dd>
      </div>
      <div>
        <dt>MHz</dt>
        <dd class="mono" title={mhzOf(freq)}>{mhzOf(freq).replace(" MHz", "")}</dd>
      </div>
      <div>
        <dt>Length</dt>
        <dd class="mono">{length}</dd>
      </div>
    </dl>
  );
}

const splitName = (host: ConsoleHost, key: string) => {
  const { recorder, system, talkgroup } = splitKey(key);
  return host.tgName(system, talkgroup, recorder);
};

// ── scanning controls ────────────────────────────────────────────────────────

/** Always on a scan card, collapsed or not: one button for scanning / holding, skip, clear skips. */
function ScanBar({ rt, st }: { rt: CardRuntime; st: ReturnType<typeof useRuntime> }) {
  const held = !!st.held;
  return (
    <div class="scan-grid">
      <button
        class={`scan-btn${held ? " on" : ""}`}
        disabled={!held && !st.canHold}
        onClick={() => rt.hold(!held)}
        aria-label={held ? "Scan again" : "Hold on this talkgroup"}
        title={held ? "Held on one talkgroup: click to scan again" : "Scanning: click to hold on the talkgroup now playing (or the last one)"}
      >
        {held ? "▶ Scan" : "⏸ Hold"}
      </button>
      <button class="scan-btn" disabled={!st.current} onClick={() => st.current && rt.skip(st.current)} title="Skip the talkgroup now playing until you clear the skips">
        Skip TG
      </button>
      <button class="scan-btn" disabled={st.skipped.length === 0} onClick={() => rt.clearSkips()} title="Hear every skipped talkgroup again">
        <span class="lbl">Clear skips</span>
        {st.skipped.length > 0 && <b class="cnt">{st.skipped.length}</b>}
      </button>
    </div>
  );
}

/** The talkgroups skipped so far, each to bring back (shown when the card is expanded). */
function SkippedChips({ rt, st, host }: { rt: CardRuntime; st: ReturnType<typeof useRuntime>; host: ConsoleHost }) {
  if (st.skipped.length === 0) return null;
  return (
    <div class="chips">
      <span class="small muted">Skipped:</span>
      {st.skipped.map((k) => (
        <span class="chip skipped" key={k}>
          {splitName(host, k)}
          <button title="Hear it again" aria-label={`Hear ${splitName(host, k)} again`} onClick={() => rt.unskip(k)}>
            ✕
          </button>
        </span>
      ))}
    </div>
  );
}

/** What a user should know about how this card gets its audio. */
function Notes({ cfg, host }: { cfg: CardConfig; host: ConsoleHost }) {
  const cat = host.catalog();
  const unknown = cfg.talkgroups.filter((t) => {
    const rows = cat.talkgroups.filter((x) => x.system === t.system && (!t.recorder || !x.recorder || x.recorder === t.recorder));
    return host.connected && rows.length > 0 && !rows.some((x) => x.talkgroup === t.tg);
  });
  const systems = systemsOf(cfg);
  return (
    <div class="small muted" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {!host.features.multiRecorder && overReceives(cfg) && (
        <span>
          {systems.length === 1 ? `Receives every call on ${systems[0]}` : "Receives every call on every system"} and plays only this card's talkgroups.
        </span>
      )}
      {unknown.length > 0 && <span class="warn-text">Not in the recorder's talkgroup list: {unknown.map((t) => `${keyOf(t)}`).join(", ")}</span>}
      <span>Only calls the recorder records have live audio.</span>
    </div>
  );
}
