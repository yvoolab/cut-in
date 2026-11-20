/** C8: interview questions leave time to answer (Radio off only). */
import { describe, it, expect } from "vitest";
import { CoachContentSource, INTERVIEW_ANSWER_PAUSE_MS } from "../content.js";
import { SAMPLE_PACKS } from "../packs.js";

const interview = SAMPLE_PACKS.find((p) => p.mode === "interview")!;
const revise = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
const RECAP = "Last time you practised one question.";

describe("interview answer pause (C8)", () => {
  it("is 20 seconds", () => {
    expect(INTERVIEW_ANSWER_PAUSE_MS).toBe(20000);
  });

  it("interview questions carry the pause when Radio is off or the getter is missing", async () => {
    for (const src of [
      new CoachContentSource(interview),
      new CoachContentSource(interview, undefined, () => false),
    ]) {
      expect(await src.next()).toEqual({ text: interview.segments[0]!.text, pauseMs: 20000 });
      expect(await src.next()).toEqual({ text: interview.segments[1]!.text, pauseMs: 20000 });
    }
  });

  it("no pause when Radio is on, read live", async () => {
    let radio = true;
    const src = new CoachContentSource(interview, undefined, () => radio);
    expect(await src.next()).toEqual({ text: interview.segments[0]!.text });
    radio = false;
    expect(await src.next()).toEqual({ text: interview.segments[1]!.text, pauseMs: 20000 });
  });

  it("revise segments never pause", async () => {
    const src = new CoachContentSource(revise, undefined, () => false);
    expect(await src.next()).toEqual({ text: revise.segments[0]!.text });
  });

  it("the recap has no pause, the first question after it does", async () => {
    const src = new CoachContentSource(interview, () => RECAP, () => false);
    expect(await src.next()).toEqual({ text: RECAP });
    expect(await src.next()).toEqual({ text: interview.segments[0]!.text, pauseMs: 20000 });
  });
});
