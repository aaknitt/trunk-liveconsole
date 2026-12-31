import { describe, expect, it } from "vitest";
import { cardName, listenFilter, listenWant, newCard, overReceives, scanOptions, wantById } from "./cards.ts";
import {
  LAYOUT_KEY,
  LAYOUT_VERSION,
  deletePreset,
  emptyLayout,
  exportLayout,
  importLayout,
  listPresets,
  loadLayout,
  readLayout,
  renamePreset,
  saveLayout,
  savePreset,
  type KV,
  type Layout,
} from "./storage.ts";

function memory(): KV & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
}

const tg = (system: string, n: number, priority = 5) => ({ system, tg: n, priority });

function sample(): Layout {
  return {
    version: LAYOUT_VERSION,
    muted: true,
    compact: true,
    activeOnly: true,
    cards: [
      { ...newCard("a", "single", [tg("county", 101)], "Fire dispatch"), volume: 0.5, pan: -0.5, audioOn: true, collapsed: false },
      newCard("b", "priority", [tg("county", 101, 2), tg("county", 202, 8), tg("city", 7)], ""),
    ],
  };
}

describe("cards", () => {
  it("asks the recorder for just what a card needs", () => {
    expect(listenFilter(newCard("a", "single", [tg("county", 101)]))).toEqual({ system: "county", talkgroup: 101 });
    expect(listenFilter(newCard("a", "scan", [tg("county", 101), tg("county", 202)]))).toEqual({ system: "county" });
    expect(listenFilter(newCard("a", "scan", [tg("county", 101), tg("city", 202)]))).toEqual({});
    // (A scan of one talkgroup is that talkgroup.)
    expect(listenFilter(newCard("a", "scan", [tg("county", 101)]))).toEqual({ system: "county", talkgroup: 101 });
  });

  it("asks a recorder that takes several filters for exactly a card's talkgroups, and an older one for what it reads", () => {
    const scan = newCard("a", "scan", [tg("county", 101), tg("county", 202), tg("city", 7)]);
    expect(listenWant(scan)).toEqual({ filters: [{ system: "county", talkgroup: 101 }, { system: "county", talkgroup: 202 }, { system: "city", talkgroup: 7 }] });
    // The one an older recorder reads is as it was: a superset.
    const one = newCard("a", "scan", [tg("county", 101), tg("county", 202)]);
    expect(listenWant(one)).toEqual({ system: "county", filters: [{ system: "county", talkgroup: 101 }, { system: "county", talkgroup: 202 }] });
    // One talkgroup has nothing to add.
    expect(listenWant(newCard("a", "single", [tg("county", 101)]))).toEqual({ system: "county", talkgroup: 101 });
  });

  it("names the systems by id for a recorder that wants that", () => {
    const ids: Record<string, number> = { county: 3, city: 5 };
    const byId = (c: Parameters<typeof listenWant>[0]) => wantById(listenWant(c), (s) => ids[s]);
    expect(byId(newCard("a", "single", [tg("county", 101)]))).toEqual({ system: 3, talkgroup: 101 });
    expect(byId(newCard("a", "scan", [tg("county", 101), tg("city", 7)]))).toEqual({ filters: [{ system: 3, talkgroup: 101 }, { system: 5, talkgroup: 7 }] });
    // (Not every system's calls, for one that's gone.)
    expect(byId(newCard("a", "single", [tg("gone", 1)]))).toEqual({ system: 0, talkgroup: 1 });
  });

  it("says when a card is sent more than it plays", () => {
    expect(overReceives(newCard("a", "single", [tg("county", 101)]))).toBe(false);
    expect(overReceives(newCard("a", "scan", [tg("county", 101), tg("county", 102)]))).toBe(true);
    expect(overReceives(newCard("a", "scan", [tg("county", 101), tg("county", 102)]), true)).toBe(false);
  });

  it("keeps a single card to one talkgroup", () => {
    expect(newCard("a", "single", [tg("county", 1), tg("county", 2)]).talkgroups).toHaveLength(1);
  });

  it("gives the scan controller its talkgroups and priorities", () => {
    const o = scanOptions(newCard("a", "priority", [tg("county", 101, 2)]));
    expect(o).toEqual({ mode: "priority", tgs: [{ key: "county:101", priority: 2 }], resume: true });
  });

  it("names a card by its title, else by its talkgroups", () => {
    const name = (s: string, n: number) => `${s} ${n}`;
    expect(cardName(newCard("a", "single", [tg("county", 1)], "  Fire "), name)).toBe("Fire");
    expect(cardName(newCard("a", "single", [tg("county", 1)]), name)).toBe("county 1");
    expect(cardName(newCard("a", "scan", [tg("county", 1), tg("county", 2), tg("city", 3)]), name)).toBe("county 1 + 2 more");
  });
});

