/** C12: study first, then test (interview packs). */
import { describe, it, expect } from "vitest";
import { CoachContentSource, INTERVIEW_ANSWER_PAUSE_MS } from "../content.js";
import { SAMPLE_PACKS, type Pack } from "../packs.js";
import type { TextChunk } from "../../../../skeleton/src/index.js";

const pack: Pack = {
  id: "t", title: "t", mode: "interview",
  segments: [{ text: "Q one?", answer: "A one." }, { text: "Q two?", answer: "A two." }],
};
const noAnswers: Pack = { ...pack, segments: pack.segments.map(({ text }) => ({ text })) };

async function drain(src: CoachContentSource): Promise<TextChunk[]> {
  const out: TextChunk[] = [];
  for (let c = await src.next(); c != null; c = await src.next()) out.push(c);
  return out;
}

const INTRO = 'I have 2 questions. First I will read each question and its answer. Say "test me" or tap "Skip to test" when you want to start the test.';
const READY = 'That was all 2 questions. Say "ready" or tap "Start test" when you want to begin.';
const T = INTERVIEW_ANSWER_PAUSE_MS;

describe("built-in pack", () => {
  it("has an answer for each of the 14 questions", () => {
    const p = SAMPLE_PACKS.find((x) => x.id === "ai-engineer")!;
    expect(p.segments).toHaveLength(14);
    expect(p.segments.every((s) => (s.answer ?? "").length > 0)).toBe(true);
  });
});

describe("chunk order", () => {
  it("with answers, Radio off: intro, study, ready prompt, test", async () => {
    expect(await drain(new CoachContentSource(pack))).toEqual([
      { text: INTRO },
      { text: "Question 1. Q one?", pauseMs: 600 },
      { text: "Answer. A one.", pauseMs: 1200 },
      { text: "Question 2. Q two?", pauseMs: 600 },
      { text: "Answer. A two.", pauseMs: 1200 },
      { text: READY, pauseMs: 60000 },
      { text: "Question 1. Q one?", pauseMs: T },
      { text: "Question 2. Q two?", pauseMs: T },
    ]);
  });

  it("the recap comes first", async () => {
    const src = new CoachContentSource(pack, () => "Recap.");
    expect(await src.next()).toEqual({ text: "Recap." });
    expect(await src.next()).toEqual({ text: INTRO });
  });

  it("without answers: short intro, then the test", async () => {
    expect(await drain(new CoachContentSource(noAnswers))).toEqual([
      { text: "I have 2 questions. Answer each one out loud after I read it." },
      { text: "Question 1. Q one?", pauseMs: T },
      { text: "Question 2. Q two?", pauseMs: T },
    ]);
  });

  it("Radio on: questions and answers, no intro, no waits, and the loop works", async () => {
    const src = new CoachContentSource(pack, () => "Recap.", () => true);
    await src.seek(null);
    const expected = [
      { text: "Question 1. Q one?" }, { text: "Answer. A one." },
      { text: "Question 2. Q two?" }, { text: "Answer. A two." },
    ];
    expect(await drain(src)).toEqual(expected);
    await src.seek(null);
    expect(await drain(src)).toEqual(expected);
  });

  it("Radio on, pack without answers: questions only", async () => {
    expect(await drain(new CoachContentSource(noAnswers, undefined, () => true))).toEqual([
      { text: "Question 1. Q one?" }, { text: "Question 2. Q two?" },
    ]);
  });
});

describe("phase and currentSegment", () => {
  it("study, ready, test", async () => {
    const src = new CoachContentSource(pack);
    expect(src.phase).toBe("study");
    await src.next(); // intro
    expect(src.phase).toBe("study");
    expect(src.currentSegment()).toBeNull();
    await src.next(); // Question 1
    expect(src.currentSegment()).toBe(pack.segments[0]);
    await src.next(); // Answer 1
    expect(src.currentSegment()).toBe(pack.segments[0]);
    await src.next(); await src.next();
    expect(src.currentSegment()).toBe(pack.segments[1]);
    await src.next(); // ready prompt
    expect(src.phase).toBe("ready");
    expect(src.currentSegment()).toBeNull();
    await src.next(); // test question 1
    expect(src.phase).toBe("test");
    expect(src.currentSegment()).toBe(pack.segments[0]);
    await src.next();
    expect(src.currentSegment()).toBe(pack.segments[1]);
  });

  it("pack without answers is in the test phase; revise is always test", async () => {
    expect(new CoachContentSource(noAnswers).phase).toBe("test");
    expect(new CoachContentSource(SAMPLE_PACKS.find((p) => p.mode === "revise")!).phase).toBe("test");
  });
});

