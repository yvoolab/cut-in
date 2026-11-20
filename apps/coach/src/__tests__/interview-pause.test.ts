/** C8: interview questions leave time to answer (Radio off only). */
import { describe, it, expect } from "vitest";
import { CoachContentSource, INTERVIEW_ANSWER_PAUSE_MS } from "../content.js";
import { SAMPLE_PACKS } from "../packs.js";

const sample = SAMPLE_PACKS.find((p) => p.mode === "interview")!;
// C12: the built-in pack has answers (study first); C8 is checked on the same questions without answers.
const interview = { ...sample, segments: sample.segments.map(({ text }) => ({ text })) };
const revise = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
const RECAP = "Last time you practised one question.";
const q = (i: number) => `Question ${i + 1}. ${interview.segments[i]!.text}`;

describe("interview answer pause (C8)", () => {
  it("is 20 seconds", () => {
    expect(INTERVIEW_ANSWER_PAUSE_MS).toBe(20000);
  });

  it("interview questions carry the pause when Radio is off or the getter is missing", async () => {
    for (const src of [
      new CoachContentSource(interview),
      new CoachContentSource(interview, undefined, () => false),
    ]) {
      await src.next(); // intro
      expect(await src.next()).toEqual({ text: q(0), pauseMs: 20000 });
      expect(await src.next()).toEqual({ text: q(1), pauseMs: 20000 });
    }
  });

  it("no pause when Radio is on, read live", async () => {
    let radio = true;
    const src = new CoachContentSource(interview, undefined, () => radio);
    expect(await src.next()).toEqual({ text: q(0) });
    radio = false;
    expect(await src.next()).toEqual({ text: q(1), pauseMs: 20000 });
  });

  it("revise segments never pause", async () => {
    const src = new CoachContentSource(revise, undefined, () => false);
    expect(await src.next()).toEqual({ text: revise.segments[0]!.text });
  });

  it("the recap has no pause, the first question after it does", async () => {
    const src = new CoachContentSource(interview, () => RECAP, () => false);
    expect(await src.next()).toEqual({ text: RECAP });
    await src.next(); // intro
    expect(await src.next()).toEqual({ text: q(0), pauseMs: 20000 });
  });
});
