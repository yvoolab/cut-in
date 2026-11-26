/** C15: study, then a self-test: question, hint, the answer word for word, and the learner's own rating into FSRS. */
import { describe, it, expect } from "vitest";
import { CoachContentSource, INTERVIEW_ANSWER_PAUSE_MS, SELF_RATE_WAIT_MS, hintWords } from "../content.js";
import { CoachDrillHandler } from "../drill.js";
import { dueSelfSegs, isSelfKey, selfCardId, SELF_LABEL, SELF_RATING, LEARN_AHEAD_MS, type SelfKey } from "../selftest.js";
import { SAMPLE_PACKS, type Pack } from "../packs.js";
import { createSkeleton } from "../../../../skeleton/src/skeleton.js";
import { ReviewStore, Rating } from "../../../../skeleton/src/review-store.js";
import type {
  AppState,
  IAudioContext,
  IAudioNode,
  IVADAudioContext,
  ISpeechRecognition,
  TextChunk,
} from "../../../../skeleton/src/types.js";

const A1 = "I led the migration to the new platform and cut the monthly costs by 30 percent.";
const A2 = "Short answer here.";
const pack: Pack = {
  id: "t", title: "t", mode: "interview",
  segments: [{ text: "Q one?", answer: A1 }, { text: "Q two?", answer: A2 }],
};
const T = INTERVIEW_ANSWER_PAUSE_MS;
const Q1 = { text: "Question 1. Q one?", pauseMs: T };
const HINT1 = { text: "Hint. Your answer starts with: I led the migration to", pauseMs: T };
const ANSWER1 = { text: `Answer. ${A1}`, pauseMs: 600 };
const RATE = { text: "Now rate yourself.", pauseMs: SELF_RATE_WAIT_MS };
const Q2 = { text: "Question 2. Q two?", pauseMs: T };
const HINT2 = { text: "Hint. Your answer starts with: Short answer", pauseMs: T };
const ANSWER2 = { text: `Answer. ${A2}`, pauseMs: 600 };

const downFetch = (async () => new Response("", { status: 503 })) as typeof fetch;

function memStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
    clear: () => { map.clear(); },
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
  };
}

async function drain(src: CoachContentSource): Promise<TextChunk[]> {
  const out: TextChunk[] = [];
  for (let c = await src.next(); c != null; c = await src.next()) out.push(c);
  return out;
}

/** Source in the test phase with question 1 just read. */
async function atQuestion1(due?: () => number[]) {
  const src = new CoachContentSource(pack, undefined, undefined, undefined, due);
  expect(src.skipToTest()).toBe(true);
  expect(await src.next()).toEqual(Q1);
  return src;
}

describe("the four keys → FSRS rating", () => {
  it("All correct = Easy, Almost = Good, With the hint = Hard, Missed = Again", () => {
    expect(SELF_RATING).toEqual({
      correct: Rating.Easy,
      close: Rating.Good,
      hint: Rating.Hard,
      missed: Rating.Again,
    });
    expect(Object.keys(SELF_LABEL)).toEqual(["correct", "close", "hint", "missed"]);
    expect(isSelfKey("hint")).toBe(true);
    expect(isSelfKey("toString")).toBe(false);
    expect(isSelfKey(undefined)).toBe(false);
  });

  it("the rating decides when the card comes back: the worse the sooner, and only All correct leaves the session", () => {
    const storage = memStorage();
    const store = new ReviewStore(storage);
    const keys: SelfKey[] = ["correct", "close", "hint", "missed"];
    keys.forEach((key, i) => {
      const id = selfCardId("t", i);
      store.upsert({ id, question: `Q${i}`, answer: "A" });
      store.rate(id, SELF_RATING[key]);
    });
    const cards = JSON.parse(storage.getItem("skeleton:fsrs:cards")!) as Record<string, { due: string }>;
    const due = keys.map((_, i) => new Date(cards[selfCardId("t", i)]!.due).getTime());
    expect(due[3]!).toBeLessThan(due[2]!); // Missed before With the hint
    expect(due[2]!).toBeLessThan(due[1]!); // With the hint before Almost
    expect(due[1]!).toBeLessThan(due[0]!); // Almost before All correct
    expect(due[0]! - Date.now()).toBeGreaterThan(24 * 60 * 60 * 1000); // All correct: at least a day away
    expect(due[1]! - Date.now()).toBeLessThanOrEqual(LEARN_AHEAD_MS); // the others: within this session
    // Due list for the re-ask round: earliest first, All correct is not in it.
    expect(dueSelfSegs(store, "t")).toEqual([3, 2, 1]);
  });

  it("the due list only holds this pack's self-rated cards", () => {
    const store = new ReviewStore(memStorage());
    store.upsert({ id: "t:q0", question: "old rule-graded card", answer: "" }); // card from before C15, due now
    store.upsert({ id: selfCardId("other", 1), question: "Q", answer: "A" });
    expect(dueSelfSegs(store, "t")).toEqual([]);
    store.upsert({ id: selfCardId("t", 1), question: "Q", answer: "A" });
    expect(dueSelfSegs(store, "t")).toEqual([1]);
  });
});

