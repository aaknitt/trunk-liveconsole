import { describe, expect, it } from "vitest";
import { HOLD_GRACE_MS, ScanController, splitKey, tgKey, type ScanOptions } from "./scan.ts";

const A = "county:101";
const B = "county:202";
const C = "city:303";

const opts = (over: Partial<ScanOptions> = {}): ScanOptions => ({
  mode: "scan",
  quietMs: 1000,
  tgs: [
    { key: A, priority: 1 },
    { key: B, priority: 5 },
    { key: C, priority: 9 },
  ],
  ...over,
});

describe("keys", () => {
  it("joins and splits a talkgroup's key", () => {
    expect(tgKey("county", 101)).toBe(A);
    expect(splitKey(A)).toEqual({ system: "county", talkgroup: 101 });
    // (A short name may hold a colon.)
    expect(splitKey("a:b:7")).toEqual({ system: "a:b", talkgroup: 7 });
  });
});

describe("a single talkgroup", () => {
  it("plays its audio and nothing else's", () => {
    const s = new ScanController({ mode: "single", tgs: [{ key: A, priority: 1 }] });
    expect(s.feed(A, 0)).toEqual({ play: true, cut: false });
    expect(s.feed(B, 10)).toEqual({ play: false, cut: false });
    expect(s.current).toBe(A);
  });
});

describe("scan: first come, first served", () => {
  it("plays the first call and drops the one that comes while it's on", () => {
    const s = new ScanController(opts());
    expect(s.feed(A, 0).play).toBe(true);
    expect(s.feed(B, 100).play).toBe(false);
    expect(s.feed(A, 200).play).toBe(true);
    expect(s.feed(C, 300).play).toBe(false); // a higher priority doesn't matter here
    expect(s.current).toBe(A);
  });

  it("goes on to the call that has waited longest once the first is quiet", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.feed(B, 100);
    s.feed(C, 200);
    // A stops; B and C keep sending.
    s.feed(B, 900);
    s.feed(C, 900);
    s.tick(1500);
    expect(s.current).toBe(B);
    expect(s.feed(B, 1600).play).toBe(true);
    expect(s.feed(C, 1600).play).toBe(false);
  });

  it("takes a new call when nothing is playing", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.tick(5000);
    expect(s.current).toBeNull();
    expect(s.feed(B, 5100).play).toBe(true);
  });

  it("treats a talkgroup coming back after a gap as a new call", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.feed(B, 500);
    s.feed(B, 1200); // A went quiet at 0: it is over by 1200
    expect(s.current).toBe(B);
  });

  it("ignores talkgroups the card doesn't list", () => {
    const s = new ScanController(opts());
    expect(s.feed("other:1", 0)).toEqual({ play: false, cut: false });
    expect(s.current).toBeNull();
  });
});

describe("priority scan", () => {
  const p = (over: Partial<ScanOptions> = {}) => new ScanController(opts({ mode: "priority", ...over }));

  it("lets a higher priority take over at once, and cuts what was queued", () => {
    const s = p();
    expect(s.feed(A, 0)).toEqual({ play: true, cut: false });
    expect(s.feed(C, 100)).toEqual({ play: true, cut: true });
    expect(s.current).toBe(C);
    expect(s.feed(A, 200).play).toBe(false);
  });

  it("doesn't let a lower or equal priority interrupt", () => {
    const s = p({ tgs: [{ key: A, priority: 5 }, { key: B, priority: 5 }, { key: C, priority: 1 }] });
    s.feed(A, 0);
    expect(s.feed(B, 100).play).toBe(false);
    expect(s.feed(C, 100).play).toBe(false);
    expect(s.current).toBe(A);
  });

  it("goes back to the interrupted call if it's still on the air", () => {
    const s = p();
    s.feed(A, 0);
    s.feed(C, 100); // interrupts A
    s.feed(A, 300); // A's call goes on (dropped)
    s.feed(C, 400);
    s.feed(A, 900);
    s.feed(A, 1600); // C went quiet at 400 and is over by 1600
    expect(s.current).toBe(A);
    expect(s.feed(A, 1700).play).toBe(true);
  });

  it("without resume, the interrupted call stays dropped until its next call", () => {
    const s = p({ resume: false });
    s.feed(A, 0);
    s.feed(C, 100);
    s.feed(A, 900);
    s.feed(A, 1600);
    expect(s.current).toBeNull();
    expect(s.feed(A, 1700).play).toBe(false);
    // A's call ends, and a later one plays.
    s.tick(5000);
    expect(s.feed(A, 5100).play).toBe(true);
  });

  it("picks the best waiting call when the current one ends", () => {
    const s = p();
    s.feed(A, 0); // plays
    s.feed(A, 600);
    s.feed(B, 700); // B (5) interrupts A (1)
    expect(s.current).toBe(B);
    s.feed(A, 900);
    s.feed(C, 950); // C (9) interrupts B
    expect(s.current).toBe(C);
    s.feed(B, 1300);
    s.feed(A, 1400);
    s.tick(2100); // C quiet since 950
    expect(s.current).toBe(B);
  });
});