describe("skipToTest", () => {
  it("from study: next chunk is test question 1", async () => {
    const src = new CoachContentSource(pack);
    await src.next(); await src.next(); await src.next();
    expect(src.skipToTest()).toBe(true);
    expect(src.phase).toBe("test");
    expect(src.currentSegment()).toBeNull();
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: T });
    expect(src.currentSegment()).toBe(pack.segments[0]);
  });

  it("from ready", async () => {
    const src = new CoachContentSource(pack);
    for (let i = 0; i < 6; i++) await src.next();
    expect(src.phase).toBe("ready");
    expect(src.skipToTest()).toBe(true);
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: T });
  });

  it("returns false in the test phase, in Radio and without answers", async () => {
    const src = new CoachContentSource(pack);
    expect(src.skipToTest()).toBe(true);
    await src.next();
    expect(src.skipToTest()).toBe(false);
    expect(new CoachContentSource(noAnswers).skipToTest()).toBe(false);
    expect(new CoachContentSource(pack, undefined, () => true).skipToTest()).toBe(false);
  });
});

describe("snapshot and seek", () => {
  it("round trip in the study phase: no intro, replays the question", async () => {
    const a = new CoachContentSource(pack);
    for (let i = 0; i < 4; i++) await a.next(); // intro, Q1, A1, Q2
    const snap = a.snapshot();
    expect(snap).toEqual({ segmentIndex: 2, phase: "study" });
    const b = new CoachContentSource(pack, () => "Recap.");
    await b.seek(snap);
    expect(b.phase).toBe("study");
    expect(await b.next()).toEqual({ text: "Question 2. Q two?", pauseMs: 600 });
  });

  it("round trip in the ready phase", async () => {
    const a = new CoachContentSource(pack);
    for (let i = 0; i < 6; i++) await a.next();
    const snap = a.snapshot();
    expect(snap.phase).toBe("ready");
    const b = new CoachContentSource(pack);
    await b.seek(snap);
    expect(b.phase).toBe("ready");
    expect(await b.next()).toEqual({ text: READY, pauseMs: 60000 });
  });

  it("round trip in the test phase", async () => {
    const a = new CoachContentSource(pack);
    a.skipToTest();
    await a.next(); await a.next(); // test Q1, Q2
    const snap = a.snapshot();
    expect(snap).toEqual({ segmentIndex: 2, phase: "test" });
    const b = new CoachContentSource(pack);
    await b.seek(snap);
    expect(b.phase).toBe("test");
    expect(await b.next()).toEqual({ text: "Question 2. Q two?", pauseMs: T });
  });

  it("a snapshot saved right after skipToTest resumes at test question 1", async () => {
    const a = new CoachContentSource(pack);
    a.skipToTest();
    const b = new CoachContentSource(pack);
    await b.seek(a.snapshot());
    expect(await b.next()).toEqual({ text: "Question 1. Q one?", pauseMs: T });
  });

  it("legacy snapshot without phase resumes in study when the pack has answers", async () => {
    const b = new CoachContentSource(pack);
    await b.seek({ segmentIndex: 2 });
    expect(b.phase).toBe("study");
    expect(await b.next()).toEqual({ text: "Question 2. Q two?", pauseMs: 600 });
  });

  it("legacy snapshot resumes in test when the pack has no answers", async () => {
    const b = new CoachContentSource(noAnswers);
    await b.seek({ segmentIndex: 2 });
    expect(b.phase).toBe("test");
    expect(await b.next()).toEqual({ text: "Question 2. Q two?", pauseMs: T });
  });

  it("revise snapshots stay { segmentIndex } only", async () => {
    const revise = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
    const a = new CoachContentSource(revise);
    await a.next(); await a.next();
    expect(a.snapshot()).toEqual({ segmentIndex: 2 });
  });
});
