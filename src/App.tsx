import { useEffect, useRef, useState } from "preact/hooks";
import { AudioHub } from "./audioHub.ts";
import { PlayArbiter } from "./arbiter.ts";
import { MAX_CARDS, newCard, newId, reorder, systemsOf, type CardConfig } from "./cards.ts";
import { Card } from "./components/Card.tsx";
import { CardEditor } from "./components/CardEditor.tsx";
import { Menu } from "./components/Menu.tsx";
import { useMeta } from "./hooks.ts";
import { PatchBook } from "./patches.ts";
import { CardRuntime, type Shared } from "./runtime.ts";
import { deletePreset, exportLayout, importLayout, listPresets, loadLayout, saveLayout, savePreset, type Layout, type Preset } from "./storage.ts";
import type { ClientModule, Recorder } from "./types.ts";

/** The Android app's WebView says so in its user agent, and it needs no click before it will play. */
const IN_APP = /LiveConsoleApp\//.test(navigator.userAgent);

export function App({ mod, meta }: { mod: ClientModule; meta: Recorder }) {
  const tick = useMeta(meta);
  const [layout, setLayout] = useState<Layout>(() => loadLayout(localStorage));
  /** The user has clicked: browsers let the page make sound from then on. */
  const [allowed, setAllowed] = useState(IN_APP);
  const [editing, setEditing] = useState<CardConfig | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [presets, setPresets] = useState<Preset[]>(() => listPresets(localStorage));
  const runtimes = useRef(new Map<string, CardRuntime>());
  /** Who plays each call, the patches standing, and the shared live-audio connection. */
  const shared = useRef<Shared | null>(null);
  if (!shared.current) {
    const book = new PatchBook();
    const idOf = (s: string) => {
      const { systems = [], conventional = [] } = meta.config ?? {};
      return [...systems, ...conventional].find((x) => x.shortName === s)?.id;
    };
    shared.current = { arbiter: new PlayArbiter(), book, hub: new AudioHub(mod, meta, idOf) };
  }
  const share = shared.current;
  /** A card being dragged to a new place: which, and which card (and side of it) it would go beside. */
  const [drag, setDrag] = useState<{ id: string; over: string | null; side: "before" | "after" } | null>(null);
  /** Counts changes to the patches, so that the cards ask for the audio they now need. */
  const [patchVersion, setPatchVersion] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);

  const runtimeFor = (cfg: CardConfig): CardRuntime => {
    let rt = runtimes.current.get(cfg.id);
    if (!rt) {
      rt = new CardRuntime(mod, meta, cfg, share);
      runtimes.current.set(cfg.id, rt);
    }
    return rt;
  };

  // The layout is kept as it changes.
  useEffect(() => {
    if (!saveLayout(localStorage, layout)) setNotice("This browser wouldn't keep the layout (private browsing, or its storage is full). Export it to a file to keep it.");
  }, [layout]);

  // Each card's sound follows its settings; a card that's gone lets go of what it held.
  useEffect(() => {
    const ids = new Set(layout.cards.map((c) => c.id));
    for (const [id, rt] of runtimes.current) {
      if (!ids.has(id)) {
        rt.dispose();
        runtimes.current.delete(id);
      }
    }
    layout.cards.forEach((cfg, order) => runtimeFor(cfg).configure(cfg, { audio: allowed && cfg.audioOn, muted: layout.muted, order }));
  }, [layout, allowed, patchVersion]);

  // The patches standing on the cards' systems: the recorder sends them with each system's decoding.
  const systems = [...new Set(layout.cards.flatMap(systemsOf))].sort();
  const systemsKey = systems.join("\n");
  useEffect(() => {
    meta.subscribe(systems.map((s) => `decode:${s}`));
    return () => meta.subscribe([]);
  }, [systemsKey]);
  useEffect(
    () =>
      meta.on("decodeDetail", (m: { system: string; patches?: Parameters<PatchBook["set"]>[1] }) => {
        if (share.book.set(m.system, m.patches ?? [])) {
          share.hub.refresh();
          setPatchVersion((v) => v + 1);
        }
      }),
    [],
  );
  // Capabilities arrive with hello: switch between a shared audio socket and one-per-card.
  useEffect(() => meta.on("connection", () => share.hub.refresh()), []);

  useEffect(
    () => () => {
      for (const rt of runtimes.current.values()) rt.dispose();
      runtimes.current.clear();
      share.hub.dispose();
    },
    [],
  );

  const update = (id: string, patch: Partial<CardConfig>) => setLayout((l) => ({ ...l, cards: l.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  const allowSound = () => {
    // (Made here, in the click: browsers only let a page start sound from one.)
    mod.audioOut();
    setAllowed(true);
  };

  const replace = (next: Layout, note?: string) => {
    setLayout(next);
    setNotice(note ?? null);
  };

  const saveAs = () => {
    const name = prompt("Save this layout as…", "")?.trim();
    if (!name) return;
    if (presets.some((p) => p.name === name) && !confirm(`Replace the saved layout "${name}"?`)) return;
    if (!savePreset(localStorage, name, layout)) setNotice("This browser wouldn't keep it. Export it to a file instead.");
    setPresets(listPresets(localStorage));
  };
  const load = (p: Preset) => {
    if (layout.cards.length && !confirm(`Replace the cards on screen with "${p.name}"?`)) return;
    replace(p.layout);
  };
  const exportFile = () => {
    const url = URL.createObjectURL(new Blob([exportLayout(layout)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "liveconsole-layout.json" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importFile = async (file: File) => {
    const r = importLayout(await file.text());
    if (!r.ok) return setNotice(r.error);
    if (layout.cards.length && !confirm(`Replace the cards on screen with those in ${file.name}?`)) return;
    replace(r.value, r.skipped ? `Loaded ${r.value.cards.length} cards; ${r.skipped} in the file couldn't be used.` : undefined);
  };

  const connected = meta.connected;
  const recording = meta.phase.phase === "running";
  const wantsAudio = layout.cards.some((c) => c.audioOn);

  return (
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <span class="logo" aria-hidden="true" />
          <h1>Live console</h1>
          <span class={`pill ${!connected ? "bad" : recording ? "ok" : ""}`}>{!connected ? (meta.exited ? "Recorder stopped" : "Connecting…") : recording ? "Recording" : `Recorder ${meta.phase.phase}`}</span>
        </div>
        <div class="row">
          <button class={`btn${layout.muted ? " primary" : ""}`} aria-pressed={layout.muted} onClick={() => setLayout({ ...layout, muted: !layout.muted })} title="Silence every card without turning their audio off">
            {layout.muted ? "🔇 Muted" : "🔊 Mute all"}
          </button>
          <Menu label="Layouts ▾" title="Saved layouts" className="btn">
            {(close) => (
              <>
                <button role="menuitem" aria-checked={layout.compact} onClick={() => (close(), setLayout({ ...layout, compact: !layout.compact }))} title="Smaller cards, to fit more on a phone. Saved with the layout.">
                  {layout.compact ? "✓ Compact cards" : "Compact cards"}
                </button>
                <hr />
                <button role="menuitem" onClick={() => (close(), saveAs())} disabled={!layout.cards.length}>
                  Save this layout as…
                </button>
                {presets.length > 0 && <hr />}
                {presets.map((p) => (
                  <div class="preset-row" key={p.name}>
                    <button role="menuitem" onClick={() => (close(), load(p))} title={`${p.layout.cards.length} cards`}>
                      {p.name} <span class="muted small">· {p.layout.cards.length} cards</span>
                    </button>
                    <button
                      class="icon-btn"
                      title={`Delete "${p.name}"`}
                      aria-label={`Delete ${p.name}`}
                      onClick={() => {
                        if (!confirm(`Delete the saved layout "${p.name}"?`)) return;
                        deletePreset(localStorage, p.name);
                        setPresets(listPresets(localStorage));
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}
                <hr />
                <button role="menuitem" onClick={() => (close(), exportFile())} disabled={!layout.cards.length}>
                  Export to a file…
                </button>
                <button role="menuitem" onClick={() => (close(), fileInput.current?.click())}>
                  Import from a file…
                </button>
                <hr />
                <button
                  role="menuitem"
                  class="danger"
                  disabled={!layout.cards.length}
                  onClick={() => {
                    close();
                    if (confirm("Remove every card?")) replace({ ...layout, cards: [] });
                  }}
                >
                  Remove all cards
                </button>
              </>
            )}
          </Menu>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (f) void importFile(f);
            }}
          />
          <button class="btn primary" disabled={layout.cards.length >= MAX_CARDS || !connected} onClick={() => setEditing("new")}>
            Add card
          </button>
        </div>
      </header>

      {notice && (
        <div class="banner">
          <span>{notice}</span>
          <button class="btn ghost small" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}
      {wantsAudio && !allowed && (
        <div class="banner">
          <span>Audio was on for some cards when you were last here. Your browser needs a click before it will play.</span>
          <button class="btn primary" onClick={allowSound}>
            Resume audio
          </button>
        </div>
      )}
      {connected && !recording && (
        <div class="banner subtle">
          <span>The recorder isn't recording, so there's nothing live to hear. Cards show the calls it recorded before.</span>
        </div>
      )}

      {layout.cards.length === 0 ? (
        <div class="panel">
          <p class="empty">No cards yet. A card plays one talkgroup live, or scans several, and keeps its recent recordings to replay.</p>
          <button class="btn primary" disabled={!connected} onClick={() => setEditing("new")}>
            Add a card
          </button>
        </div>
      ) : (
        <div class={`cards${layout.compact ? " compact" : ""}`} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDrag((d) => (d && d.over ? { ...d, over: null } : d))}>
          {layout.cards.map((cfg, i) => (
            <Card
              key={cfg.id}
              cfg={cfg}
              rt={runtimeFor(cfg)}
              meta={meta}
              tick={tick}
              shared={share}
              audioAllowed={allowed}
              compact={layout.compact}
              first={i === 0}
              last={i === layout.cards.length - 1}
              onChange={(patch) => update(cfg.id, patch)}
              onToggleAudio={() => {
                if (!cfg.audioOn) allowSound();
                update(cfg.id, { audioOn: !cfg.audioOn });
              }}
              onEdit={() => setEditing(cfg)}
              onRemove={() => confirm(`Remove "${cfg.title || "this card"}"?`) && setLayout({ ...layout, cards: layout.cards.filter((c) => c.id !== cfg.id) })}
              dragging={drag?.id === cfg.id}
              dropSide={drag && drag.over === cfg.id && drag.id !== cfg.id ? drag.side : null}
              onDragStart={() => setDrag({ id: cfg.id, over: null, side: "before" })}
              onDragEnd={() => setDrag(null)}
              onDragOver={(side) => setDrag((d) => (d && (d.over !== cfg.id || d.side !== side) ? { ...d, over: cfg.id, side } : d))}
              onDrop={() => {
                if (drag?.over) setLayout((l) => ({ ...l, cards: reorder(l.cards, drag.id, cfg.id, drag.side) as CardConfig[] }));
                setDrag(null);
              }}
              onMove={(by) => {
                const cards = [...layout.cards];
                [cards[i], cards[i + by]] = [cards[i + by], cards[i]];
                setLayout({ ...layout, cards });
              }}
            />
          ))}
        </div>
      )}

      {editing && (
        <CardEditor
          meta={meta}
          initial={editing === "new" ? null : editing}
          onCancel={() => setEditing(null)}
          onSave={(cfg) => {
            if (editing === "new") setLayout({ ...layout, cards: [...layout.cards, { ...newCard(newId(), cfg.mode, cfg.talkgroups), ...cfg }] });
            else update(editing.id, cfg);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