describe("study → test", () => {
  it("the study phase is unchanged and the test starts only when asked", async () => {
    const src = new CoachContentSource(pack, undefined, undefined, () => 1);
    const d = new CoachDrillHandler(src, downFetch);
    expect((await src.next())!.text).toMatch(/^I have 2 questions\. I will read each question and its answer once/);
    expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: 600 });
    expect(await src.next()).toEqual({ text: `Answer. ${A1}`, pauseMs: 1200 });
    expect(src.phase).toBe("study");
    expect(src.testStep).toBeNull();
    expect(src.awaitingRating).toBe(false);
    expect(await d.handle("test me")).toEqual({ responseText: "Okay, starting the test.", contentChanged: true });
    expect(src.phase).toBe("test");
    expect(await src.next()).toEqual(Q1);
    expect(src.testStep).toBe("ask");
  });

  it("nobody answers: question, hint, the answer word for word, rating cue, for each question", async () => {
    const src = new CoachContentSource(pack);
    src.skipToTest();
    expect(await drain(src)).toEqual([Q1, HINT1, ANSWER1, RATE, Q2, HINT2, ANSWER2, RATE]);
  });

  it("the steps and the rating window", async () => {
    const src = await atQuestion1();
    expect(src.awaitingRating).toBe(false);
    await src.next();
    expect(src.testStep).toBe("hint");
    expect(src.awaitingRating).toBe(false);
    await src.next();
    expect(src.testStep).toBe("answer");
    expect(src.awaitingRating).toBe(true); // the buttons show while the answer is read
    await src.next();
    expect(src.testStep).toBe("rate");
    expect(src.awaitingRating).toBe(true);
    src.markRated();
    expect(src.awaitingRating).toBe(false);
    expect(await src.next()).toEqual(Q2);
    expect(src.testStep).toBe("ask");
  });

  it("rated while the answer is read: no rating cue, straight to the next question", async () => {
    const src = await atQuestion1();
    await src.next(); // hint
    expect(await src.next()).toEqual(ANSWER1);
    src.markRated();
    expect(await src.next()).toEqual(Q2);
    expect(await src.next()).toEqual(HINT2); // the next question gets its hint and cue again
  });

  it("the hint is the first words of the answer, never the whole of a short one", () => {
    expect(hintWords(A1)).toBe("I led the migration to");
    expect(hintWords("One two three four")).toBe("One two");
    expect(hintWords("Yes.")).toBe("Yes.");
  });

  it("the answer read in the test is the pack's answer, word for word (C12)", async () => {
    const real = SAMPLE_PACKS.find((p) => p.id === "ai-engineer")!;
    const src = new CoachContentSource(real);
    src.skipToTest();
    const chunks = await drain(src);
    expect(chunks.filter((c) => c.text.startsWith("Answer. ")).map((c) => c.text.slice("Answer. ".length)))
      .toEqual(real.segments.map((s) => s.answer));
  });

  it("a pack without answers keeps the old test: questions only", async () => {
    const plain: Pack = { ...pack, segments: pack.segments.map(({ text }) => ({ text })) };
    const src = new CoachContentSource(plain);
    expect(src.selfTest).toBe(false);
    await src.next(); // intro
    expect(await src.next()).toEqual(Q1);
    expect(src.testStep).toBeNull();
    expect(await src.next()).toEqual(Q2);
  });
});

