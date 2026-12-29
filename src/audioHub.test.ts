import { describe, expect, it } from "vitest";
import { mergeWants } from "./audioHub.ts";

describe("mergeWants", () => {
  it("is false with no cards", () => {
    expect(mergeWants([])).toBe(false);
  });

  it("keeps a single talkgroup", () => {
    expect(mergeWants([{ system: "county", talkgroup: 101 }])).toEqual({
      system: "county",
      talkgroup: 101,
      filters: [{ system: "county", talkgroup: 101 }],
    });
  });

  it("unions several talkgroups into filters", () => {
    expect(
      mergeWants([
        { system: "county", talkgroup: 101 },
        { system: "county", talkgroup: 202 },
        { system: "city", talkgroup: 7 },
      ]),
    ).toEqual({
      filters: [
        { system: "county", talkgroup: 101 },
        { system: "county", talkgroup: 202 },
        { system: "city", talkgroup: 7 },
      ],
    });
  });

  it("dedupes the same talkgroup asked twice", () => {
    expect(
      mergeWants([
        { system: "county", talkgroup: 101 },
        { system: "county", talkgroup: 101 },
      ]),
    ).toEqual({
      system: "county",
      talkgroup: 101,
      filters: [{ system: "county", talkgroup: 101 }],
    });
  });

  it("drops talkgroup filters covered by a whole-system filter", () => {
    expect(
      mergeWants([
        { system: "county", talkgroup: 101 },
        { filters: [{ system: "county" }, { system: "city", talkgroup: 7 }] },
      ]),
    ).toEqual({
      filters: [{ system: "county" }, { system: "city", talkgroup: 7 }],
    });
  });

  it("asks for everything when any card does", () => {
    expect(mergeWants([{ system: "county", talkgroup: 1 }, {}])).toEqual({});
  });

  it("reads filters from a scan card's listenWant shape", () => {
    expect(
      mergeWants([
        {
          system: "county",
          filters: [
            { system: "county", talkgroup: 101 },
            { system: "county", talkgroup: 202 },
          ],
        },
      ]),
    ).toEqual({
      filters: [
        { system: "county", talkgroup: 101 },
        { system: "county", talkgroup: 202 },
      ],
    });
  });
});
