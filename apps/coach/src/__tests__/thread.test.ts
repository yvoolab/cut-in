import { describe, it, expect } from "vitest";
import { packContext, packContextInfo, type Turn } from "../thread.js";

describe("packContext (DD-T5)", () => {
  it("returns the segment text unchanged for an empty thread", () => {
    expect(packContext("Segment text.", [])).toBe("Segment text.");
  });

  it("lists turns oldest first after the segment", () => {
    const turns: Turn[] = [
      { learner: "q1", coach: "a1" },
      { learner: "q2", coach: "a2" },
    ];
    const out = packContext("Seg.", turns);
    expect(out.startsWith("Seg.")).toBe(true);
    expect(out).toContain("Learner: q1\nCoach: a1");
    expect(out.indexOf("q1")).toBeLessThan(out.indexOf("q2"));
  });

  it("drops the oldest turns first", () => {
    const turns: Turn[] = [
      { learner: "OLDEST", coach: "x".repeat(60) },
      { learner: "MIDDLE", coach: "y".repeat(60) },
      { learner: "NEWEST", coach: "z".repeat(60) },
    ];
    const out = packContext("Seg.", turns, 110);
    expect(out.length).toBeLessThanOrEqual(110);
    expect(out).not.toContain("OLDEST");
    expect(out).toContain("NEWEST");
  });

  it("never exceeds max for many long turns", () => {
    const turns: Turn[] = Array.from({ length: 40 }, (_, i) => ({ learner: `q${i} ${"a".repeat(200)}`, coach: "b".repeat(300) }));
    expect(packContext("Seg.", turns).length).toBeLessThanOrEqual(2000);
  });

  it("slices an oversized segment when no turns remain", () => {
    const out = packContext("s".repeat(5000), []);
    expect(out.length).toBe(2000);
    expect(packContext("s".repeat(5000), [{ learner: "q", coach: "a" }]).length).toBeLessThanOrEqual(2000);
  });
});

describe("pinned block and dropped count (DD-T33)", () => {
  const pinned = 'Earlier: you asked "what is an API?".';
  const longTurns = (n: number): Turn[] =>
    Array.from({ length: n }, (_, i) => ({ learner: `q${i} ${"a".repeat(200)}`, coach: "b".repeat(300) }));

  it("puts the pinned text right after the segment text and before the turns", () => {
    const out = packContext("Seg.", [{ learner: "q1", coach: "a1" }], 2000, pinned);
    expect(out.startsWith(`Seg.\n\n${pinned}\n\nLearner: q1`)).toBe(true);
  });

  it("with no pinned argument the output equals the unpinned layout", () => {
    const turns: Turn[] = [{ learner: "q1", coach: "a1" }];
    expect(packContext("Seg.", turns, 2000, "")).toBe(packContext("Seg.", turns));
    expect(packContext("Seg.", turns)).toBe("Seg.\n\nLearner: q1\nCoach: a1");
  });

  it("keeps the pinned block when many long turns force drops", () => {
    const out = packContext("Seg.", longTurns(40), 2000, pinned);
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out).toContain(pinned);
    expect(out.indexOf(pinned)).toBeLessThan(out.indexOf("Learner:"));
  });

  it("dropped counts removed turns and is 0 when all fit", () => {
    const fits = packContextInfo("Seg.", [{ learner: "q", coach: "a" }], 2000, pinned);
    expect(fits.dropped).toBe(0);
    const turns = longTurns(40);
    const info = packContextInfo("Seg.", turns, 2000, pinned);
    expect(info.dropped).toBeGreaterThan(0);
    // The kept turns are the newest ones.
    const kept = (info.text.match(/Learner:/g) ?? []).length;
    expect(kept + info.dropped).toBe(40);
    expect(info.text).toContain("q39");
    expect(info.text).not.toContain("q0 ");
  });

  it("stays ≤ 2000 with an oversized segment and a 400-char pinned block, pinned intact", () => {
    const big = "p".repeat(400);
    const out = packContext("s".repeat(5000), [{ learner: "q", coach: "a" }], 2000, big);
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out.endsWith(big)).toBe(true);
    const info = packContextInfo("s".repeat(5000), [{ learner: "q", coach: "a" }], 2000, big);
    expect(info.dropped).toBe(1);
  });
});
