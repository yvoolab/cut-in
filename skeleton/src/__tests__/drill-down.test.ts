/**
 * drill-down.test.ts — DD-T1, DD-T3, DD-T4 (Req D1, D2, D4, D6)
 *
 * Follow-up window after a drill response with `holdForFollowUp`, and the
 * "test me" quiz queue (`quizNow`).
 */

import { describe, it, expect } from "vitest";
import { createSkeleton } from "../skeleton.js";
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
// Shared stubs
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

function makeListSource(chunks: AudioChunk[]) {
  let pos = 0;
  return {
    async next(): Promise<AudioChunk | null> { return pos < chunks.length ? chunks[pos++]! : null; },
    async seek(p: unknown) { pos = (p as number) ?? 0; },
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

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface FakeRec extends ISpeechRecognition {
  resolve(transcript: string): void;
  started: boolean;
  aborted: boolean;
}

function makeFakeRec(): FakeRec {
  const rec = new EventTarget() as EventTarget & FakeRec;
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.started = false;
  rec.aborted = false;
  rec.start = function () { rec.started = true; };
  rec.stop = function () { /* no-op */ };
  rec.abort = function () {
    rec.aborted = true;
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

/**
 * Harness: lesson "lesson" then "more". The first speak("lesson") is gated so
 * the test can barge in while it is "playing". All recognitions are manual.
 */
function makeHarness(drill: DrillHandler, followUpMs = 5000, reviewTimeoutMs = 5000) {
  const bus = new EventTarget();
  const spoken: string[] = [];
  const states: AppState[] = [];
  const recs: FakeRec[] = [];
  const reviewStorage = makeMemoryStorage();
  let releaseLesson = () => {};
  let lessonHeld = false;

  const speak: SpeakFn = async (t: string) => {
    spoken.push(t);
    if (t === "lesson" && !lessonHeld) {
      lessonHeld = true;
      await new Promise<void>((r) => { releaseLesson = r; });
    }
  };
  const factory: SpeechRecognitionFactory = () => {
    const rec = makeFakeRec();
    recs.push(rec);
    return rec;
  };

  const audioCtx = makeAudioCtx();
  const adapter: AppAdapter = {
    content: makeListSource([{ text: "lesson" }, { text: "more" }]),
    drill,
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
    reviewTimeoutMs,
    followUpMs,
    onStateChange: (s) => { states.push(s); },
    lang: "en-US",
  });

  /** Barge in during the lesson and say `text`; returns after the turn runs. */
  async function askFirstQuestion(text: string): Promise<void> {
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    releaseLesson();
    recs[0]!.resolve(text);
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flush(20);
  }

  /** Answer the currently open early recognition with `text`. */
  async function say(text: string): Promise<void> {
    bus.dispatchEvent(new CustomEvent("speechstart"));
    recs[recs.length - 1]!.resolve(text);
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flush(20);
  }

  return { bus, spoken, states, recs, c, reviewStorage, askFirstQuestion, say };
}

function lessonCount(spoken: string[]): number {
  return spoken.filter((s) => s === "lesson").length;
}

function card(n: number): ReviewItem {
  return { id: `card-${n}`, question: `Q${n}?`, answer: `A${n}` };
}

/** Raw FSRS reps of a stored card (0 = never rated). */
function repsOf(storage: Storage, id: string): number {
  const raw = JSON.parse(storage.getItem("skeleton:fsrs:cards") ?? "{}") as Record<string, { reps: number }>;
  return raw[id]?.reps ?? -1;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("drill-down — follow-up window", () => {
  it("unchanged without holdForFollowUp", async () => {
    const drill: DrillHandler = {
      async handle() { return { responseText: "answer" }; },
    };
    const h = makeHarness(drill);
    await h.askFirstQuestion("what is x");

    expect(h.spoken).toContain("answer");
    // State went back to PLAY right after the answer.
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    // The interrupted lesson chunk was replayed immediately.
    expect(lessonCount(h.spoken)).toBe(2);
    // No recognition besides the barge-in one.
    expect(h.recs.length).toBe(1);
    h.c.dispose();
  });

  it("(a) holds in DRILL and starts recognition before any speechstart", async () => {
    const drill: DrillHandler = {
      async handle() { return { responseText: "answer", holdForFollowUp: true }; },
    };
    const h = makeHarness(drill);
    await h.askFirstQuestion("what is x");

    expect(h.spoken).toContain("answer");
    expect(h.states[h.states.length - 1]).toBe("DRILL");
    expect(lessonCount(h.spoken)).toBe(1); // not resumed
    expect(h.recs.length).toBe(2);
    expect(h.recs[1]!.started).toBe(true);
    h.c.dispose();
  });

  it("(b) silence aborts ASR, calls onResume once and resumes playback", async () => {
    let resumes = 0;
    const drill: DrillHandler = {
      async handle() { return { responseText: "answer", holdForFollowUp: true }; },
      onResume() { resumes++; },
    };
    // followUpMs must comfortably exceed the time askFirstQuestion's flush()
    // takes (20 chained setTimeout(0) ticks; ~300 ms on Windows' 15 ms timer).
    const h = makeHarness(drill, 1000);
    await h.askFirstQuestion("what is x");
    expect(resumes).toBe(0);

    await wait(1400);
    await flush(10);

    expect(h.recs[1]!.aborted).toBe(true);
    expect(resumes).toBe(1);
    expect(lessonCount(h.spoken)).toBe(2); // playback resumed
    expect(h.states).toContain("PLAY");
    h.c.dispose();
  });

  it("(c) a follow-up inside the window reaches the handler using the early recognition", async () => {
    const heard: string[] = [];
    let resumes = 0;
    const drill: DrillHandler = {
      async handle(u): Promise<DrillResult> {
        heard.push(u);
        return heard.length === 1
          ? { responseText: "answer", holdForFollowUp: true }
          : { responseText: "second answer" };
      },
      onResume() { resumes++; },
    };
    const h = makeHarness(drill);
    await h.askFirstQuestion("what is x");
    expect(heard).toEqual(["what is x"]);
    expect(h.recs.length).toBe(2);

    // Follow-up: speechstart reuses the early recognition (no third instance).
    h.bus.dispatchEvent(new CustomEvent("speechstart"));
    expect(h.recs.length).toBe(2);
    h.recs[1]!.resolve("and why");
    h.bus.dispatchEvent(new CustomEvent("speechend"));
    await flush(20);

    expect(heard).toEqual(["what is x", "and why"]);
    expect(h.spoken).toContain("second answer");
    expect(h.recs.length).toBe(2);
    // Second result has no hold → thread ended, resumed once.
    expect(resumes).toBe(1);
    expect(lessonCount(h.spoken)).toBe(2);
    h.c.dispose();
  });

  it("(d) a result without hold ends the thread right away; onResume once", async () => {
    let resumes = 0;
    const drill: DrillHandler = {
      async handle() { return { responseText: "answer" }; },
      onResume() { resumes++; },
    };
    const h = makeHarness(drill);
    await h.askFirstQuestion("carry on");

    expect(resumes).toBe(1);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    expect(lessonCount(h.spoken)).toBe(2);
    expect(h.recs.length).toBe(1);
    h.c.dispose();
  });
});

describe("drill-down — quiz queue (quizNow)", () => {
  it("(a) asks quizNow items in order, grades each answer, resumes once at the end", async () => {
    const calls: { u: string; review?: ReviewItem | undefined }[] = [];
    let resumes = 0;
    const drill: DrillHandler = {
      async handle(u: string, ctx?: DrillContext): Promise<DrillResult> {
        calls.push({ u, review: ctx?.review });
        return calls.length === 1
          ? { responseText: "quiz time", quizNow: [card(1), card(2)] }
          : { responseText: "ok" };
      },
      onResume() { resumes++; },
    };
    const h = makeHarness(drill);
    await h.askFirstQuestion("test me");

    // First question asked, still in DRILL, lesson not resumed.
    expect(h.spoken).toContain("Q1?");
    expect(h.spoken).not.toContain("Q2?");
    expect(h.states[h.states.length - 1]).toBe("DRILL");
    expect(lessonCount(h.spoken)).toBe(1);
    expect(resumes).toBe(0);

    await h.say("a1");
    expect(calls[1]).toEqual({ u: "a1", review: card(1) });
    expect(repsOf(h.reviewStorage, "card-1")).toBe(1);
    expect(h.spoken.indexOf("Q2?")).toBeGreaterThan(h.spoken.indexOf("Q1?"));
    expect(lessonCount(h.spoken)).toBe(1);
    expect(resumes).toBe(0);

    await h.say("a2");
    expect(calls[2]).toEqual({ u: "a2", review: card(2) });
    expect(repsOf(h.reviewStorage, "card-2")).toBe(1);
    expect(h.spoken.filter((s) => /^Q\d\?$/.test(s))).toEqual(["Q1?", "Q2?"]);
    expect(resumes).toBe(1);
    expect(lessonCount(h.spoken)).toBe(2);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    h.c.dispose();
  });

  it("(b) an unanswered first question rates it Again, cancels the rest and resumes", async () => {
    let resumes = 0;
    const drill: DrillHandler = {
      async handle() { return { responseText: "quiz time", quizNow: [card(1), card(2)] }; },
      onResume() { resumes++; },
    };
    // Review timeout well above the flush() time in askFirstQuestion.
    const h = makeHarness(drill, 5000, 1000);
    await h.askFirstQuestion("test me");
    expect(h.spoken).toContain("Q1?");
    expect(resumes).toBe(0);

    await wait(1400);
    await flush(10);

    expect(repsOf(h.reviewStorage, "card-1")).toBe(1); // rated Again
    expect(repsOf(h.reviewStorage, "card-2")).toBe(0); // never asked
    expect(h.spoken).not.toContain("Q2?");
    expect(resumes).toBe(1);
    expect(lessonCount(h.spoken)).toBe(2);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    h.c.dispose();
  });

  it("(c) a previously due card is asked after the explicit list", async () => {
    let n = 0;
    const drill: DrillHandler = {
      async handle() {
        n++;
        return n === 1
          ? { responseText: "quiz time", quizNow: [card(1)] }
          : { responseText: "ok" };
      },
    };
    const h = makeHarness(drill);
    new ReviewStore(h.reviewStorage).upsert({ id: "old", question: "Old?", answer: "O" });
    await h.askFirstQuestion("test me");
    await h.say("a1");
    await h.say("old answer");

    expect(h.spoken.filter((s) => s === "Q1?" || s === "Old?")).toEqual(["Q1?", "Old?"]);
    expect(lessonCount(h.spoken)).toBe(2);
    h.c.dispose();
  });

  it("(d) never asks more than 5 questions", async () => {
    let n = 0;
    let resumes = 0;
    const drill: DrillHandler = {
      async handle() {
        n++;
        return n === 1
          ? { responseText: "quiz time", quizNow: [1, 2, 3, 4, 5, 6, 7].map(card) }
          : { responseText: "ok" };
      },
      onResume() { resumes++; },
    };
    const h = makeHarness(drill);
    await h.askFirstQuestion("test me");
    for (let i = 0; i < 5; i++) await h.say(`answer ${i}`);

    expect(h.spoken.filter((s) => /^Q\d\?$/.test(s))).toEqual(["Q1?", "Q2?", "Q3?", "Q4?", "Q5?"]);
    expect(resumes).toBe(1);
    expect(lessonCount(h.spoken)).toBe(2);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    h.c.dispose();
  });
});
