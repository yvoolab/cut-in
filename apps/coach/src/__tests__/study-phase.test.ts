/** C12: study first, then test (interview packs). C13: three readings of each question in the study phase. C14: the number of readings is a setting. */
import { describe, it, expect } from "vitest";
import { CoachContentSource, INTERVIEW_ANSWER_PAUSE_MS, READY_WAIT_MS, SELF_RATE_WAIT_MS, STUDY_REPEATS } from "../content.js";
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

/** The study loop never ends by itself, so take a fixed number of chunks. */
async function take(src: CoachContentSource, count: number): Promise<TextChunk[]> {
  const out: TextChunk[] = [];
  for (let i = 0; i < count; i++) {
    const c = await src.next();
    if (c == null) break;
    out.push(c);
  }
  return out;
}

const introFor = (times: string) => `I have 2 questions. I will read each question and its answer ${times}, then move on to the next one. Say "test me" or tap "Skip to test" when you want to start the test.`;
const INTRO = introFor("3 times");
const READY = 'That was all 2 questions. Say "ready" or tap "Start test" when you want to be tested. Otherwise I will read them again.';
const T = INTERVIEW_ANSWER_PAUSE_MS;
/** One reading of a question and its answer. */
const pair = (n: number, q: string, a: string) => [
  { text: `Question ${n}. ${q}`, pauseMs: 600 },
  { text: `Answer. ${a}`, pauseMs: 1200 },
];
/** C13: a question and its answer three times in a row (6 chunks). */
const QA1 = [...pair(1, "Q one?", "A one."), ...pair(1, "Q one?", "A one."), ...pair(1, "Q one?", "A one.")];
const QA2 = [...pair(2, "Q two?", "A two."), ...pair(2, "Q two?", "A two."), ...pair(2, "Q two?", "A two.")];
/** The whole reading: 12 chunks. */
const READING = [...QA1, ...QA2];
const READY_CHUNK = { text: READY, pauseMs: 20000 };
/** C15: one self-test question: question, hint, the answer word for word, rating cue. */
const selfTest = (n: number, q: string, a: string, hint: string) => [
  { text: `Question ${n}. ${q}`, pauseMs: T },
  { text: `Hint. Your answer starts with: ${hint}`, pauseMs: T },
  { text: `Answer. ${a}`, pauseMs: 600 },
  { text: "Now rate yourself.", pauseMs: SELF_RATE_WAIT_MS },
];
const TEST1 = selfTest(1, "Q one?", "A one.", "A");
const TEST2 = selfTest(2, "Q two?", "A two.", "A");

describe("built-in pack", () => {
  it("has an answer for each of the 14 questions", () => {
    const p = SAMPLE_PACKS.find((x) => x.id === "ai-engineer")!;
    expect(p.segments).toHaveLength(14);
    expect(p.segments.every((s) => (s.answer ?? "").length > 0)).toBe(true);
  });
});

