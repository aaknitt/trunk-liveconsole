import { useEffect, useRef, useState } from "preact/hooks";
import { PlayArbiter } from "./arbiter.ts";
import { MAX_CARDS, newCard, newId, reorder, systemsOf, type CardConfig } from "./cards.ts";
import { Card } from "./components/Card.tsx";
import { CardEditor } from "./components/CardEditor.tsx";
import { Menu } from "./components/Menu.tsx";
import type { ConsoleHost } from "./host.ts";
import { useHost } from "./hooks.ts";
import { listenFiltersForInterest } from "./interest.ts";
import { CardRuntime, type Shared } from "./runtime.ts";
import { deletePreset, exportLayout, importLayout, listPresets, loadLayout, saveLayout, savePreset, scopedKv, type KV, type Layout, type Preset } from "./storage.ts";

export function App({ host }: { host: ConsoleHost }) {
  const tick = useHost(host);
  const userKey = host.account?.id ?? "";
  const kvRef = useRef<KV>(scopedKv(localStorage, host.account?.id));
  const [layout, setLayout] = useState<Layout>(() => loadLayout(kvRef.current));
  const [allowed, setAllowed] = useState(host.features.autoAllowAudio);
  const [editing, setEditing] = useState<CardConfig | "new" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [presets, setPresets] = useState<Preset[]>(() => listPresets(kvRef.current));
  const runtimes = useRef(new Map<string, CardRuntime>());
  const shared = useRef<Shared | null>(null);
  if (!shared.current) {
    shared.current = { arbiter: new PlayArbiter(), book: host.book, host };
  }
  const share = shared.current;
  const [drag, setDrag] = useState<{ id: string; over: string | null; side: "before" | "after" } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    kvRef.current = scopedKv(localStorage, host.account?.id);
    setLayout(loadLayout(kvRef.current));
    setPresets(listPresets(kvRef.current));
    if (host.authMode === "oidc" && host.account) {
      void fetch("/api/me/presets", { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { presets?: Preset[] } | null) => {
          if (!data?.presets?.length) return;
          for (const p of data.presets) savePreset(kvRef.current, p.name, p.layout as Layout);
          setPresets(listPresets(kvRef.current));
        })
        .catch(() => {});
    }
  }, [userKey]);

  const runtimeFor = (cfg: CardConfig): CardRuntime => {
    let rt = runtimes.current.get(cfg.id);
    if (!rt) {
      rt = new CardRuntime(cfg, share);
      runtimes.current.set(cfg.id, rt);
    }
    return rt;
  };

  useEffect(() => {
    if (!saveLayout(kvRef.current, layout)) setNotice("This browser wouldn't keep the layout (private browsing, or its storage is full). Export it to a file to keep it.");
  }, [layout, userKey]);

  useEffect(() => {
    const ids = new Set(layout.cards.map((c) => c.id));
    for (const [id, rt] of runtimes.current) {
      if (!ids.has(id)) {
        rt.dispose();
        runtimes.current.delete(id);
      }
    }
    layout.cards.forEach((cfg, order) => runtimeFor(cfg).configure(cfg, { audio: allowed && cfg.audioOn, muted: layout.muted, order }));
    // Hub interest: metadata for active (or all) cards.
    if (host.setInterest) {
      const on = (c: CardConfig) => c.audioOn && allowed;
      const cards = layout.activeOnly !== false ? layout.cards.filter(on) : layout.cards;
      host.setInterest(listenFiltersForInterest(cards, host.book));
    }
    host.refreshListen();
  }, [layout, allowed]);

  useEffect(
    () => () => {
      for (const rt of runtimes.current.values()) rt.dispose();
      runtimes.current.clear();
      host.dispose();
    },
    [],
  );

  // TRP: subscribe decode topics for patches on cards' systems.
  const systemsKey = [...new Set(layout.cards.flatMap(systemsOf))].sort().join("\n");
  useEffect(() => {
    host.setDecodeSystems?.(systemsKey ? systemsKey.split("\n") : []);
  }, [systemsKey]);

  const update = (id: string, patch: Partial<CardConfig>) => setLayout((l) => ({ ...l, cards: l.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  const allowSound = () => {
    host.ensureAudio();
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
    if (!savePreset(kvRef.current, name, layout)) setNotice("This browser wouldn't keep it. Export it to a file instead.");
    else if (host.authMode === "oidc" && host.account) {
      void fetch("/api/me/presets", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, layout }),
        credentials: "same-origin",
      }).catch(() => {});
    }
    setPresets(listPresets(kvRef.current));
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

  const connected = host.connected;
  const recording = host.phase.phase === "running";
  const wantsAudio = layout.cards.some((c) => c.audioOn);
  const statusText = !connected
    ? host.exited
      ? "Recorder stopped"
      : host.features.connectedLabel
        ? `Connecting…`
        : "Connecting…"
    : host.features.recordingPhase
      ? recording
        ? "Recording"
        : `Recorder ${host.phase.phase}`
      : (host.features.connectedLabel ?? "Connected");

  return (
    <div class="app">
      <header class="topbar">
        <div class="brand">
          <span class="logo" aria-hidden="true" />
          <h1>Live console</h1>
          <span class={`pill ${!connected ? "bad" : recording || !host.features.recordingPhase ? "ok" : ""}`}>{statusText}</span>
          {host.features.showAdmin && (
            <a class="btn ghost small" href={host.features.adminHref ?? "/admin"}>
              Admin
            </a>
          )}
          {host.features.docsHref && (
            <a class="btn ghost small" href={host.features.docsHref}>
              Setup
            </a>
          )}
          {host.authMode === "oidc" &&
            (host.account ? (
              <a class="btn ghost small" href="/auth/logout" title={host.account.email || host.account.name}>
                Sign out
              </a>
            ) : (
              <a class="btn ghost small" href="/auth/login">
                Sign in
              </a>
            ))}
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
                {host.features.activeOnly && (
                  <button
                    role="menuitem"
                    aria-checked={layout.activeOnly !== false}
                    onClick={() => (close(), setLayout({ ...layout, activeOnly: layout.activeOnly === false }))}
                    title="When on, only cards with Audio on get live on-air metadata (saves bandwidth). Uncheck to show who's talking on idle cards too."
                  >
                    {layout.activeOnly !== false ? "✓ Active cards only" : "Active cards only"}
                  </button>
                )}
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
                        deletePreset(kvRef.current, p.name);
                        if (host.authMode === "oidc" && host.account) {
                          void fetch(`/api/me/presets/${encodeURIComponent(p.name)}`, {
                            method: "DELETE",
                            credentials: "same-origin",
                          }).catch(() => {});
                        }
                        setPresets(listPresets(kvRef.current));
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
      {host.features.recordingPhase && connected && !recording && (
        <div class="banner subtle">
          <span>The recorder isn't recording, so there's nothing live to hear. Cards show the calls it recorded before.</span>
        </div>
      )}
      {host.features.multiRecorder && connected && host.catalog().recorders.every((r) => !r.connected) && (
        <div class="banner">
          <span>No recorders yet. Add a Trunk Recorder Pro under Admin.</span>
          <a class="btn primary" href={host.features.adminHref ?? "/admin"}>
            Open Admin
          </a>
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
              host={host}
              tick={tick}
              shared={share}
              audioAllowed={allowed}
              compact={layout.compact}
              showLiveMeta={layout.activeOnly === false}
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
          host={host}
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
