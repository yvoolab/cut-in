import { describe, it, expect } from "vitest";
import { packContext, type Turn } from "../thread.js";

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
