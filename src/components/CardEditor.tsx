import { useState } from "preact/hooks";
import { DEFAULT_PRIORITY, keyOf, newCard, newId, type CardConfig, type CardMode, type CardTg } from "../cards.ts";
import { systemColor } from "../format.ts";
import type { ConsoleHost, HostTalkgroup } from "../host.ts";

const MODES: { id: CardMode; label: string; hint: string }[] = [
  { id: "single", label: "One talkgroup", hint: "Plays one talkgroup." },
  { id: "scan", label: "Scan", hint: "Plays calls from the talkgroups you pick, first come, first served: a call plays until it ends." },
  { id: "priority", label: "Priority scan", hint: "As Scan, but a call from a talkgroup with a higher priority takes over at once." },
];

/** Make a card, or change one: its mode, its talkgroups (picked from the recorder's lists), and for a priority scan their priorities. */
export function CardEditor({ host, initial, onSave, onCancel }: { host: ConsoleHost; initial: CardConfig | null; onSave(c: CardConfig): void; onCancel(): void }) {
  const multi = host.features.multiRecorder;
  const cat = host.catalog();
  const [title, setTitle] = useState(initial?.title ?? "");
  const [mode, setMode] = useState<CardMode>(initial?.mode ?? "single");
  const [picked, setPicked] = useState<CardTg[]>(initial?.talkgroups ?? []);
  const [resume, setResume] = useState(initial?.resume ?? true);
  const [find, setFind] = useState("");
  const [manualSystem, setManualSystem] = useState("");
  const [manualTg, setManualTg] = useState("");
  /** Which recorder's catalog is shown; scan/priority may keep picks from other recorders. */
  const [browse, setBrowse] = useState<string>(() => initial?.talkgroups[0]?.recorder ?? (multi ? (cat.recorders[0]?.id ?? "") : ""));

  const scanLike = mode !== "single";
  const systems = (() => {
    const names = new Set(
      cat.systems
        .filter((s) => s.enabled !== false && (!multi || !browse || !s.recorder || s.recorder === browse))
        .map((s) => s.shortName),
    );
    for (const t of picked) {
      if (!multi || !browse || t.recorder === browse) names.add(t.system);
    }
    return [...names].sort();
  })();
  const lists = new Map(
    systems.map((s) => [
      s,
      cat.talkgroups
        .filter((t) => t.system === s && (!multi || !browse || !t.recorder || t.recorder === browse))
        .slice()
        .sort((a, b) => a.talkgroup - b.talkgroup),
    ]),
  );

  const pickedBy = new Map(picked.map((t) => [keyOf(t), t]));
  const f = find.trim().toLowerCase();
  const matches = (t: HostTalkgroup) =>
    !f || String(t.talkgroup).includes(f) || `${t.alphaTag ?? ""} ${t.description ?? ""} ${t.tag ?? ""} ${t.group ?? ""}`.toLowerCase().includes(f);

  const rowOf = (system: string, tg: number, priority = DEFAULT_PRIORITY, recorder = browse): CardTg => ({
    ...(multi && recorder ? { recorder } : {}),
    system,
    tg,
    priority,
  });

  const choose = (system: string, tg: number, on: boolean, recorder = browse) => {
    if (multi && !recorder) return;
    const row = rowOf(system, tg, DEFAULT_PRIORITY, recorder);
    const k = keyOf(row);
    if (mode === "single") return setPicked(on ? [row] : []);
    setPicked(on ? [...picked.filter((t) => keyOf(t) !== k), row] : picked.filter((t) => keyOf(t) !== k));
  };
  const setPriority = (k: string, priority: number) =>
    setPicked(picked.map((t) => (keyOf(t) === k ? { ...t, priority: Math.min(9, Math.max(1, Math.round(priority) || DEFAULT_PRIORITY)) } : t)));
  const changeMode = (m: CardMode) => {
    setMode(m);
    if (m === "single") {
      // One talkgroup: keep the first pick (and its recorder).
      const first = picked[0];
      setPicked(first ? [first] : []);
      if (first?.recorder) setBrowse(first.recorder);
    }
  };
  const chooseBrowse = (id: string) => {
    if (id === browse) return;
    setBrowse(id);
    if (!scanLike) {
      // One-talkgroup card: switching recorder drops the previous pick.
      setPicked(picked.filter((t) => t.recorder === id));
    }
    setFind("");
  };
  const addManual = () => {
    const tg = Number(manualTg);
    const system = manualSystem || systems[0];
    if (!system || !Number.isInteger(tg) || tg < 0) return;
    choose(system, tg, true);
    setManualTg("");
  };

  const listed = (t: CardTg) =>
    cat.talkgroups.some((x) => x.system === t.system && x.talkgroup === t.tg && (!t.recorder || !x.recorder || x.recorder === t.recorder));
  const unlisted = picked.filter((t) => !listed(t));
  const otherRecPicks = multi && scanLike ? picked.filter((t) => t.recorder && t.recorder !== browse) : [];
  const ready =
    picked.length > 0 &&
    (mode !== "single" || picked.length === 1) &&
    (!multi || picked.every((t) => !!t.recorder));
  const save = () => {
    const tgs = (mode === "single" ? picked.slice(0, 1) : picked).map((t) => ({
      ...(multi && t.recorder ? { recorder: t.recorder } : multi && browse ? { recorder: browse } : {}),
      system: t.system,
      tg: t.tg,
      priority: t.priority,
    }));
    const base = initial ?? newCard(newId(), mode, tgs);
    onSave({ ...base, title: title.trim(), mode, talkgroups: tgs, resume });
  };

  const recorderLabel = (id: string) => cat.recorders.find((r) => r.id === id)?.name || id;

  return (
    <div class="overlay" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div class="dialog" role="dialog" aria-modal="true" aria-label={initial ? "Edit card" : "New card"}>
        <h2>{initial ? "Edit card" : "New card"}</h2>
        <div class="dialog-body">
          {multi && (
            <>
              <label class="field">
                <span class="field-label">{scanLike ? "Browse recorder" : "Recorder"}</span>
                <select value={browse} onChange={(e) => chooseBrowse(e.currentTarget.value)} aria-label="Recorder">
                  <option value="" disabled>
                    {cat.recorders.length ? "Choose a recorder…" : "No recorders connected"}
                  </option>
                  {cat.recorders.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name || r.id}
                      {r.connected ? "" : " (not connected)"}
                    </option>
                  ))}
                </select>
              </label>
              <p class="field-hint" style={{ margin: 0 }}>
                {scanLike
                  ? "Scan and priority cards can mix talkgroups from several recorders. Switch the browse list to add from another."
                  : "A one-talkgroup card listens to one recorder."}
              </p>
            </>
          )}
          <div class="grid2">
            <label class="field">
              <span class="field-label">Name (optional)</span>
              <input value={title} maxLength={80} placeholder="Shown at the top of the card" onInput={(e) => setTitle(e.currentTarget.value)} />
            </label>
            <div class="field">
              <span class="field-label">What it plays</span>
              <div class="seg" role="group" aria-label="Mode">
                {MODES.map((m) => (
                  <button key={m.id} class={mode === m.id ? "on" : ""} aria-pressed={mode === m.id} onClick={() => changeMode(m.id)}>
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <p class="field-hint" style={{ margin: 0 }}>
            {MODES.find((m) => m.id === mode)?.hint}
            {mode === "priority" && " Priority 9 is heard before 1."}
          </p>
          {mode === "priority" && (
            <label class="toggle">
              <input type="checkbox" checked={resume} onChange={(e) => setResume(e.currentTarget.checked)} />
              <span>Go back to a call that was interrupted, if it's still on the air</span>
            </label>
          )}

          {multi && !browse ? (
            <p class="empty">Select a recorder to see its talkgroups.</p>
          ) : (
            <>
              <input class="search" placeholder="Find a talkgroup by name or number…" value={find} onInput={(e) => setFind(e.currentTarget.value)} aria-label="Find a talkgroup" />

              {otherRecPicks.length > 0 && (
                <div class="tg-system">
                  <div class="tg-system-head">
                    <b>Also selected (other recorders)</b>
                    <span class="muted small">{otherRecPicks.length}</span>
                  </div>
                  <div class="tg-grid">
                    {otherRecPicks.map((t) => (
                      <Cell
                        key={keyOf(t)}
                        mode={mode}
                        t={t}
                        name={`${t.recorder ? recorderLabel(t.recorder) + " · " : ""}${host.tgName(t.system, t.tg, t.recorder)}`}
                        checked
                        onChoose={(system, tg, on) => choose(system, tg, on, t.recorder)}
                        onPriority={setPriority}
                      />
                    ))}
                  </div>
                </div>
              )}

              {unlisted.length > 0 && (
                <div class="tg-system">
                  <div class="tg-system-head">
                    <b class="warn-text">Not in the recorder's list</b>
                  </div>
                  <div class="tg-grid">
                    {unlisted
                      .filter((t) => !multi || !browse || t.recorder === browse)
                      .map((t) => (
                        <Cell key={keyOf(t)} mode={mode} t={t} name={`TG ${t.tg}`} checked missing onChoose={choose} onPriority={setPriority} />
                      ))}
                  </div>
                </div>
              )}

              {systems.map((system) => {
                const all = lists.get(system) ?? [];
                const shown = all.filter(matches);
                return (
                  <div class="tg-system" key={system}>
                    <div class="tg-system-head">
                      <span class="led" style={{ background: systemColor(system), color: systemColor(system) }} aria-hidden="true" />
                      <b>{system}</b>
                      <span class="muted small">
                        {all.length ? `${all.length} talkgroups` : "no talkgroup list: add one by number below"}
                      </span>
                    </div>
                    <div class="tg-grid">
                      {shown.map((t) => {
                        const row = rowOf(system, t.talkgroup);
                        const k = keyOf(row);
                        const p = pickedBy.get(k);
                        return (
                          <Cell
                            key={k}
                            mode={mode}
                            t={p ?? row}
                            name={t.alphaTag || `TG ${t.talkgroup}`}
                            title={[t.description, t.tag, t.group].filter(Boolean).join(" · ")}
                            checked={!!p}
                            onChoose={choose}
                            onPriority={setPriority}
                          />
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {systems.length === 0 && <p class="empty">The recorder hasn't told this page its systems yet.</p>}

              <div class="row">
                <span class="small muted">Add by number:</span>
                <select value={manualSystem || systems[0] || ""} onChange={(e) => setManualSystem(e.currentTarget.value)} aria-label="System">
                  {systems.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
                <input
                  class="search"
                  style={{ width: "8em" }}
                  inputMode="numeric"
                  placeholder="Talkgroup"
                  value={manualTg}
                  onInput={(e) => setManualTg(e.currentTarget.value)}
                  onKeyDown={(e) => e.key === "Enter" && addManual()}
                  aria-label="Talkgroup number"
                />
                <button class="btn small" onClick={addManual} disabled={!manualTg.trim()}>
                  Add
                </button>
              </div>
            </>
          )}
        </div>
        <div class="dialog-foot">
          <span class="muted small" style={{ marginRight: "auto" }}>
            {picked.length ? `${picked.length} selected` : "Pick at least one talkgroup"}
            {mode === "single" && picked.length === 1 ? `: ${host.tgName(picked[0].system, picked[0].tg, picked[0].recorder)}` : ""}
            {multi && scanLike && new Set(picked.map((t) => t.recorder).filter(Boolean)).size > 1
              ? ` · ${new Set(picked.map((t) => t.recorder).filter(Boolean)).size} recorders`
              : ""}
          </span>
          <button class="btn" onClick={onCancel}>
            Cancel
          </button>
          <button class="btn primary" disabled={!ready} onClick={save}>
            {initial ? "Save" : "Add card"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Cell({
  mode,
  t,
  name,
  title,
  checked,
  missing,
  onChoose,
  onPriority,
}: {
  mode: CardMode;
  t: CardTg;
  name: string;
  title?: string;
  checked: boolean;
  missing?: boolean;
  onChoose(system: string, tg: number, on: boolean): void;
  onPriority(key: string, p: number): void;
}) {
  return (
    <div class="row" style={{ flexWrap: "nowrap", gap: 4 }}>
      <label class={`tg-cell${missing ? " missing" : ""}`} title={title} style={{ flex: 1 }}>
        <input
          type={mode === "single" ? "radio" : "checkbox"}
          name="tg"
          checked={checked}
          onChange={(e) => onChoose(t.system, t.tg, mode === "single" ? true : e.currentTarget.checked)}
        />
        <span class="tg-cell-name">{name}</span>
        <span class="mono muted small">{t.tg}</span>
      </label>
      {mode === "priority" && checked && (
        <input
          class="prio"
          type="number"
          min="1"
          max="9"
          value={t.priority}
          aria-label={`Priority of ${name}`}
          onInput={(e) => onPriority(keyOf(t), Number(e.currentTarget.value))}
        />
      )}
    </div>
  );
}
