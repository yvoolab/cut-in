/**
 * early-asr.test.ts — T-T5 (Req T4, T5)
 *
 * Verifies that recognition starts immediately after the review-question TTS
 * finishes, so the first words of a short answer are not lost to startup
 * latency, and that all edge cases are handled correctly.
 *
 * Tests:
 *  1. Early start: recognition.start() is called right after speak(question)
 *     resolves, before any speechstart event.
 *  2. Single instance: when the user then speaks, only ONE recognition instance
 *     is ever created for the answer (the early one is reused).
 *  3. Case (a): if the early recognition already ended on its own (~8 s silence
 *     timeout resolves ""), speechstart must start a NEW recognition.
 *  4. Case (b): if the review timer fires with no answer, the early recognition
 *     is aborted and the card is rated Again.
 *  5. Case (c): barge-in during PLAY (no pending review) keeps the original
 *     behaviour: start recognition only inside the speechstart handler.
 */

import { describe, it, expect } from "vitest";
import { createSkeleton } from "../skeleton.js";
import type {
  AppAdapter,
  AudioChunk,
  DrillHandler,
  IAudioContext,
  IAudioNode,
  IAudioBufferSourceNode,
  IVADAudioContext,
  IAnalyserNode,
  IMediaStream,
  GetUserMediaFn,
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

function makeAudioCtx(bus: EventTarget): IVADAudioContext & IAudioContext {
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
      let endedCb: (() => void) | null = null;
      return {
        buffer: null,
        connect(_: IAudioNode) { /* no-op */ },
        start() { setTimeout(() => endedCb?.(), 0); },
        stop() { /* no-op */ },
        addEventListener(_: "ended", cb: () => void) { endedCb = cb; },
        removeEventListener(_: "ended") { endedCb = null; },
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

function flushMicrotasks(n = 10): Promise<void> {
  return new Promise<void>((resolve) => {
    let count = 0;
    function tick() { if (++count >= n) resolve(); else setTimeout(tick, 0); }
    setTimeout(tick, 0);
  });
}

/** Wait n real milliseconds — used where exact timer ordering matters. */
function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Controllable SpeechRecognition instance
// ---------------------------------------------------------------------------

interface FakeRec extends ISpeechRecognition {
  resolve(transcript: string): void;
  /** Simulates browser ~8 s silence auto-end: fires "end" with no result. */
  endSilent(): void;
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
      item: () => ({
        isFinal: true,
        item: () => ({ transcript, confidence: 1 }),
      }),
    };
    rec.dispatchEvent(ev);
    rec.dispatchEvent(new Event("end"));
  };

  rec.endSilent = function () {
    // Fire "end" without a "result" → ASR resolves to "".
    rec.dispatchEvent(new Event("end"));
  };

  return rec;
}

/**
 * Factory that auto-resolves the first `autoCount` instances with `autoTranscript`
 * and returns controllable instances for the rest.
 */
function makeHybridFactory(autoCount: number, autoTranscript: string) {
  const controllable: FakeRec[] = [];
  let created = 0;
  const factory: SpeechRecognitionFactory = () => {
    const rec = makeFakeRec();
    created++;
    if (created <= autoCount) {
      const origStart = rec.start.bind(rec);
      rec.start = function () {
        origStart();
        setTimeout(() => { rec.resolve(autoTranscript); }, 0);
      };
    } else {
      controllable.push(rec);
    }
    return rec;
  };
  return { factory, controllable };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function baseOpts(
  bus: EventTarget,
  speak: SpeakFn,
  factory: SpeechRecognitionFactory | null,
  adapter: AppAdapter,
  reviewTimeoutMs = 5000,
) {
  const audioCtx = makeAudioCtx(bus);
  return {
    adapter,
    audioContext: audioCtx,
    audioDestination: audioCtx.destination,
    vadAudioContext: audioCtx,
    getUserMedia: stubGetUserMedia,
    speechRecognitionFactory: factory,
    speak,
    sessionStorage: makeMemoryStorage(),
    reviewStorage: makeMemoryStorage(),
    eventBus: bus,
    reviewTimeoutMs,
    lang: "en-US",
  };
}

function makeReviewDrill(): DrillHandler {
  return {
    async handle(_u, ctx) {
      return ctx?.review
        ? { responseText: "Correct.", grade: 4 }
        : { responseText: "Noted.", reviewItems: [{ id: "q1", question: "What is X?", answer: "Y" }] };
    },
  };
}

/**
 * Advances the orchestrator to the point where speak("What is X?") has been
 * called and is blocked on the returned gate.
 *
 * Flow:
 *   start → PLAY → barge-in during "lesson" → drill creates q1
 *         → "lesson" replays → chunk-ended → q1 is due
 *         → speak("What is X?") blocks (gate)
 *
 * The hybrid factory auto-resolves the first recognition (barge-in answer)
 * and leaves subsequent ones (the early review recognition) controllable.
 *
 * @param reviewTimeoutMs - passed through to createSkeleton (default 5000 ms,
 *   use a large value to avoid the timer firing during setup flushes).
 */
async function reachReviewQuestion(reviewTimeoutMs = 5000) {
  const bus = new EventTarget();
  const spoken: string[] = [];
  let releaseLesson = () => {};
  let releaseQuestion = () => {};
  let lessonHeld = false;
  let questionHeld = false;

  const speak: SpeakFn = async (t: string) => {
    spoken.push(t);
    if (t === "lesson" && !lessonHeld) {
      lessonHeld = true;
      await new Promise<void>((r) => { releaseLesson = r; });
    }
    if (t === "What is X?" && !questionHeld) {
      questionHeld = true;
      await new Promise<void>((r) => { releaseQuestion = r; });
    }
  };

  // First recognition (barge-in answer) auto-resolves.
  // Subsequent ones (early recognition after question) are controllable.
  const { factory, controllable } = makeHybridFactory(1, "some answer");

  const src = makeListSource([{ text: "lesson" }, { text: "more" }]);
  const c = createSkeleton(
    baseOpts(bus, speak, factory, { content: src, drill: makeReviewDrill() }, reviewTimeoutMs),
  );
  await c.start();

  // Barge in during "lesson" → review item q1 is upserted after the turn.
  bus.dispatchEvent(new CustomEvent("speechstart"));
  releaseLesson();
  bus.dispatchEvent(new CustomEvent("speechend"));
  // Enough ticks: drill completes → "lesson" replays → chunk-ended →
  // afterChunkEnded → q1 due → speak("What is X?") blocks.
  await flushMicrotasks(60);

  return {
    bus,
    spoken,
    releaseQuestion: () => releaseQuestion(),
    controllable,
    dispose: () => c.dispose(),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("T-T5 — early recognition start for review questions", () => {

  // -------------------------------------------------------------------------
  // Test 1: recognition.start() is called right after speak(question) resolves.
  // -------------------------------------------------------------------------
  it("starts recognition immediately after speak(question) resolves", async () => {
    const { spoken, releaseQuestion, controllable, dispose } = await reachReviewQuestion();

    // The question should have been spoken (but is still gated).
    expect(spoken).toContain("What is X?");
    // The early recognition must NOT have started yet (question TTS still blocked).
    expect(controllable.filter((r) => r.started).length).toBe(0);

    // Release the gate → afterChunkEnded continues past speak(question).
    releaseQuestion();
    await flushMicrotasks(5);

    // Now the early recognition should be running.
    expect(controllable.filter((r) => r.started).length).toBeGreaterThan(0);

    // Clean up: resolve the early rec so the skeleton's pending promises settle.
    controllable[0]?.resolve("Y");
    dispose();
  });

  // -------------------------------------------------------------------------
  // Test 2: only ONE recognition instance is created for the answer.
  // -------------------------------------------------------------------------
  it("reuses the early recognition — only one instance per answer", async () => {
    const { bus, releaseQuestion, controllable, dispose } = await reachReviewQuestion();

    releaseQuestion();
    await flushMicrotasks(5);

    const countAfterQuestion = controllable.length;
    expect(countAfterQuestion).toBeGreaterThan(0); // early rec exists

    // User starts speaking — speechstart should reuse the early recognition,
    // not create another one.
    bus.dispatchEvent(new CustomEvent("speechstart"));
    await flushMicrotasks(5);

    expect(controllable.length).toBe(countAfterQuestion); // no new instance

    // Resolve so the turn finishes cleanly.
    controllable[controllable.length - 1]!.resolve("Y");
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(20);

    dispose();
  });

  // -------------------------------------------------------------------------
  // Test 3 (case a): early recognition ended silently → speechstart starts NEW.
  // -------------------------------------------------------------------------
  it("case (a): starts fresh recognition when the early one already ended", async () => {
    const { bus, releaseQuestion, controllable, dispose } = await reachReviewQuestion();

    releaseQuestion();
    await flushMicrotasks(5);

    const earlyRec = controllable[0]!;
    expect(earlyRec.started).toBe(true);

    // Simulate browser ~8 s silence auto-end: fires "end" with no result → "".
    earlyRec.endSilent();
    // Give the self-null callback a tick to run.
    await flushMicrotasks(5);

    // Now transcript should have been self-nulled because it resolved to "".
    // Fire speechstart — a NEW recognition must be created.
    const countBefore = controllable.length;
    bus.dispatchEvent(new CustomEvent("speechstart"));
    await flushMicrotasks(5);

    expect(controllable.length).toBeGreaterThan(countBefore);

    // Finish cleanly.
    controllable[controllable.length - 1]!.resolve("Y");
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(20);

    dispose();
  });

  // -------------------------------------------------------------------------
  // Test 4 (case b): review timer fires → abort early recognition, continue.
  // -------------------------------------------------------------------------
  it("case (b): review timer aborts early recognition and playback continues", async () => {
    // Use a large timeout during setup so the timer never fires in reachReviewQuestion,
    // then pass the short timeout to a second skeleton that we construct inline.
    //
    // We inline case (b) entirely to control timing precisely.
    const bus = new EventTarget();
    const spoken: string[] = [];
    let releaseLesson = () => {};
    let releaseQuestion = () => {};
    let lessonHeld = false;
    let questionHeld = false;

    const speak: SpeakFn = async (t: string) => {
      spoken.push(t);
      if (t === "lesson" && !lessonHeld) {
        lessonHeld = true;
        await new Promise<void>((r) => { releaseLesson = r; });
      }
      if (t === "What is X?" && !questionHeld) {
        questionHeld = true;
        await new Promise<void>((r) => { releaseQuestion = r; });
      }
    };

    const { factory, controllable } = makeHybridFactory(1, "some answer");
    const src = makeListSource([{ text: "lesson" }, { text: "more" }]);
    // 500 ms timeout — long enough not to fire during setup, short enough to
    // test within a second.
    const c = createSkeleton(
      baseOpts(bus, speak, factory, { content: src, drill: makeReviewDrill() }, 500),
    );
    await c.start();

    bus.dispatchEvent(new CustomEvent("speechstart"));
    releaseLesson();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(60);

    expect(spoken).toContain("What is X?");
    // Release the question gate so afterChunkEnded passes speak() and starts
    // the early recognition + the 500 ms timer.
    releaseQuestion();
    await flushMicrotasks(5);

    const earlyRec = controllable[controllable.length - 1]!;
    expect(earlyRec.started).toBe(true);
    expect(earlyRec.aborted).toBe(false);

    // Wait for the 500 ms review timer to fire (+buffer).
    await wait(550);
    await flushMicrotasks(10);

    // The early recognition should have been aborted by the timer.
    expect(earlyRec.aborted).toBe(true);
    // Playback should have resumed — "more" is the next chunk.
    expect(spoken).toContain("more");

    c.dispose();
  });

  // -------------------------------------------------------------------------
  // Test 5 (case c): barge-in during PLAY keeps today's behaviour exactly.
  // -------------------------------------------------------------------------
  it("case (c): barge-in during PLAY with no review still works normally", async () => {
    const bus = new EventTarget();
    const spoken: string[] = [];
    let releaseLesson = () => {};
    let lessonHeld = false;

    const speak: SpeakFn = async (t: string) => {
      spoken.push(t);
      if (t === "lesson" && !lessonHeld) {
        lessonHeld = true;
        await new Promise<void>((r) => { releaseLesson = r; });
      }
    };

    // No review items — drill just echoes.
    const drill: DrillHandler = {
      async handle(u) { return { responseText: `echo:${u}` }; },
    };

    const src = makeListSource([{ text: "lesson" }, { text: "after" }]);
    // All recognitions auto-resolve to "hello".
    const { factory } = makeHybridFactory(99, "hello");
    const c = createSkeleton(baseOpts(bus, speak, factory, { content: src, drill }));

    await c.start();

    // Barge in during PLAY (no early recognition started — no review pending).
    bus.dispatchEvent(new CustomEvent("speechstart"));
    releaseLesson();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(30);

    // Drill returned "echo:hello" and was spoken.
    expect(spoken).toContain("echo:hello");
    // "lesson" replays after the drill turn, then "after".
    expect(spoken).toContain("lesson");

    c.dispose();
  });
});