describe("what the learner says during the self-test", () => {
  it("an attempt: feedback as a reference, no card, no grade, then the answer without the hint", async () => {
    const src = await atQuestion1();
    const d = new CoachDrillHandler(src, downFetch);
    const r = await d.handle("I worked hard.");
    expect(r).toEqual({ responseText: expect.stringMatching(/say more/), contentChanged: true });
    expect(r.reviewItems).toBeUndefined();
    expect(r.grade).toBeUndefined();
    expect(await src.next()).toEqual(ANSWER1);
  });

  it("stuck ('hint', 'I don't know', 'pass', French too): nothing is said and the hint comes", async () => {
    for (const phrase of ["hint", "A hint please", "I don't know", "I don’t know.", "no idea", "pass", "un indice", "je ne sais pas"]) {
      const src = await atQuestion1();
      const d = new CoachDrillHandler(src, downFetch);
      expect(await d.handle(phrase)).toEqual({ responseText: "", contentChanged: true });
      expect(await src.next()).toEqual(HINT1);
    }
  });

  it("an attempt after the hint goes on to the answer", async () => {
    const src = await atQuestion1();
    const d = new CoachDrillHandler(src, downFetch);
    await src.next(); // hint
    expect((await d.handle("I led the migration and it saved money for the whole company last year")).contentChanged).toBe(true);
    expect(await src.next()).toEqual(ANSWER1);
  });

  it("after the answer: speech is a question about the material, never an attempt; 'next' moves on", async () => {
    const bodies: Array<{ mode: string; context: string }> = [];
    const f = (async (_u: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ text: "Because it shows impact." }), { status: 200 });
    }) as typeof fetch;
    const src = await atQuestion1();
    const d = new CoachDrillHandler(src, f);
    await src.next(); await src.next(); // hint, answer
    expect(await d.handle("why does the number matter")).toEqual({ responseText: "Because it shows impact." });
    expect(bodies[0]!.mode).toBe("question");
    expect(bodies[0]!.context).toContain(A1);
    const off = new CoachDrillHandler(src, downFetch);
    expect((await off.handle("why does the number matter")).responseText).toMatch(/Rate yourself/);
    expect(await off.handle("next")).toEqual({ responseText: "Okay. Carrying on.", contentChanged: true });
  });
});

describe("the due questions come back once after the pass", () => {
  it("asks the due questions again, in the order given, then ends", async () => {
    let due: number[] = [];
    const src = new CoachContentSource(pack, undefined, undefined, undefined, () => due);
    src.skipToTest();
    const pass: TextChunk[] = [];
    for (let i = 0; i < 8; i++) pass.push((await src.next())!);
    expect(pass).toEqual([Q1, HINT1, ANSWER1, RATE, Q2, HINT2, ANSWER2, RATE]);
    due = [1, 0, 0, 7, -1, 1.5]; // read now, when the pass is over; duplicates and bad indexes are dropped
    expect(await drain(src)).toEqual([
      { text: "2 questions to go over again." },
      Q2, HINT2, ANSWER2, RATE,
      Q1, HINT1, ANSWER1, RATE,
    ]);
    expect(await src.next()).toBeNull(); // one round only
  });

  it("one due question: singular lead-in; nothing due: the test just ends", async () => {
    const one = await atQuestion1(() => [0]);
    expect((await drain(one))[7]).toEqual({ text: "One question to go over again." });
    const none = await atQuestion1(() => []);
    expect(await drain(none)).toHaveLength(7);
  });

  it("a new session forgets the round", async () => {
    const src = await atQuestion1(() => [0]);
    await drain(src);
    await src.seek(null);
    src.skipToTest();
    expect(await drain(src)).toHaveLength(8 + 1 + 4);
  });
});

// ---------------------------------------------------------------------------
// Whole session through the skeleton: study → test → ratings → session review.
// No voice here: every wait is skipped with skipChunk(), every rating is the page's button path
// (rateCard + markRated + skipChunk), speech is a stub that records the lines.
// ---------------------------------------------------------------------------

function audioCtx(): IVADAudioContext & IAudioContext {
  const node: IAudioNode = { connect() { /* no-op */ } };
  return {
    state: "running" as AudioContextState,
    destination: node,
    async decodeAudioData(): Promise<AudioBuffer> { return {} as AudioBuffer; },
    createBufferSource() {
      return {
        buffer: null,
        connect() { /* no-op */ },
        start() { /* no-op */ },
        stop() { /* no-op */ },
        addEventListener() { /* no-op */ },
        removeEventListener() { /* no-op */ },
      };
    },
    createAnalyser() {
      return {
        fftSize: 2048,
        frequencyBinCount: 1024,
        getByteTimeDomainData(a: Uint8Array) { a.fill(128); },
        connect() { /* no-op */ },
      };
    },
    createMediaStreamSource() { return node; },
    async resume() { /* no-op */ },
    async close() { /* no-op */ },
  };
}

function fakeRec(): ISpeechRecognition {
  const rec = new EventTarget() as EventTarget & ISpeechRecognition;
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.start = () => undefined;
  rec.stop = () => undefined;
  rec.abort = () => {
    const err = new Event("error") as Event & { error: string };
    err.error = "aborted";
    rec.dispatchEvent(err);
    rec.dispatchEvent(new Event("end"));
  };
  return rec;
}

