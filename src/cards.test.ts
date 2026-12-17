import { describe, expect, it } from "vitest";
import { reorder } from "./cards.ts";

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
