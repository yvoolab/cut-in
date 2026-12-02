/**
 * session-review.test.ts — DD-T15, DD-T16, DD-T17, DD-T18 (Req D8, D9), D25/D26
 *
 * buildSessionReview text, the spoken "end session" trigger, the
 * pack-end trigger (content-ended), keep going / new session / silence,
 * and the end-of-pack line.
 */

import { describe, it, expect } from "vitest";
import { createSkeleton } from "../skeleton.js";
import { buildSessionReview } from "../session-review.js";
import { ReviewStore } from "../review-store.js";
import type {
  AppAdapter,
  AppState,
  AudioChunk,
  DrillContext,
  DrillHandler,
  DrillResult,
  IAudioContext,
  IAudioNode,
  IAudioBufferSourceNode,
  IVADAudioContext,
  IAnalyserNode,
  GetUserMediaFn,
  ReviewItem,
  SpeakFn,
  SpeechRecognitionFactory,
  ISpeechRecognition,
} from "../types.js";

// ---------------------------------------------------------------------------
// Pure text
// ---------------------------------------------------------------------------

function item(name: string): ReviewItem {
  return { id: name, question: name, answer: "x" };
}

describe("buildSessionReview", () => {
  it("5 asked, 3 right, 2 missed — counts and both names", () => {
    const text = buildSessionReview({ asked: 5, right: 3, missed: [item("Alpha one"), item("Beta two")] });
    expect(text).toBe("You answered 5 questions, 3 right. Missed: Alpha one, Beta two.");
  });

  it("5 missed — 3 names and 'and 2 more'", () => {
    const missed = ["A", "B", "C", "D", "E"].map(item);
    const text = buildSessionReview({ asked: 5, right: 0, missed });
    expect(text).toBe("You answered 5 questions, 0 right. Missed: A, B, C, and 2 more.");
  });

  it("nothing missed", () => {
    expect(buildSessionReview({ asked: 4, right: 4, missed: [] })).toBe(
      "You answered 4 questions, 4 right. Nothing missed.",
    );
  });

  it("singular question", () => {
    expect(buildSessionReview({ asked: 1, right: 1, missed: [] })).toBe(
      "You answered 1 question, 1 right. Nothing missed.",
    );
  });

  it("zero asked", () => {
    expect(buildSessionReview({ asked: 0, right: 0, missed: [] })).toBe(
      "You haven't answered any questions yet.",
    );
  });

  it("truncates a long question to 8 words", () => {
    const q = "one two three four five six seven eight nine ten";
    const text = buildSessionReview({ asked: 1, right: 0, missed: [item(q)] });
    expect(text).toBe("You answered 1 question, 0 right. Missed: one two three four five six seven eight.");
  });

  it("accepts a Map's values()", () => {
    const m = new Map([["A", item("A")]]);
    expect(buildSessionReview({ asked: 1, right: 0, missed: m.values() })).toContain("Missed: A.");
  });

  it("D25: a missed question ending in ? loses the ? (no '?.')", () => {
    const text = buildSessionReview({ asked: 1, right: 0, missed: [item("What does status 403 mean?")] });
    expect(text).toBe("You answered 1 question, 0 right. Missed: What does status 403 mean.");
  });

  it("D25: trailing ? ! . : and spaces are all stripped from each name", () => {
    const missed = [item("One?"), item("Two!"), item("Three ."), item("Four:? ")];
    const text = buildSessionReview({ asked: 4, right: 0, missed });
    expect(text).toBe("You answered 4 questions, 0 right. Missed: One, Two, Three, and 1 more.");
  });
});

// ---------------------------------------------------------------------------
// Stubs (same style as drill-down.test.ts)
// ---------------------------------------------------------------------------

