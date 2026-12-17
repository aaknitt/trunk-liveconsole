import { describe, expect, it } from "vitest";
import { newCard } from "./cards.ts";
import { lastTalker, liveView } from "./live.ts";
import { PatchBook } from "./patches.ts";
import { mergeRecents, playable, recentQueries } from "./recents.ts";
import type { CallEntry, CallView } from "./types.ts";

const call = (over: Partial<CallView>): CallView => ({
  id: 1,
  system: 0,
  systemName: "county",
  talkgroup: 101,
  alphaTag: "Fire",
  freqHz: 857_000_000,
  analog: false,
  state: "recording",
  reason: null,
  encrypted: false,
  decrypted: false,
  emergency: false,
  startS: 100,
  sources: [],
  ...over,
});

const entry = (path: string, tg: number, start: number, over: Partial<CallEntry["record"]> = {}, audio?: boolean): CallEntry => ({
  path,
  ...(audio === undefined ? {} : { audio }),
  record: {
    call_num: 1,
    short_name: "county",
    talkgroup: tg,
    talkgroup_tag: "",
    talkgroup_description: "",
    talkgroup_group_tag: "",
    talkgroup_group: "",
    freq: 0,
    start_time_ms: start,
    call_length_ms: 1000,
    emergency: 0,
    encrypted: 0,
    ...over,
  },
});

const tg = (system: string, n: number, priority = 5) => ({ system, tg: n, priority });

describe("liveView", () => {
  const scan = newCard("a", "scan", [tg("county", 101), tg("county", 202), tg("city", 7)]);

  it("shows the call a card follows, then the others", () => {
    const calls = [call({ id: 1, talkgroup: 101, startS: 100 }), call({ id: 2, talkgroup: 202, startS: 110 })];
    const v = liveView(scan, calls, [], new Set(), "county:202");
    expect(v.call?.id).toBe(2);
    expect(v.others.map((c) => c.id)).toEqual([1]);
  });

  it("ignores calls of other talkgroups, and the same number on another system", () => {
    const calls = [call({ talkgroup: 999 }), call({ systemName: "city", talkgroup: 101 })];
    expect(liveView(scan, calls, [], new Set(), null).call).toBeNull();
  });

  it("prefers a recorded call, then (priority) the better talkgroup, then the one on longest", () => {
    const cfg = newCard("p", "priority", [tg("county", 101, 1), tg("county", 202, 9), tg("city", 7, 9)]);
    const calls = [
      call({ id: 1, talkgroup: 101, startS: 1 }),
      call({ id: 2, talkgroup: 202, startS: 50, state: "monitoring" }),
      call({ id: 3, systemName: "city", talkgroup: 7, startS: 40 }),
      call({ id: 4, talkgroup: 202, startS: 30 }),
    ];
    const v = liveView(cfg, calls, [], new Set(), null);
    expect(v.call?.id).toBe(4);
    expect(v.others.map((c) => c.id)).toEqual([3, 1, 2]);
  });

  it("leaves out skipped talkgroups", () => {
    const calls = [call({ talkgroup: 101 })];
    const hist = [entry("p/1", 101, 5)];
    const v = liveView(scan, calls, hist, new Set(["county:101"]), null);
    expect(v.call).toBeNull();
    expect(v.last).toBeNull();
  });

  it("falls back to the latest recorded call of its talkgroups", () => {
    const hist = [entry("p/3", 555, 30), entry("p/2", 202, 20), entry("p/1", 101, 10)];
    expect(liveView(scan, [], hist, new Set(), null).last?.path).toBe("p/2");
  });

  it("names who spoke last on a recorded call", () => {
    const e = entry("p", 1, 1, { srcList: [{ src: 0 }, { src: 11, tag: "Engine 1" }, { src: 12 }] });
    expect(lastTalker(e)).toEqual({ unit: 12, tag: "" });
    expect(lastTalker(entry("p", 1, 1))).toBeNull();
  });
});

describe("recents", () => {
  const cfg = newCard("a", "scan", [tg("county", 101), tg("county", 202)]);

  it("joins what was fetched and what's been recorded since, once each, newest first", () => {
    const hist = [entry("p/5", 101, 50), entry("p/4", 999, 40), entry("p/3", 202, 30)];
    const fetched = [entry("p/3", 202, 30), entry("p/2", 202, 20), entry("p/1", 101, 10)];
    expect(mergeRecents(cfg, fetched, hist).map((e) => e.path)).toEqual(["p/5", "p/3", "p/2", "p/1"]);
  });

  it("limits the list and drops skipped talkgroups", () => {
    const many = Array.from({ length: 10 }, (_, i) => entry(`p/${i}`, i % 2 ? 101 : 202, i));
    expect(mergeRecents(cfg, many, [], new Set(), 3)).toHaveLength(3);
    expect(mergeRecents(cfg, many, [], new Set(["county:101"])).every((e) => e.record.talkgroup === 202)).toBe(true);
  });

  it("asks the call store for each talkgroup, or each system when there are many", () => {
    expect(recentQueries(cfg)).toEqual([
      { system: "county", talkgroup: 101, limit: 20 },
      { system: "county", talkgroup: 202, limit: 20 },
    ]);
    const big = newCard("b", "scan", Array.from({ length: 8 }, (_, i) => tg(i < 5 ? "county" : "city", i)));
    expect(recentQueries(big)).toEqual([
      { system: "county", limit: 100 },
      { system: "city", limit: 100 },
    ]);
  });

  it("can't play a call with no audio kept, or an encrypted one that wasn't decrypted", () => {
    expect(playable(entry("p", 1, 1))).toBe(true);
    expect(playable(entry("p", 1, 1, {}, false))).toBe(false);
    expect(playable(entry("p", 1, 1, { encrypted: 1 }))).toBe(false);
    expect(playable(entry("p", 1, 1, { encrypted: 1, decrypted: 1 }))).toBe(true);
  });
});

describe("patched calls", () => {
  const card = newCard("p", "scan", [tg("county", 101), tg("county", 202)]);
  const patched = call({ id: 5, talkgroup: 900, alphaTag: "Super", patched: [{ talkgroup: 202, alphaTag: "Police" }] });

  it("is on the air on a card that has any talkgroup of the patch", () => {
    expect(liveView(card, [patched], [], new Set(), null).call?.id).toBe(5);
    const other = newCard("o", "single", [tg("county", 303)]);
    expect(liveView(other, [patched], [], new Set(), null).call).toBeNull();
  });

  it("follows a patch standing, even where the call lists none", () => {
    const book = new PatchBook();
    book.set("county", [{ supergroup: { talkgroup: 900, alphaTag: "S" }, members: [{ talkgroup: 101, alphaTag: "Fire" }] }]);
    const bare = call({ id: 6, talkgroup: 900 });
    expect(liveView(card, [bare], [], new Set(), null).call).toBeNull();
    expect(liveView(card, [bare], [], new Set(), null, { book }).call?.id).toBe(6);
  });

  it("leaves out a call another card plays, and one of a skipped talkgroup", () => {
    expect(liveView(card, [patched], [], new Set(), null, { exclude: new Set([5]) }).call).toBeNull();
    expect(liveView(card, [patched], [], new Set(["county:202"]), null).call).toBeNull();
  });

  it("finds a recorded patched call by the talkgroups it was patched with", () => {
    const e = entry("p1", 900, 1000, { patched_talkgroups: [101] });
    expect(liveView(card, [], [e], new Set(), null).last?.path).toBe("p1");
    expect(mergeRecents(card, [e], []).map((x) => x.path)).toEqual(["p1"]);
  });
});