function flush(n = 20): Promise<void> {
  return new Promise<void>((resolve) => {
    let c = 0;
    const tick = (): void => { if (++c >= n) resolve(); else setTimeout(tick, 0); };
    setTimeout(tick, 0);
  });
}

describe("whole session through the skeleton", () => {
  it("study, test, four-key ratings into FSRS, the missed question comes back, the review counts the ratings", async () => {
    const storage = memStorage();
    // A card graded by the rules before C15, due now: the skeleton must not ask it during a self-test pack.
    new ReviewStore(storage).upsert({ id: "t:q0", question: "OLD RULE-GRADED CARD", answer: "" });

    const spoken: string[] = [];
    const states: AppState[] = [];
    const content = new CoachContentSource(
      pack, undefined, undefined, () => 1,
      () => dueSelfSegs(new ReviewStore(storage), pack.id),
    );
    const drill = new CoachDrillHandler(content, downFetch);
    const ctx = audioCtx();
    const c = createSkeleton({
      adapter: { content, drill },
      audioContext: ctx,
      audioDestination: ctx.destination,
      vadAudioContext: ctx,
      getUserMedia: async () => ({ getTracks: () => [] }),
      speechRecognitionFactory: () => fakeRec(),
      speak: async (t) => { spoken.push(t); },
      cancelSpeech: () => undefined,
      sessionStorage: storage,
      reviewStorage: storage,
      sessionReview: true,
      reviewPrompts: () => !content.selfTest,
      onStateChange: (s) => { states.push(s); },
    });
    const last = () => spoken[spoken.length - 1];
    /** The wait after the current chunk is over. */
    const wait = async () => { c.skipChunk(); await flush(); };
    /** What the page does when a rating button is tapped (main.ts). */
    const tap = async (key: SelfKey) => {
      expect(content.awaitingRating).toBe(true);
      const seg = content.currentSegment()!;
      c.rateCard({ id: selfCardId(pack.id, content.currentIndex()), question: seg.text, answer: seg.answer ?? "" }, SELF_RATING[key]);
      content.markRated();
      c.skipChunk();
      await flush();
    };

    await c.start();
    await flush();
    // Study (one reading): intro, then each question with its answer. Short pauses pass by skipping.
    // The intro has no wait after it, so question 1 follows at once.
    expect(spoken[0]).toMatch(/^I have 2 questions/);
    expect(spoken[1]).toBe("Question 1. Q one?");
    for (const line of [`Answer. ${A1}`, "Question 2. Q two?", `Answer. ${A2}`]) {
      await wait();
      expect(last()).toBe(line);
    }
    await wait();
    expect(last()).toMatch(/^That was all 2 questions/);
    expect(content.phase).toBe("ready");

    // The page's "Start test" button.
    expect(content.skipToTest()).toBe(true);
    await wait();
    expect(last()).toBe(Q1.text);
    await wait(); // 20 s without an answer
    expect(last()).toBe(HINT1.text);
    await wait(); // still nothing
    expect(last()).toBe(ANSWER1.text);
    await wait();
    expect(last()).toBe(RATE.text);
    await tap("missed");

    expect(last()).toBe(Q2.text);
    await wait();
    await wait();
    expect(last()).toBe(ANSWER2.text);
    await tap("correct"); // rated while the answer is read: no cue

    // Pass over: question 1 was missed, so it is due and comes back; question 2 does not.
    // (The lead-in has no wait after it, so the question follows at once.)
    expect(spoken.slice(-2)).toEqual(["One question to go over again.", Q1.text]);
    await wait();
    await wait();
    expect(last()).toBe(ANSWER1.text);
    await tap("close");

    // Content over: session review. Three ratings, two of them right (Easy, Good); the miss was made good.
    expect(last()).toBe("You answered 3 questions, 2 right. Nothing missed. Keep going, or start a new session?");
    expect(spoken).not.toContain("OLD RULE-GRADED CARD");
    expect(states).not.toContain("LISTEN");

    const cards = JSON.parse(storage.getItem("skeleton:fsrs:cards")!) as Record<string, { reps: number; question: string; answer: string }>;
    expect(cards["t:self:q0"]).toMatchObject({ reps: 2, question: "Q one?", answer: A1 });
    expect(cards["t:self:q1"]).toMatchObject({ reps: 1, question: "Q two?", answer: A2 });
    expect(cards["t:q0"]!.reps).toBe(0); // the old card was neither asked nor rated
    c.dispose();
  });
});
