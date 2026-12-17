import { describe, expect, it } from "vitest";
import { listenFilter, listenWant, matchedKey, newCard } from "./cards.ts";
import { callKeys, callTalkgroups, PatchBook, type StandingPatch } from "./patches.ts";

const m = (talkgroup: number) => ({ talkgroup, alphaTag: `TG${talkgroup}` });
const patch = (sg: number, ...members: number[]): StandingPatch => ({ supergroup: m(sg), members: members.map(m) });

describe("PatchBook", () => {
  it("says what is patched with a talkgroup", () => {
    const b = new PatchBook();
    expect(b.set("county", [patch(900, 101, 202)])).toBe(true);
    expect(b.has("county", 101)).toBe(true);
    expect(b.has("county", 900)).toBe(true);
    expect(b.has("county", 5)).toBe(false);
    expect(b.has("city", 101)).toBe(false);
    expect(b.group("county", 101).sort()).toEqual([101, 202, 900]);
    expect(b.group("county", 5)).toEqual([5]);
  });

  it("reports only real changes, and forgets a patch that ends", () => {
    const b = new PatchBook();
    b.set("county", [patch(900, 101)]);
    expect(b.set("county", [patch(900, 101)])).toBe(false);
    expect(b.set("county", [])).toBe(true);
    expect(b.has("county", 101)).toBe(false);
    expect(b.set("county", [])).toBe(false);
  });
});

describe("a call's talkgroups", () => {
  it("joins its own, those the call lists, and those of a patch standing with it", () => {
    const b = new PatchBook();
    b.set("county", [patch(900, 101, 202)]);
    expect([...callTalkgroups("county", { talkgroup: 900 }, b)].sort()).toEqual([101, 202, 900]);
    expect([...callTalkgroups("county", { talkgroup: 7, patched: [m(8)] }, new PatchBook())].sort()).toEqual([7, 8]);
    expect([...callKeys("county", { talkgroup: 7 }, b)]).toEqual(["county:7"]);
  });
});

describe("a card in a patch", () => {
  const one = newCard("a", "single", [{ system: "county", tg: 101, priority: 1 }]);

  it("asks for its whole system while a patch with its talkgroup stands", () => {
    const b = new PatchBook();
    expect(listenFilter(one, b)).toEqual({ system: "county", talkgroup: 101 });
    b.set("county", [patch(900, 101, 202)]);
    expect(listenFilter(one, b)).toEqual({ system: "county" });
    b.set("county", []);
    expect(listenFilter(one, b)).toEqual({ system: "county", talkgroup: 101 });
    expect(listenFilter(one)).toEqual({ system: "county", talkgroup: 101 });
  });

  it("asks for a whole system, among the exact filters of a scan, while a patch with one of its talkgroups stands", () => {
    const scan = newCard("a", "scan", [
      { system: "county", tg: 101, priority: 1 },
      { system: "county", tg: 303, priority: 1 },
      { system: "city", tg: 7, priority: 1 },
    ]);
    const b = new PatchBook();
    expect(listenWant(scan, b).filters).toEqual([{ system: "county", talkgroup: 101 }, { system: "county", talkgroup: 303 }, { system: "city", talkgroup: 7 }]);
    b.set("county", [patch(900, 101, 202)]);
    expect(listenWant(scan, b).filters).toEqual([{ system: "county" }, { system: "city", talkgroup: 7 }]);
    b.set("county", []);
    expect(listenWant(scan, b).filters).toHaveLength(3);
  });

  it("matches a call by its own talkgroup, or one patched with it", () => {
    expect(matchedKey(one, "county", 101, new Set([101]))).toBe("county:101");
    expect(matchedKey(one, "county", 900, new Set([900, 101, 202]))).toBe("county:101");
    expect(matchedKey(one, "county", 900, new Set([900, 202]))).toBeNull();
    expect(matchedKey(one, "city", 101, new Set([101]))).toBeNull();
  });

  it("prefers the card's own talkgroup, then the highest priority", () => {
    const scan = newCard("s", "priority", [
      { system: "county", tg: 101, priority: 1 },
      { system: "county", tg: 202, priority: 9 },
    ]);
    expect(matchedKey(scan, "county", 101, new Set([101, 202]))).toBe("county:101");
    expect(matchedKey(scan, "county", 900, new Set([900, 101, 202]))).toBe("county:202");
  });
});
