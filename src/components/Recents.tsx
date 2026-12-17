import type { CardConfig } from "../cards.ts";
import { entryName, mmss, systemColor, timeOf, unitLabel } from "../format.ts";
import { lastTalker } from "../live.ts";
import { playable } from "../recents.ts";
import type { CardRuntime } from "../runtime.ts";
import type { CallEntry, Recorder } from "../types.ts";

/**
 * A card's recent recordings, newest first, each to play back through the card's volume and pan.
 * `rows` is the recorder's call store's answer joined with the calls recorded since (see
 * hooks.ts, recents.ts).
 */
export function Recents({ meta, cfg, rt, rows, error, loading, replaying }: { meta: Recorder; cfg: CardConfig; rt: CardRuntime; rows: CallEntry[]; error: string | null; loading: boolean; replaying: string | null }) {
  const multi = new Set(cfg.talkgroups.map((t) => t.system)).size > 1;
  return (
    <div>
      <h3>Recent recordings</h3>
      {error && <p class="small warn-text">{error}</p>}
      {rows.length === 0 ? (
        <p class="empty small">{loading ? "Loading…" : "No recorded calls yet."}</p>
      ) : (
        <ul class="listen-calls">
          {rows.map((e) => {
            const on = replaying === e.path;
            const ok = playable(e);
            return (
              <li key={e.path}>
                <button class={on ? "playing" : ""} disabled={!ok} aria-current={on || undefined} onClick={() => rt.replay(e)} title={ok ? (on ? "Stop" : "Play this recording") : "Its audio isn't kept"}>
                  <span class="mono muted small">{timeOf(e.record.start_time_ms)}</span>
                  <span class="led" style={{ background: systemColor(e.record.short_name ?? ""), color: systemColor(e.record.short_name ?? "") }} aria-hidden="true" />
                  <span class="lc-tg">
                    <span class="lc-name">{entryName(e)}</span>
                    <span class="muted small lc-sub">
                      {multi ? `${e.record.short_name ?? ""} · ` : ""}
                      {talker(meta, e)}
                    </span>
                  </span>
                  {e.record.emergency ? <span class="badge bad">EMERG</span> : null}
                  <span class="mono small muted">{mmss(e.record.call_length_ms / 1000)}</span>
                  <span class="lc-state small">{on ? "■ stop" : ok ? "▶" : ""}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {rt.state.replayError && <p class="small warn-text">{rt.state.replayError}</p>}
    </div>
  );
}

function talker(meta: Recorder, e: CallEntry): string {
  const t = lastTalker(e);
  return t ? unitLabel(meta, e.record.short_name ?? "", t.unit, t.tag) : "";
}