describe("chunk order", () => {
  it("with answers, Radio off: intro, study, ready prompt, then study again without intro, never the test", async () => {
    expect(READY_WAIT_MS).toBe(20000);
    expect(await take(new CoachContentSource(pack), 40)).toEqual([
      { text: INTRO },
      ...READING, READY_CHUNK,
      ...READING, READY_CHUNK,
      ...READING, READY_CHUNK,
    ]);
  });

  it("C13: each question and its answer is read three times before the next question", async () => {
    expect(STUDY_REPEATS).toBe(3);
    const chunks = await take(new CoachContentSource(pack), 14);
    expect(chunks.map((c) => c.text)).toEqual([
      INTRO,
      "Question 1. Q one?", "Answer. A one.",
      "Question 1. Q one?", "Answer. A one.",
      "Question 1. Q one?", "Answer. A one.",
      "Question 2. Q two?", "Answer. A two.",
      "Question 2. Q two?", "Answer. A two.",
      "Question 2. Q two?", "Answer. A two.",
      READY,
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

describe("C14: readings per question", () => {
  it("getter 1: intro says once, each pair is read once", async () => {
    const src = new CoachContentSource(pack, undefined, undefined, () => 1);
    expect(await take(src, 6)).toEqual([
      { text: introFor("once") },
      ...pair(1, "Q one?", "A one."),
      ...pair(2, "Q two?", "A two."),
      { text: READY, pauseMs: 20000 },
    ]);
  });

  it("getter 5: five readings of question 1 before question 2", async () => {
    const src = new CoachContentSource(pack, undefined, undefined, () => 5);
    const chunks = await take(src, 12);
    expect(chunks[0]).toEqual({ text: introFor("5 times") });
    const q1 = pair(1, "Q one?", "A one.");
    expect(chunks.slice(1, 11)).toEqual([...q1, ...q1, ...q1, ...q1, ...q1]);
    expect(chunks[11]).toEqual({ text: "Question 2. Q two?", pauseMs: 600 });
  });

  it("bad values: 0 becomes 1, NaN becomes 3, 99 becomes 10", async () => {
    const intro = async (v: number) => (await new CoachContentSource(pack, undefined, undefined, () => v).next())!.text;
    expect(await intro(0)).toBe(introFor("once"));
    expect(await intro(NaN)).toBe(introFor("3 times"));
    expect(await intro(99)).toBe(introFor("10 times"));
    const src = new CoachContentSource(pack, undefined, undefined, () => 99);
    const chunks = await take(src, 22);
    expect(chunks[21]).toEqual({ text: "Question 2. Q two?", pauseMs: 600 });
  });

  it("changing 3 to 1 after the answer of the second reading of question 1 re-reads question 1 once, then question 2", async () => {
    let r = 3;
    const src = new CoachContentSource(pack, undefined, undefined, () => r);
    await take(src, 5); // intro, Q1 A1, Q1 A1
    r = 1;
    expect(await take(src, 3)).toEqual([
      ...pair(1, "Q one?", "A one."),
      { text: "Question 2. Q two?", pauseMs: 600 },
    ]);
    expect(src.currentSegment()).toBe(pack.segments[1]);
  });

  it("changing the count in the ready phase keeps the ready prompt and the test", async () => {
    let r = 3;
    const src = new CoachContentSource(pack, undefined, undefined, () => r);
    await take(src, 14); // intro, reading, ready prompt
    expect(src.phase).toBe("ready");
    r = 1;
    expect(src.skipToTest()).toBe(true);
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: T });
  });

  it("changing the count in the test phase does not move the test position", async () => {
    let r = 3;
    const src = new CoachContentSource(pack, undefined, undefined, () => r);
    src.skipToTest();
    expect(await take(src, 2)).toEqual(TEST1.slice(0, 2));
    r = 5;
    expect(await take(src, 3)).toEqual([...TEST1.slice(2), TEST2[0]]);
    r = 1;
    expect(await take(src, 3)).toEqual(TEST2.slice(1));
    expect(await src.next()).toBeNull();
  });

  it("changing the count after an unanswered ready prompt still restarts the reading", async () => {
    let r = 3;
    const src = new CoachContentSource(pack, undefined, undefined, () => r);
    await take(src, 14);
    r = 2;
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: 600 });
    expect(src.phase).toBe("study");
  });
});

describe("phase and currentSegment", () => {
  it("study, ready, study again, test only after skipToTest", async () => {
    const src = new CoachContentSource(pack);
    expect(src.phase).toBe("study");
    await src.next(); // intro
    expect(src.phase).toBe("study");
    expect(src.currentSegment()).toBeNull();
    await src.next(); // Question 1
    expect(src.currentSegment()).toBe(pack.segments[0]);
    await src.next(); // Answer 1
    expect(src.currentSegment()).toBe(pack.segments[0]);
    await take(src, 10); // rest of the reading: 2 more readings of Q1, 3 readings of Q2
    expect(src.currentSegment()).toBe(pack.segments[1]);
    await src.next(); // ready prompt
    expect(src.phase).toBe("ready");
    expect(src.currentSegment()).toBeNull();
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: 600 }); // reading restarts
    expect(src.phase).toBe("study");
    expect(src.currentSegment()).toBe(pack.segments[0]);
    await take(src, 11); // rest of the second reading
    expect(await src.next()).toEqual(READY_CHUNK);
    expect(src.phase).toBe("ready");
    expect(src.skipToTest()).toBe(true);
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: T });
    expect(src.phase).toBe("test");
    expect(src.currentSegment()).toBe(pack.segments[0]);
    await take(src, 3); // hint, answer, rating cue of question 1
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
    for (let i = 0; i < 14; i++) await src.next(); // intro, reading, ready prompt
    expect(src.phase).toBe("ready");
    expect(src.skipToTest()).toBe(true);
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: T });
  });

  it("from the second reading", async () => {
    const src = new CoachContentSource(pack);
    await take(src, 16); // intro, reading, ready, Q1, A1
    expect(src.phase).toBe("study");
    expect(src.skipToTest()).toBe(true);
    expect(await drain(src)).toEqual([...TEST1, ...TEST2]);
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
  it("round trip in the study phase: recap first (D29), no intro, then replays the question", async () => {
    const a = new CoachContentSource(pack);
    await take(a, 8); // intro, three readings of Q1, first Q2
    const snap = a.snapshot();
    expect(snap).toEqual({ segmentIndex: 2, phase: "study" });
    const b = new CoachContentSource(pack, () => "Recap.");
    await b.seek(snap);
    expect(b.phase).toBe("study");
    expect(await b.next()).toEqual({ text: "Recap." });
    expect(await b.next()).toEqual({ text: "Question 2. Q two?", pauseMs: 600 });
  });

  it("C13: a snapshot taken during the second reading of question 2 resumes at its first reading", async () => {
    const a = new CoachContentSource(pack);
    await take(a, 10); // intro, QA1 x3, Q2, A2, Q2 (second reading)
    const snap = a.snapshot();
    expect(snap).toEqual({ segmentIndex: 2, phase: "study" });
    const b = new CoachContentSource(pack);
    await b.seek(snap);
    expect(await take(b, 6)).toEqual(QA2); // all three readings again, from the first
    expect(await b.next()).toEqual(READY_CHUNK);
  });

  it("round trip in the ready phase, and the loop continues after it", async () => {
    const a = new CoachContentSource(pack);
    for (let i = 0; i < 14; i++) await a.next();
    const snap = a.snapshot();
    expect(snap.phase).toBe("ready");
    const b = new CoachContentSource(pack);
    await b.seek(snap);
    expect(b.phase).toBe("ready");
    expect(await b.next()).toEqual(READY_CHUNK);
    expect(await b.next()).toEqual({ text: "Question 1. Q one?", pauseMs: 600 });
    expect(b.phase).toBe("study");
  });

  it("round trip in the second reading", async () => {
    const a = new CoachContentSource(pack);
    await take(a, 21); // intro, reading, ready, QA1 x3, Q2
    const snap = a.snapshot();
    expect(snap).toEqual({ segmentIndex: 2, phase: "study" });
    const b = new CoachContentSource(pack);
    await b.seek(snap);
    expect(await take(b, 6)).toEqual(QA2);
    expect(await b.next()).toEqual(READY_CHUNK);
  });

  it("round trip in the test phase", async () => {
    const a = new CoachContentSource(pack);
    a.skipToTest();
    await take(a, 6); // test Q1 (4 chunks), Q2, its hint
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