describe("reading a layout", () => {
  it("round-trips a layout", () => {
    const r = readLayout(JSON.parse(JSON.stringify(sample())));
    expect(r.ok && r.value).toEqual(sample());
  });

  it("reads compact as a setting of the layout: off for a layout saved before it, and for anything but true", () => {
    const old = { version: 1, cards: [] as unknown[] };
    expect(readLayout(old).ok && (readLayout(old) as { value: Layout }).value.compact).toBe(false);
    for (const compact of ["yes", 1, null]) expect((readLayout({ ...old, compact }) as { value: Layout }).value.compact).toBe(false);
    expect((readLayout({ ...old, compact: true }) as { value: Layout }).value.compact).toBe(true);
  });

  it("keeps compact in a saved layout and in a file", () => {
    const kv = memory();
    savePreset(kv, "phone", sample());
    expect(listPresets(kv)[0].layout.compact).toBe(true);
    const r = importLayout(exportLayout(sample()));
    expect(r.ok && r.value.compact).toBe(true);
  });

  it("refuses what isn't a layout, or is from a newer version", () => {
    for (const x of [null, 5, "x", [], {}, { version: 1 }, { version: 0, cards: [] }]) expect(readLayout(x).ok).toBe(false);
    const newer = readLayout({ version: LAYOUT_VERSION + 1, cards: [] });
    expect(newer.ok).toBe(false);
    expect(!newer.ok && newer.error).toMatch(/newer version/);
  });

  it("puts numbers in range and fills in what's missing", () => {
    const r = readLayout({
      version: 1,
      cards: [{ id: "a", mode: "scan", volume: 7, pan: -9, talkgroups: [{ system: "county", tg: 5, priority: 99 }] }],
    });
    expect(r.ok && r.value.cards[0]).toEqual({
      id: "a",
      title: "",
      mode: "scan",
      talkgroups: [{ system: "county", tg: 5, priority: 9 }],
      volume: 1,
      pan: -1,
      audioOn: false,
      collapsed: true,
      resume: true,
    });
  });

  it("leaves out cards that make no sense, and counts them", () => {
    const r = readLayout({
      version: 1,
      cards: [{ id: "a", talkgroups: [] }, 5, { id: "b", talkgroups: [{ system: "county", tg: "x" }] }, { id: "c", talkgroups: [{ system: "county", tg: 3 }] }],
    });
    expect(r.ok && r.value.cards.map((c) => c.id)).toEqual(["c"]);
    expect(r.ok && r.skipped).toBe(3);
  });

  it("makes ids unique, drops repeated talkgroups, and reads an unknown mode as single", () => {
    const t = { system: "county", tg: 1 };
    const r = readLayout({ version: 1, cards: [{ id: "a", mode: "bogus", talkgroups: [t, t, { system: "county", tg: 2 }] }, { id: "a", talkgroups: [t] }] });
    if (!r.ok) throw new Error(r.error);
    const [x, y] = r.value.cards;
    expect(x.mode).toBe("single");
    expect(x.talkgroups).toHaveLength(1);
    expect(y.id).not.toBe("a");
  });
});

describe("the layout in use", () => {
  it("is kept and loaded", () => {
    const kv = memory();
    expect(saveLayout(kv, sample())).toBe(true);
    expect(loadLayout(kv)).toEqual(sample());
  });

  it("is empty when there's none, or what's there is damaged", () => {
    const kv = memory();
    expect(loadLayout(kv)).toEqual(emptyLayout());
    kv.setItem(LAYOUT_KEY, "{not json");
    expect(loadLayout(kv)).toEqual(emptyLayout());
    kv.setItem(LAYOUT_KEY, JSON.stringify({ version: 99, cards: [] }));
    expect(loadLayout(kv)).toEqual(emptyLayout());
  });

  it("says when the browser won't keep it", () => {
    const full: KV = { getItem: () => null, setItem: () => { throw new Error("quota"); }, removeItem: () => {} };
    expect(saveLayout(full, sample())).toBe(false);
  });
});

describe("files", () => {
  it("export then import gives the layout back, with its name", () => {
    const r = importLayout(exportLayout(sample(), "Night shift"));
    expect(r.ok && r.value).toEqual(sample());
    expect(r.ok && r.name).toBe("Night shift");
  });

  it("explains a file it can't use", () => {
    expect(importLayout("nope")).toEqual({ ok: false, error: "That file isn't JSON." });
    expect(importLayout("{}").ok).toBe(false);
    const none = importLayout(JSON.stringify({ version: 1, cards: [{ id: "x", talkgroups: [] }] }));
    expect(!none.ok && none.error).toMatch(/no usable cards/);
  });
});

describe("presets", () => {
  it("are saved, listed newest first, replaced by name, and deleted", () => {
    const kv = memory();
    expect(savePreset(kv, "Fire", sample(), 1)).toBe(true);
    expect(savePreset(kv, "EMS", emptyLayout(), 2)).toBe(true);
    expect(listPresets(kv).map((p) => p.name)).toEqual(["EMS", "Fire"]);
    expect(savePreset(kv, "Fire", emptyLayout(), 3)).toBe(true);
    expect(listPresets(kv).map((p) => p.name)).toEqual(["Fire", "EMS"]);
    expect(listPresets(kv)[0].layout.cards).toHaveLength(0);
    expect(deletePreset(kv, "EMS")).toBe(true);
    expect(listPresets(kv).map((p) => p.name)).toEqual(["Fire"]);
  });

  it("refuse a blank name", () => {
    expect(savePreset(memory(), "   ", sample())).toBe(false);
  });

  it("can be renamed, but not to a name in use", () => {
    const kv = memory();
    savePreset(kv, "Fire", sample(), 1);
    savePreset(kv, "EMS", sample(), 2);
    expect(renamePreset(kv, "Fire", "EMS")).toBe(false);
    expect(renamePreset(kv, "Nope", "X")).toBe(false);
    expect(renamePreset(kv, "Fire", "Fire dept")).toBe(true);
    expect(listPresets(kv).map((p) => p.name).sort()).toEqual(["EMS", "Fire dept"]);
  });

  it("skip entries that can't be read", () => {
    const kv = memory();
    kv.setItem("liveconsole.presets", JSON.stringify([{ name: "ok", layout: sample(), saved: 1 }, { name: "bad", layout: { version: 9 } }, 3]));
    expect(listPresets(kv).map((p) => p.name)).toEqual(["ok"]);
  });
});