describe("hold", () => {
  it("keeps only the playing talkgroup, even when a higher priority comes", () => {
    const s = new ScanController(opts({ mode: "priority" }));
    s.feed(A, 0);
    s.hold(true);
    expect(s.held).toBe(A);
    expect(s.feed(C, 100)).toEqual({ play: false, cut: false });
    expect(s.feed(A, 200).play).toBe(true);
  });

  it("stays on the talkgroup between its calls, and lets go on request", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.hold(true);
    s.tick(5000);
    expect(s.current).toBeNull();
    expect(s.feed(B, 5100).play).toBe(false);
    expect(s.held).toBe(A);
    s.hold(false);
    expect(s.held).toBeNull();
    expect(s.feed(B, 5200).play).toBe(true);
  });

  it("holds the last one heard when nothing is playing", () => {
    const s = new ScanController(opts());
    expect(s.canHold).toBe(false);
    s.feed(B, 0);
    s.tick(5000);
    expect(s.canHold).toBe(true);
    s.hold(true);
    expect(s.held).toBe(B);
  });

  it("can't hold one that played long ago", () => {
    const s = new ScanController(opts());
    s.feed(B, 0);
    s.tick(HOLD_GRACE_MS - 1000);
    expect(s.canHold).toBe(true);
    s.tick(HOLD_GRACE_MS + 1000);
    expect(s.canHold).toBe(false);
    s.hold(true);
    expect(s.held).toBeNull();
  });

  it("remembers a talkgroup the scan picked up on its own as the last played", () => {
    // A plays and ends; B was already waiting, so the scan moves to B without a chunk of B's
    // being the one that asked. Skipping B must leave nothing to hold, not A.
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.feed(B, 100);
    s.feed(B, 1000);
    s.feed(B, 2000);
    s.tick(2000);
    expect(s.current).toBe(B);
    s.skip(B, 2100);
    expect(s.current).toBeNull();
    expect(s.canHold).toBe(false);
  });
});

describe("skipping a nuisance talkgroup", () => {
  it("stops what's playing and plays the next waiting call", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.feed(B, 100);
    expect(s.skip(A, 200)).toEqual({ play: false, cut: true });
    expect(s.current).toBe(B);
    expect(s.feed(B, 300).play).toBe(true);
    expect(s.feed(A, 400).play).toBe(false);
    expect([...s.skipped]).toEqual([A]);
  });

  it("needs no cut for a talkgroup that isn't playing", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    expect(s.skip(B, 100).cut).toBe(false);
  });

  it("is undone by clearing the skips, or by unskipping one", () => {
    const s = new ScanController(opts());
    s.skip(A, 0);
    s.skip(B, 0);
    s.unskip(A);
    expect(s.feed(A, 10).play).toBe(true);
    s.clearSkips();
    expect(s.skipped.size).toBe(0);
    s.tick(5000);
    expect(s.feed(B, 5100).play).toBe(true);
  });

  it("stays when going from hold back to scan, and when the audio is switched off and on", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.hold(true);
    s.skip(B, 100);
    s.hold(false);
    expect([...s.skipped]).toEqual([B]);
    s.reset();
    expect([...s.skipped]).toEqual([B]);
    expect(s.feed(B, 200).play).toBe(false);
    s.clearSkips();
    expect(s.skipped.size).toBe(0);
    expect(s.feed(B, 300).play).toBe(true);
  });

  it("lets go of a hold on the skipped talkgroup", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.hold(true);
    s.skip(A, 100);
    expect(s.held).toBeNull();
  });
});

describe("configure", () => {
  it("drops what a new list no longer names, and keeps the rest", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.skip(B, 0);
    s.configure(opts({ tgs: [{ key: B, priority: 5 }, { key: C, priority: 9 }] }));
    expect(s.current).toBeNull();
    expect([...s.skipped]).toEqual([B]);
    s.configure(opts({ tgs: [{ key: A, priority: 1 }, { key: C, priority: 9 }] }));
    expect(s.skipped.size).toBe(0);
  });

  it("reset forgets the calls on the air", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.reset();
    expect(s.active(10)).toEqual([]);
    expect(s.current).toBeNull();
  });
});

describe("release: another card plays the call", () => {
  it("lets go without skipping, and moves on to a call that waits", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.feed(B, 100); // waits
    expect(s.release(A, 200)).toEqual({ play: false, cut: true });
    expect(s.skipped.size).toBe(0);
    expect(s.current).toBe(B);
  });

  it("doesn't cut what it wasn't playing, and asks again at the next chunk", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    expect(s.release(B, 100)).toEqual({ play: false, cut: false });
    expect(s.current).toBe(A);
    s.tick(5000);
    expect(s.feed(B, 5100).play).toBe(true);
  });

  it("keeps a hold", () => {
    const s = new ScanController(opts());
    s.feed(A, 0);
    s.hold(true);
    s.release(A, 100);
    expect(s.held).toBe(A);
  });
});
