import { describe, expect, it } from "vitest";
import { overReceives, reorder, takesFilters } from "./cards.ts";

const ids = (l: readonly { id: string }[]) => l.map((c) => c.id).join("");
const abcd = ["a", "b", "c", "d"].map((id) => ({ id }));

describe("reorder", () => {
  it("moves a card before or after another", () => {
    expect(ids(reorder(abcd, "d", "b", "before"))).toBe("adbc");
    expect(ids(reorder(abcd, "a", "c", "after"))).toBe("bcad");
    expect(ids(reorder(abcd, "a", "d", "after"))).toBe("bcda");
    expect(ids(reorder(abcd, "d", "a", "before"))).toBe("dabc");
  });

  it("returns the same list when nothing moves", () => {
    expect(reorder(abcd, "b", "b", "before")).toBe(abcd);
    expect(reorder(abcd, "b", "c", "before")).toBe(abcd);
    expect(reorder(abcd, "c", "b", "after")).toBe(abcd);
    expect(reorder(abcd, "x", "b", "before")).toBe(abcd);
    expect(reorder(abcd, "a", "x", "after")).toBe(abcd);
  });

  it("doesn't change the list it is given", () => {
    reorder(abcd, "d", "a", "before");
    expect(ids(abcd)).toBe("abcd");
  });
});

describe("takesFilters", () => {
  it("is the recorder's audioOpus, or listenFilters of the first builds with filters; neither is an older recorder", () => {
    expect(takesFilters(["calls", "audioOpus"])).toBe(true);
    expect(takesFilters(["listenFilters", "audioOpus"])).toBe(true);
    expect(takesFilters(["listenFilters"])).toBe(true);
    expect(takesFilters(["calls", "history"])).toBe(false);
    expect(takesFilters(undefined)).toBe(false);
  });

  it("decides whether a scan card says it's sent more than it plays", () => {
    const scan = { talkgroups: [{ system: "a", tg: 1 }, { system: "a", tg: 2 }] } as Parameters<typeof overReceives>[0];
    expect(overReceives(scan, takesFilters(["audioOpus"]))).toBe(false);
    expect(overReceives(scan, takesFilters(["calls"]))).toBe(true);
  });
});
