import { describe, expect, it } from "vitest";
import { PlayArbiter, type ArbiterCard } from "./arbiter.ts";

const A = "county:101";
const B = "county:202";
const card = (over: Partial<ArbiterCard>): ArbiterCard => ({ name: "card", order: 0, single: null, live: true, ...over });
const keys = (...k: string[]) => new Set(k);

describe("a card dedicated to a talkgroup", () => {
  it("plays its calls, and a scan card leaves them to it", () => {
    const a = new PlayArbiter(1000);
    a.update("one", card({ name: "Fire", single: A }));
    a.update("scan", card({ name: "Scan", order: 1 }));
    expect(a.playsElsewhere("scan", 7, keys(A), 0)).toBe("one");
    expect(a.playsElsewhere("one", 7, keys(A), 0)).toBeNull();
    expect(a.name("one")).toBe("Fire");
  });

  it("leaves the other talkgroups to the scan card", () => {
    const a = new PlayArbiter(1000);
    a.update("one", card({ single: A }));
    a.update("scan", card({ order: 1 }));
    expect(a.playsElsewhere("scan", 8, keys(B), 0)).toBeNull();
  });

  it("doesn't count when its audio is off, it isn't connected, or it is replaying", () => {
    const a = new PlayArbiter(1000);
    a.update("one", card({ single: A, live: false }));
    a.update("scan", card({ order: 1 }));
    expect(a.playsElsewhere("scan", 7, keys(A), 0)).toBeNull();
    a.update("one", card({ single: A, live: true }));
    expect(a.playsElsewhere("scan", 7, keys(A), 0)).toBe("one");
  });

  it("counts for any talkgroup of a patched call", () => {
    const a = new PlayArbiter(1000);
    a.update("one", card({ single: B }));
    a.update("scan", card({ order: 1 }));
    expect(a.playsElsewhere("scan", 7, keys(A, B), 0)).toBe("one");
  });

  it("the first in the layout wins when two are dedicated to it", () => {
    const a = new PlayArbiter(1000);
    a.update("late", card({ single: A, order: 5 }));
    a.update("early", card({ single: A, order: 2 }));
    expect(a.playsElsewhere("late", 7, keys(A), 0)).toBe("early");
    expect(a.playsElsewhere("early", 7, keys(A), 0)).toBeNull();
  });

  it("is dropped when the card goes", () => {
    const a = new PlayArbiter(1000);
    a.update("one", card({ single: A }));
    a.update("scan", card({ order: 1 }));
    a.remove("one");
    expect(a.playsElsewhere("scan", 7, keys(A), 0)).toBeNull();
  });
});

describe("scan cards", () => {
  it("first come, first served, while the call goes on", () => {
    const a = new PlayArbiter(1000);
    a.update("s1", card({}));
    a.update("s2", card({ order: 1 }));
    expect(a.playsElsewhere("s1", 7, keys(A), 0)).toBeNull();
    a.claim("s1", 7, 0);
    expect(a.playsElsewhere("s2", 7, keys(A), 500)).toBe("s1");
    expect(a.playsElsewhere("s1", 7, keys(A), 500)).toBeNull();
    a.claim("s1", 7, 500);
    expect(a.playsElsewhere("s2", 7, keys(A), 1400)).toBe("s1");
  });

  it("frees the call once the first has stopped playing it, or can't", () => {
    const a = new PlayArbiter(1000);
    a.update("s1", card({}));
    a.update("s2", card({ order: 1 }));
    a.claim("s1", 7, 0);
    expect(a.playsElsewhere("s2", 7, keys(A), 1500)).toBeNull();
    a.claim("s1", 8, 2000);
    a.update("s1", card({ live: false }));
    expect(a.playsElsewhere("s2", 8, keys(A), 2100)).toBeNull();
  });

  it("claims are per call", () => {
    const a = new PlayArbiter(1000);
    a.update("s1", card({}));
    a.update("s2", card({ order: 1 }));
    a.claim("s1", 7, 0);
    expect(a.playsElsewhere("s2", 9, keys(B), 100)).toBeNull();
  });
});