function makeMemoryStorage(): Storage {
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

const stubGetUserMedia: GetUserMediaFn = async () => ({
  getTracks: () => [{ stop() { /* no-op */ } }],
});

function makeAudioCtx(): IVADAudioContext & IAudioContext {
  const dest: IAudioNode = { connect(_: IAudioNode) { /* no-op */ } };
  const analyser: IAnalyserNode = {
    fftSize: 2048,
    frequencyBinCount: 1024,
    getByteTimeDomainData(arr: Uint8Array) { arr.fill(128); },
    connect(_: IAudioNode) { /* no-op */ },
  };
  return {
    state: "running" as AudioContextState,
    destination: dest,
    async decodeAudioData(): Promise<AudioBuffer> { return {} as AudioBuffer; },
    createBufferSource(): IAudioBufferSourceNode {
      return {
        buffer: null,
        connect(_: IAudioNode) { /* no-op */ },
        start() { /* no-op */ },
        stop() { /* no-op */ },
        addEventListener(_: "ended", _cb: () => void) { /* no-op */ },
        removeEventListener(_: "ended", _cb: () => void) { /* no-op */ },
      };
    },
    createAnalyser() { return analyser; },
    createMediaStreamSource() { return { connect(_: IAudioNode) { /* no-op */ } }; },
    async resume() { /* no-op */ },
    async close() { /* no-op */ },
  };
}

function makeListSource(chunks: AudioChunk[], seeks: unknown[]) {
  let pos = 0;
  return {
    async next(): Promise<AudioChunk | null> { return pos < chunks.length ? chunks[pos++]! : null; },
    async seek(p: unknown) { seeks.push(p); pos = (p as number) ?? 0; },
    snapshot() { return pos; },
  };
}

function flush(n = 10): Promise<void> {
  return new Promise<void>((resolve) => {
    let count = 0;
    function tick() { if (++count >= n) resolve(); else setTimeout(tick, 0); }
    setTimeout(tick, 0);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((r) => setTimeout(r, ms));
}

/**
 * Poll `cond` every 5 ms until it is true. Throws with `message` if it is still
 * false after `timeoutMs`. Use instead of a fixed sleep when the expected event
 * depends on a real-time timer, so a loaded machine only makes the test slower.
 */
async function waitUntil(cond: () => boolean, message: string, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() >= deadline) throw new Error(`Timed out after ${timeoutMs} ms: ${message}`);
    await sleep(5);
  }
}

interface FakeRec extends ISpeechRecognition {
  resolve(transcript: string): void;
  started: boolean;
}

function makeFakeRec(): FakeRec {
  const rec = new EventTarget() as EventTarget & FakeRec;
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.started = false;
  rec.start = function () { rec.started = true; };
  rec.stop = function () { /* no-op */ };
  rec.abort = function () {
    const err = new Event("error") as Event & { error: string };
    err.error = "aborted";
    rec.dispatchEvent(err);
    rec.dispatchEvent(new Event("end"));
  };
  rec.resolve = function (transcript: string) {
    const ev = new Event("result") as Event & {
      results: { length: number; item(i: number): { isFinal: boolean; item(j: number): { transcript: string; confidence: number } } };
      resultIndex: number;
    };
    ev.resultIndex = 0;
    ev.results = {
      length: 1,
      item: () => ({ isFinal: true, item: () => ({ transcript, confidence: 1 }) }),
    };
    rec.dispatchEvent(ev);
    rec.dispatchEvent(new Event("end"));
  };
  return rec;
}

interface HarnessOptions {
  drill: DrillHandler;
  chunks: string[];
  sessionReview: boolean;
  /** Block every lesson speak forever, so chunks never end by themselves. */
  gateLesson?: boolean;
  /** Block forever once this many lesson chunks have been spoken (stops a looping pack). */
  maxLessonSpeaks?: number;
  seed?: ReviewItem[];
  followUpMs?: number;
  /** Radio mode (D10). Default: off. */
  radio?: boolean;
}

function makeHarness(o: HarnessOptions) {
  const bus = new EventTarget();
  const spoken: string[] = [];
  const captions: string[] = [];
  const states: AppState[] = [];
  const recs: FakeRec[] = [];
  const seeks: unknown[] = [];
  const reviewStorage = makeMemoryStorage();
  for (const s of o.seed ?? []) new ReviewStore(reviewStorage).upsert(s);
  let releaseLesson = () => {};
  let lessonSpeaks = 0;

  const speak: SpeakFn = async (t: string) => {
    spoken.push(t);
    if (o.gateLesson === true && o.chunks.includes(t)) {
      await new Promise<void>((r) => { releaseLesson = r; });
    }
    if (o.maxLessonSpeaks !== undefined && o.chunks.includes(t) && ++lessonSpeaks >= o.maxLessonSpeaks) {
      await new Promise<void>(() => undefined);
    }
  };
  const factory: SpeechRecognitionFactory = () => {
    const rec = makeFakeRec();
    recs.push(rec);
    return rec;
  };

  const audioCtx = makeAudioCtx();
  const adapter: AppAdapter = {
    content: makeListSource(o.chunks.map((text) => ({ text })), seeks),
    drill: o.drill,
  };
  const c = createSkeleton({
    adapter,
    audioContext: audioCtx,
    audioDestination: audioCtx.destination,
    vadAudioContext: audioCtx,
    getUserMedia: stubGetUserMedia,
    speechRecognitionFactory: factory,
    speak,
    sessionStorage: makeMemoryStorage(),
    reviewStorage,
    eventBus: bus,
    reviewTimeoutMs: 5000,
    followUpMs: o.followUpMs ?? 5000,
    sessionReview: o.sessionReview,
    radio: () => o.radio === true,
    onStateChange: (s) => { states.push(s); },
    onTranscript: (who, text) => { if (who === "coach") captions.push(text); },
    lang: "en-US",
  });

  /** Barge in (PLAY, DRILL) and say `text`. */
  async function say(text: string): Promise<void> {
    bus.dispatchEvent(new CustomEvent("speechstart"));
    recs[recs.length - 1]!.resolve(text);
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flush(20);
  }

  return { bus, spoken, captions, states, recs, seeks, reviewStorage, c, say, release: () => releaseLesson() };
}

function card(n: number): ReviewItem {
  return { id: `card-${n}`, question: `Q${n}?`, answer: `A${n}` };
}

const PROMPT = "Keep going, or start a new session?";
const END_LINE = 'That is the end of this pack. Say "new session" or tap Start to hear it again.';

function reviewCount(spoken: string[]): number {
  return spoken.filter((s) => s.endsWith(PROMPT)).length;
}

function endCount(spoken: string[]): number {
  return spoken.filter((s) => s === END_LINE).length;
}

// ---------------------------------------------------------------------------
// DD-T16 — spoken trigger
// ---------------------------------------------------------------------------

describe("session review — spoken 'end session'", () => {
  it("after a quiz (3 right / 2 wrong) speaks the review then the prompt and keeps listening", async () => {
    const drill: DrillHandler = {
      async handle(u: string, ctx?: DrillContext): Promise<DrillResult> {
        if (ctx?.review != null) {
          const n = Number(ctx.review.id.replace("card-", ""));
          return { responseText: "ok", grade: n <= 3 ? 3 : 1 };
        }
        if (u === "test me") return { responseText: "quiz time", quizNow: [1, 2, 3, 4, 5].map(card) };
        return { responseText: "", sessionAction: "end" };
      },
    };
    const h = makeHarness({ drill, chunks: ["lesson"], sessionReview: true, gateLesson: true });
    await h.c.start();
    await h.say("test me");
    for (let i = 1; i <= 5; i++) await h.say(`answer ${i}`);
    expect(h.states[h.states.length - 1]).toBe("PLAY");

    const recsBefore = h.recs.length;
    await h.say("end session");

    expect(h.spoken).toContain(`You answered 5 questions, 3 right. Missed: Q4, Q5. ${PROMPT}`);
    expect(h.states[h.states.length - 1]).toBe("DRILL");
    // say() opened one recognition for "end session"; the answer window opened one more.
    expect(h.recs.length).toBe(recsBefore + 2);
    expect(h.recs[h.recs.length - 1]!.started).toBe(true);
    h.c.dispose();
  });

  it("sessionReview off: sessionAction is ignored and playback resumes as today", async () => {
    const drill: DrillHandler = {
      async handle(): Promise<DrillResult> { return { responseText: "", sessionAction: "end" }; },
    };
    const h = makeHarness({ drill, chunks: ["lesson"], sessionReview: false, gateLesson: true });
    await h.c.start();
    await h.say("end session");

    expect(reviewCount(h.spoken)).toBe(0);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    expect(h.spoken.filter((s) => s === "lesson").length).toBe(2); // interrupted chunk replayed
    h.c.dispose();
  });

  it("D19: 'end session' while a quiz question is open is not rated; the quiz ends and the review is spoken", async () => {
    const drill: DrillHandler = {
      async handle(u: string, ctx?: DrillContext): Promise<DrillResult> {
        if (u === "end session") return { responseText: "", sessionAction: "end" };
        if (ctx?.review != null) return { responseText: "ok", grade: 1 };
        return { responseText: "quiz time", quizNow: [card(1), card(2)] };
      },
    };
    const h = makeHarness({ drill, chunks: ["lesson"], sessionReview: true, gateLesson: true });
    await h.c.start();
    await h.say("test me");
    expect(h.spoken).toContain("Q1?"); // question 1 is open

    await h.say("end session");

    expect(h.spoken).toContain(`You haven't answered any questions yet. ${PROMPT}`);
    expect(h.spoken).not.toContain("Q2?"); // the quiz ended
    expect(h.states[h.states.length - 1]).toBe("DRILL");
    h.c.dispose();
  });
});

// ---------------------------------------------------------------------------
// DD-T17 — pack end trigger
// ---------------------------------------------------------------------------

describe("session review — pack end (content-ended)", () => {
  const okDrill: DrillHandler = {
    async handle(): Promise<DrillResult> { return { responseText: "ok" }; },
  };

  it("speaks the review once after the last chunk and stays in DRILL", async () => {
    const h = makeHarness({ drill: okDrill, chunks: ["a", "b"], sessionReview: true });
    await h.c.start();
    await flush(30);

    expect(h.spoken.filter((s) => s === "a" || s === "b")).toEqual(["a", "b"]);
    expect(h.spoken).toContain(`You haven't answered any questions yet. ${PROMPT}`);
    expect(reviewCount(h.spoken)).toBe(1);
    expect(h.states[h.states.length - 1]).toBe("DRILL");
    h.c.dispose();
  });

  it("a due card is asked first; the review follows and counts it", async () => {
    const h = makeHarness({
      drill: okDrill,
      chunks: ["a", "b"],
      sessionReview: true,
      seed: [{ id: "old", question: "Old?", answer: "O" }],
    });
    await h.c.start();
    await flush(30);

    expect(h.spoken).toContain("Old?");
    expect(reviewCount(h.spoken)).toBe(0); // still waiting for the answer
    await h.say("old answer");
    await flush(30);

    expect(h.spoken.indexOf("Old?")).toBeLessThan(h.spoken.findIndex((s) => s.endsWith(PROMPT)));
    expect(h.spoken).toContain(`You answered 1 question, 1 right. Nothing missed. ${PROMPT}`);
    expect(reviewCount(h.spoken)).toBe(1);
    h.c.dispose();
  });

  it("a second content-ended is ignored", async () => {
    const h = makeHarness({ drill: okDrill, chunks: ["a"], sessionReview: true });
    await h.c.start();
    await flush(30);
    expect(reviewCount(h.spoken)).toBe(1);

    // Answer the prompt: the turn finishes and resume() finds the pack exhausted again.
    await h.say("keep going");
    await flush(10);
    h.bus.dispatchEvent(new CustomEvent("content-ended"));
    await flush(10);

    expect(h.states[h.states.length - 1]).toBe("PLAY");
    expect(reviewCount(h.spoken)).toBe(1);
    expect(endCount(h.spoken)).toBe(1); // D25: the end line is not repeated either
    h.c.dispose();
  });

  it("sessionReview off: no review at the pack end", async () => {
    const h = makeHarness({ drill: okDrill, chunks: ["a", "b"], sessionReview: false });
    await h.c.start();
    await flush(30);

    expect(reviewCount(h.spoken)).toBe(0);
    expect(h.spoken.some((s) => s.includes("answered"))).toBe(false);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    h.c.dispose();
  });
});

// ---------------------------------------------------------------------------
// DD-T18 — keep going, new session, silence
// ---------------------------------------------------------------------------

describe("session review — keep going / new session / silence", () => {
  /** Handler: "good…" answers are right, others wrong; records prompt contexts and resumes. */
  function makeDrill() {
    const promptContexts: Array<DrillContext | undefined> = [];
    const counters = { resumes: 0 };
    const drill: DrillHandler = {
      async handle(u: string, ctx?: DrillContext): Promise<DrillResult> {
        if (ctx?.sessionPrompt === true) {
          promptContexts.push(ctx);
          return { responseText: "", sessionAction: /new session|start over/.test(u) ? "new" : "keep" };
        }
        if (ctx?.review != null) return { responseText: "", grade: u.startsWith("good") ? 3 : 1 };
        if (u === "test me") return { responseText: "", quizNow: [card(1), card(2)] };
        if (u === "end session") return { responseText: "", sessionAction: "end" };
        return { responseText: "" };
      },
      onResume() { counters.resumes++; },
    };
    return { drill, promptContexts, counters };
  }

  /** Quiz Q1 (wrong) and Q2 (right) over a gated single-chunk lesson, then let the pack end. */
  async function quizThenPackEnd(h: ReturnType<typeof makeHarness>): Promise<void> {
    await h.c.start();
    await h.say("test me");
    await h.say("bad");
    await h.say("good");
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    h.release(); // replayed chunk ends -> content-ended -> review
    await flush(30);
  }

  it("(a) keep with 2 missed: both asked in order, rated, then the pack stays ended", async () => {
    const { drill } = makeDrill();
    const h = makeHarness({ drill, chunks: ["lesson"], sessionReview: true, gateLesson: true });
    await h.c.start();
    await h.say("test me");
    await h.say("bad");
    await h.say("bad");
    h.release();
    await flush(30);
    expect(h.spoken).toContain(`You answered 2 questions, 0 right. Missed: Q1, Q2. ${PROMPT}`);

    const reviewIdx = h.spoken.findIndex((s) => s.endsWith(PROMPT));
    await h.say("keep going");
    expect(h.spoken.slice(reviewIdx + 1)).toEqual(["Q1?"]);
    await h.say("good");
    expect(h.spoken.slice(reviewIdx + 1)).toEqual(["Q1?", "Q2?"]);
    await h.say("good");
    await flush(20);

    expect(h.states[h.states.length - 1]).toBe("PLAY");
    expect(reviewCount(h.spoken)).toBe(1);
    expect(h.spoken.filter((s) => s === "lesson").length).toBe(2); // not replayed after the pack ended
    h.c.dispose();
  });

  it("(b) keep mid-pack (spoken end) resumes the lesson after the quiz", async () => {
    const { drill } = makeDrill();
    const h = makeHarness({ drill, chunks: ["lesson"], sessionReview: true, gateLesson: true });
    await h.c.start();
    await h.say("test me");
    await h.say("bad");
    await h.say("good");
    await h.say("end session");
    expect(h.spoken).toContain(`You answered 2 questions, 1 right. Missed: Q1. ${PROMPT}`);
    expect(h.spoken.filter((s) => s === "lesson").length).toBe(2);

    await h.say("keep going");
    expect(h.spoken[h.spoken.length - 1]).toBe("Q1?");
    await h.say("good");
    await flush(20);

    expect(h.states[h.states.length - 1]).toBe("PLAY");
    expect(h.spoken.filter((s) => s === "lesson").length).toBe(3); // interrupted chunk replayed
    expect(reviewCount(h.spoken)).toBe(1);
    expect(endCount(h.spoken)).toBe(0); // D25: the pack has not ended
    h.c.dispose();
  });

  it("(c) new: stats cleared, onResume, seek(null), first chunk plays again, cards kept", async () => {
    const { drill, counters } = makeDrill();
    const h = makeHarness({ drill, chunks: ["lesson"], sessionReview: true, gateLesson: true });
    await quizThenPackEnd(h);
    expect(reviewCount(h.spoken)).toBe(1);
    const resumesBefore = counters.resumes;
    const lessonsBefore = h.spoken.filter((s) => s === "lesson").length;

    await h.say("new session");

    expect(counters.resumes).toBe(resumesBefore + 1);
    expect(h.seeks[h.seeks.length - 1]).toBeNull();
    expect(h.spoken.filter((s) => s === "lesson").length).toBe(lessonsBefore + 1);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    // FSRS cards are untouched.
    const stored = h.reviewStorage.getItem("skeleton:fsrs:cards") ?? "";
    expect(stored).toContain("card-1");
    expect(stored).toContain("card-2");

    // Stats were reset: a fresh review has nothing to report.
    await h.say("end session");
    expect(h.spoken).toContain(`You haven't answered any questions yet. ${PROMPT}`);
    h.c.dispose();
  });

  it("(d) silence after the review behaves as keep (missed card is quizzed)", async () => {
    const { drill } = makeDrill();
    const h = makeHarness({
      drill,
      chunks: ["a", "b"],
      sessionReview: true,
      seed: [{ id: "old", question: "Old?", answer: "O" }],
      followUpMs: 40,
    });
    await h.c.start();
    await flush(30);
    expect(h.spoken.filter((s) => s === "Old?").length).toBe(1);
    await h.say("bad");
    await flush(30);
    expect(reviewCount(h.spoken)).toBe(1);

    await sleep(120); // the follow-up window closes
    await flush(20);

    expect(h.spoken.filter((s) => s === "Old?").length).toBe(2);
    h.c.dispose();
  });

  it("(e) a barge-in answer reaches the handler with { sessionPrompt: true }", async () => {
    const { drill, promptContexts } = makeDrill();
    const h = makeHarness({ drill, chunks: ["a"], sessionReview: true });
    await h.c.start();
    await flush(30);
    expect(reviewCount(h.spoken)).toBe(1);

    await h.say("start over");

    expect(promptContexts).toEqual([{ sessionPrompt: true }]);
    h.c.dispose();
  });

  it("(f) nothing missed + keep at pack end: no quiz, the end line is said once, then silence", async () => {
    const { drill } = makeDrill();
    const h = makeHarness({ drill, chunks: ["a", "b"], sessionReview: true });
    await h.c.start();
    await flush(30);
    const countBefore = h.spoken.length;
    expect(h.c.packFinished).toBe(false);

    await h.say("keep going");
    await flush(20);

    expect(h.spoken.slice(countBefore)).toEqual([END_LINE]);
    expect(h.captions).toContain(END_LINE);
    expect(h.c.packFinished).toBe(true);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    expect(reviewCount(h.spoken)).toBe(1);
    h.c.dispose();
  });
});

// ---------------------------------------------------------------------------
// D25 / D26 — the end of the pack is said out loud
// ---------------------------------------------------------------------------

describe("end of the pack (D25)", () => {
  function makeDrill() {
    const drill: DrillHandler = {
      async handle(u: string, ctx?: DrillContext): Promise<DrillResult> {
        if (ctx?.sessionPrompt === true) {
          return { responseText: "", sessionAction: /new session|start over/.test(u) ? "new" : "keep" };
        }
        if (ctx?.review != null) return { responseText: "", grade: u.startsWith("good") ? 3 : 1 };
        if (u === "test me") return { responseText: "", quizNow: [card(1)] };
        if (u === "new session") return { responseText: "", sessionAction: "new" };
        return { responseText: "" };
      },
    };
    return drill;
  }

  it("is said once after the missed cards have been quizzed", async () => {
    const h = makeHarness({ drill: makeDrill(), chunks: ["lesson"], sessionReview: true, gateLesson: true });
    await h.c.start();
    await h.say("test me");
    await h.say("bad");
    h.release();
    await flush(30);
    expect(h.spoken).toContain(`You answered 1 question, 0 right. Missed: Q1. ${PROMPT}`);
    expect(endCount(h.spoken)).toBe(0);

    await h.say("keep going");
    expect(h.spoken[h.spoken.length - 1]).toBe("Q1?");
    expect(endCount(h.spoken)).toBe(0); // not before the quiz is over
    await h.say("good");
    await flush(20);

    expect(endCount(h.spoken)).toBe(1);
    expect(h.captions.filter((s) => s === END_LINE)).toHaveLength(1);
    expect(h.c.packFinished).toBe(true);
    h.c.dispose();
  });

  it("is said after the answer window ran out (silence = keep going)", async () => {
    // 400 ms is long enough that the window cannot close during flush(30) on a
    // loaded machine, so the "0 before the window" check below is stable.
    const h = makeHarness({ drill: makeDrill(), chunks: ["a"], sessionReview: true, followUpMs: 400 });
    await h.c.start();
    await flush(30);
    expect(endCount(h.spoken)).toBe(0);

    // The 400 ms answer window closes in real time; wait for its effect instead
    // of a fixed sleep, which is too short on a loaded machine.
    try {
      await waitUntil(
        () => endCount(h.spoken) === 1,
        "the end-of-pack line was not said after the answer window ran out",
        3000,
      );
    } finally {
      // Dispose even when the wait fails, so no timer outlives the test.
      h.c.dispose();
    }

    expect(endCount(h.spoken)).toBe(1);
  });

  it("is not said in Radio mode (the pack loops)", async () => {
    // Same technique as radio.test.ts: block the lesson speak forever after N
    // chunks so the looping pack cannot spin without yielding.
    const h = makeHarness({
      drill: makeDrill(),
      chunks: ["a"],
      sessionReview: true,
      radio: true,
      maxLessonSpeaks: 3,
    });
    await h.c.start();
    await flush(30);

    expect(h.spoken.filter((s) => s === "a")).toHaveLength(3); // it looped, then stopped
    expect(endCount(h.spoken)).toBe(0);
    expect(reviewCount(h.spoken)).toBe(0);
    expect(h.c.packFinished).toBe(false);
    h.c.dispose();
  });

  it("saying 'new session' afterwards restarts from the beginning; the line is said again at the next end", async () => {
    const h = makeHarness({ drill: makeDrill(), chunks: ["a"], sessionReview: true });
    await h.c.start();
    await flush(30);
    await h.say("keep going");
    await flush(20);
    expect(endCount(h.spoken)).toBe(1);
    expect(h.c.packFinished).toBe(true);

    await h.say("new session");
    await flush(30);

    expect(h.seeks[h.seeks.length - 1]).toBeNull();
    expect(h.spoken.filter((s) => s === "a")).toHaveLength(2);
    expect(h.c.packFinished).toBe(false);

    // The second pass ends again: review, keep going, and the line is said once more.
    expect(reviewCount(h.spoken)).toBe(2);
    await h.say("keep going");
    await flush(20);
    expect(endCount(h.spoken)).toBe(2);
    h.c.dispose();
  });

  it("controller.newSession() (the Start button) restarts from the beginning; it does nothing before the end", async () => {
    const h = makeHarness({ drill: makeDrill(), chunks: ["a"], sessionReview: true });
    await h.c.start();
    await flush(30);
    h.c.newSession(); // pack ended but the end line was not said yet: no effect
    await flush(10);
    expect(h.spoken.filter((s) => s === "a")).toHaveLength(1);

    await h.say("keep going");
    await flush(20);
    expect(h.c.packFinished).toBe(true);

    h.c.newSession();
    await flush(30);

    expect(h.seeks[h.seeks.length - 1]).toBeNull();
    expect(h.spoken.filter((s) => s === "a")).toHaveLength(2);
    expect(h.c.packFinished).toBe(false);
    expect(h.states[h.states.length - 1]).not.toBe("IDLE");
    h.c.dispose();
  });
});
