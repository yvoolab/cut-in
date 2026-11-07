/**
 * integration.test.ts — orchestrator smoke test.
 * T13 (R1, R2, R3, R4, R6)
 *
 * Runs entirely in Node (no jsdom, no real audio) using stubs for every
 * browser API surface.  Exercises the full cycle:
 *
 *   IDLE → (start) → PLAY
 *        → (speechstart) → LISTEN
 *        → (speechend)   → DRILL  (ASR returns stub transcript)
 *        → (drill_done)  → PLAY
 *
 * After the drill turn:
 *   - Session is saved to the in-memory storage stub.
 *   - Restoring the session returns state = "PLAY".
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createSkeleton } from "../skeleton.js";
import { SessionStore } from "../session-store.js";
import type {
  AppAdapter,
  ContentSource,
  DrillHandler,
  DrillResult,
  AudioChunk,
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
// In-memory localStorage stub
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

// ---------------------------------------------------------------------------
// Stub browser API implementations
// ---------------------------------------------------------------------------

/** Fake AudioBuffer — just needs to exist. */
function makeFakeAudioBuffer(): AudioBuffer {
  // Return a minimal object that satisfies AudioBuffer typing at runtime
  return {} as AudioBuffer;
}

/** Stub AudioBufferSourceNode. */
function makeSourceNode(bus: EventTarget): IAudioBufferSourceNode {
  let endedListener: (() => void) | null = null;
  return {
    buffer: null,
    connect(_dest: IAudioNode) { /* no-op */ },
    start() {
      // Fire "ended" asynchronously so the caller's event loop can proceed.
      setTimeout(() => { endedListener?.(); }, 0);
    },
    stop() { /* no-op */ },
    addEventListener(_type: "ended", listener: () => void) {
      endedListener = listener;
    },
    removeEventListener(_type: "ended", _listener: () => void) {
      endedListener = null;
    },
  };
}

/** Stub AudioContext + VAD AudioContext combined. */
function makeAudioContextStub(bus: EventTarget): IVADAudioContext & IAudioContext {
  const destination: IAudioNode = { connect(_dest: IAudioNode) { /* no-op */ } };
  const analyser: IAnalyserNode = {
    fftSize: 2048,
    frequencyBinCount: 1024,
    getByteTimeDomainData(arr: Uint8Array) {
      // Fill with 128 = silence
      arr.fill(128);
    },
    connect(_dest: IAudioNode) { /* no-op */ },
  };
  return {
    state: "running" as AudioContextState,
    destination,
    async decodeAudioData(_ab: ArrayBuffer): Promise<AudioBuffer> {
      return makeFakeAudioBuffer();
    },
    createBufferSource(): IAudioBufferSourceNode {
      return makeSourceNode(bus);
    },
    createAnalyser(): IAnalyserNode {
      return analyser;
    },
    createMediaStreamSource(_stream: IMediaStream): IAudioNode {
      // Must have connect() so VAD can wire source → analyser
      return { connect(_dest: IAudioNode) { /* no-op */ } };
    },
    async resume(): Promise<void> { /* no-op */ },
    async close(): Promise<void> { /* no-op */ },
  };
}

/** Stub getUserMedia — returns a fake stream with one track. */
const stubGetUserMedia: GetUserMediaFn = async (_constraints) => {
  const stream: IMediaStream = {
    getTracks: () => [{ stop() { /* no-op */ } }],
  };
  return stream;
};

/** Stub ContentSource — yields one fake chunk then null. */
function makeContentSource(): ContentSource & { chunkCount: number } {
  let position = 0;
  let chunkCount = 0;
  return {
    chunkCount,
    async next(): Promise<AudioChunk | null> {
      if (position === 0) {
        position = 1;
        chunkCount++;
        this.chunkCount = chunkCount;
        // Return a fake AudioBuffer directly so no fetch is needed.
        return makeFakeAudioBuffer();
      }
      return null;
    },
    async seek(pos: unknown): Promise<void> {
      position = (pos as number) ?? 0;
    },
    snapshot(): unknown {
      return position;
    },
  };
}

/** Stub DrillHandler — echoes the utterance. */
function makeDrillHandler(): DrillHandler & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async handle(utterance: string): Promise<DrillResult> {
      calls.push(utterance);
      return {
        responseText: `You said: ${utterance}`,
        reviewItems: [{ id: "item-1", question: utterance, answer: "ok" }],
      };
    },
  };
}

/** Stub SpeakFn — records spoken text. */
function makeSpeak(): SpeakFn & { spoken: string[] } {
  const spoken: string[] = [];
  const fn = async (text: string): Promise<void> => {
    spoken.push(text);
  };
  (fn as SpeakFn & { spoken: string[] }).spoken = spoken;
  return fn as SpeakFn & { spoken: string[] };
}

/**
 * Stub SpeechRecognition factory.
 * Immediately fires a "result" then "end" event with the provided transcript.
 */
function makeSpeechRecognitionFactory(transcript: string): SpeechRecognitionFactory {
  return (): ISpeechRecognition => {
    const rec = new EventTarget() as ISpeechRecognition;
    (rec as EventTarget & { lang: string; interimResults: boolean; maxAlternatives: number }).lang = "en-US";
    (rec as EventTarget & { interimResults: boolean }).interimResults = false;
    (rec as EventTarget & { maxAlternatives: number }).maxAlternatives = 1;

    (rec as { start: () => void }).start = function () {
      setTimeout(() => {
        // Fire a synthetic result event.
        const resultEvent = new Event("result") as Event & {
          results: {
            length: number;
            item(i: number): { isFinal: boolean; item(j: number): { transcript: string; confidence: number } };
          };
          resultIndex: number;
        };
        resultEvent.resultIndex = 0;
        resultEvent.results = {
          length: 1,
          item(_i: number) {
            return {
              isFinal: true,
              item(_j: number) {
                return { transcript, confidence: 1 };
              },
            };
          },
        };
        rec.dispatchEvent(resultEvent);
        // Then fire "end".
        rec.dispatchEvent(new Event("end"));
      }, 0);
    };

    (rec as { stop: () => void }).stop = function () { /* no-op */ };
    (rec as { abort: () => void }).abort = function () { /* no-op */ };

    return rec;
  };
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

/** Wait for n event-loop ticks (allows setTimeout(..., 0) to fire). */
function flushMicrotasks(n = 10): Promise<void> {
  return new Promise<void>((resolve) => {
    let count = 0;
    function tick() {
      if (++count >= n) { resolve(); } else { setTimeout(tick, 0); }
    }
    setTimeout(tick, 0);
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("skeleton orchestrator — integration smoke test", () => {
  let sessionStorage: Storage;
  let reviewStorage: Storage;
  let bus: EventTarget;
  let contentSource: ReturnType<typeof makeContentSource>;
  let drillHandler: ReturnType<typeof makeDrillHandler>;
  let speakFn: ReturnType<typeof makeSpeak>;
  let adapter: AppAdapter;

  beforeEach(() => {
    sessionStorage = makeMemoryStorage();
    reviewStorage = makeMemoryStorage();
    bus = new EventTarget();
    contentSource = makeContentSource();
    drillHandler = makeDrillHandler();
    speakFn = makeSpeak();
    adapter = { content: contentSource, drill: drillHandler };
  });

  // -------------------------------------------------------------------------
  // Test 1: IDLE → PLAY → LISTEN → DRILL → PLAY with session save
  // -------------------------------------------------------------------------
  it("IDLE → PLAY → LISTEN → DRILL → PLAY cycle saves the session", async () => {
    const audioCtx = makeAudioContextStub(bus);

    const controller = createSkeleton({
      adapter,
      audioContext: audioCtx,
      audioDestination: audioCtx.destination,
      vadAudioContext: audioCtx,
      getUserMedia: stubGetUserMedia,
      speechRecognitionFactory: makeSpeechRecognitionFactory("hello world"),
      speak: speakFn,
      sessionStorage,
      reviewStorage,
      lang: "en-US",
      eventBus: bus,
    });

    // Start — transitions IDLE → PLAY and begins playing first chunk.
    await controller.start();

    // Simulate user speaking (VAD fires speechstart on the bus).
    bus.dispatchEvent(new CustomEvent("speechstart"));
    // Simulate user stopping speech (VAD fires speechend on the bus).
    bus.dispatchEvent(new CustomEvent("speechend"));

    // Allow async drill pipeline to complete.
    await flushMicrotasks(20);

    // The drill handler should have been called with the stub transcript.
    expect(drillHandler.calls.length).toBe(1);
    expect(drillHandler.calls[0]).toBe("hello world");

    // TTS should have spoken the response.
    expect(speakFn.spoken.some((s) => s.includes("hello world"))).toBe(true);

    // Session should have been saved.
    const raw = sessionStorage.getItem("skeleton:session");
    expect(raw).not.toBeNull();
    const snapshot = JSON.parse(raw!) as { state: string; position: unknown };
    // After drill_done the state is PLAY.
    expect(snapshot.state).toBe("PLAY");

    controller.dispose();
  });

  // -------------------------------------------------------------------------
  // Test 2: Session restore — saved snapshot is retrievable
  // -------------------------------------------------------------------------
  it("saved session can be restored via SessionStore", async () => {
    const audioCtx = makeAudioContextStub(bus);

    const controller = createSkeleton({
      adapter,
      audioContext: audioCtx,
      audioDestination: audioCtx.destination,
      vadAudioContext: audioCtx,
      getUserMedia: stubGetUserMedia,
      speechRecognitionFactory: makeSpeechRecognitionFactory("test"),
      speak: speakFn,
      sessionStorage,
      reviewStorage,
      lang: "en-US",
      eventBus: bus,
    });

    await controller.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(20);
    controller.dispose();

    // Verify restore works via SessionStore directly.
    const store = new SessionStore(sessionStorage);
    const snapshot = store.restore();
    expect(snapshot).not.toBeNull();
    expect(snapshot!.state).toBe("PLAY");
  });

  // -------------------------------------------------------------------------
  // Test 3: pause / resume transitions work
  // -------------------------------------------------------------------------
  it("pause() and resume() work without errors", async () => {
    const audioCtx = makeAudioContextStub(bus);

    const controller = createSkeleton({
      adapter,
      audioContext: audioCtx,
      audioDestination: audioCtx.destination,
      vadAudioContext: audioCtx,
      getUserMedia: stubGetUserMedia,
      speechRecognitionFactory: null,
      speak: speakFn,
      sessionStorage,
      reviewStorage,
      eventBus: bus,
    });

    await controller.start();

    // Should be in PLAY now — pause should not throw.
    expect(() => controller.pause()).not.toThrow();
    // Resume should not throw.
    expect(() => controller.resume()).not.toThrow();

    controller.dispose();
  });

  // -------------------------------------------------------------------------
  // Test 4: Review item is upserted after a drill turn
  // -------------------------------------------------------------------------
  it("review item is upserted into reviewStorage after a drill turn", async () => {
    const audioCtx = makeAudioContextStub(bus);

    const controller = createSkeleton({
      adapter,
      audioContext: audioCtx,
      audioDestination: audioCtx.destination,
      vadAudioContext: audioCtx,
      getUserMedia: stubGetUserMedia,
      speechRecognitionFactory: makeSpeechRecognitionFactory("capitals"),
      speak: speakFn,
      sessionStorage,
      reviewStorage,
      lang: "en-US",
      eventBus: bus,
    });

    await controller.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(20);
    controller.dispose();

    // The drill handler returns reviewItems: [{id: "item-1", ...}]
    // It should appear in reviewStorage.
    const raw = reviewStorage.getItem("skeleton:fsrs:cards");
    expect(raw).not.toBeNull();
    const cards = JSON.parse(raw!) as Record<string, unknown>;
    expect(Object.keys(cards)).toContain("item-1");
  });
});

// ---------------------------------------------------------------------------
// Regression tests (2026-11-07): continuous playback, text chunks, review path
// ---------------------------------------------------------------------------

/** Content source yielding the given chunks in order. */
function makeListSource(chunks: AudioChunk[]): ContentSource & { nextCalls: number } {
  let pos = 0;
  const src = {
    nextCalls: 0,
    async next(): Promise<AudioChunk | null> {
      src.nextCalls++;
      return pos < chunks.length ? chunks[pos++]! : null;
    },
    async seek(p: unknown): Promise<void> { pos = (p as number) ?? 0; },
    snapshot(): unknown { return pos; },
  };
  return src;
}

function baseOptions(bus: EventTarget, adapter: AppAdapter, speak: SpeakFn, transcript: string | null, reviewTimeoutMs = 5000) {
  const audioCtx = makeAudioContextStub(bus);
  return {
    adapter,
    audioContext: audioCtx,
    audioDestination: audioCtx.destination,
    vadAudioContext: audioCtx,
    getUserMedia: stubGetUserMedia,
    speechRecognitionFactory: transcript == null ? null : makeSpeechRecognitionFactory(transcript),
    speak,
    sessionStorage: makeMemoryStorage(),
    reviewStorage: makeMemoryStorage(),
    eventBus: bus,
    reviewTimeoutMs,
  };
}

/** speak() that blocks on the first utterance of `gate` until release(). */
function makeGatedSpeak(gate: string) {
  const spoken: string[] = [];
  let release: () => void = () => {};
  let held = false;
  const fn = async (t: string): Promise<void> => {
    spoken.push(t);
    if (t === gate && !held) {
      held = true;
      await new Promise<void>((r) => { release = r; });
    }
  };
  return { fn, spoken, release: () => release() };
}

describe("skeleton orchestrator — regressions", () => {
  it("plays every chunk in order without stalling after the first", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{}, {}, {}] as AudioBuffer[]);
    const speak = makeSpeak();
    const opts = baseOptions(bus, { content: src, drill: makeDrillHandler() }, speak, null);
    const c = createSkeleton(opts);
    await c.start();
    await flushMicrotasks(30);
    // Listen-only: position is saved as chunks end.
    expect(JSON.parse(opts.sessionStorage.getItem("skeleton:session")!).position).toBeGreaterThan(0);
    // 3 chunks + 1 call that returns null (exhausted); no chunk skipped.
    expect(src.nextCalls).toBe(4);
    c.dispose();
  });

  it("reads text chunks aloud through the injected speak()", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{ text: "one" }, { text: "two" }]);
    const speak = makeSpeak();
    const c = createSkeleton(baseOptions(bus, { content: src, drill: makeDrillHandler() }, speak, null));
    await c.start();
    await flushMicrotasks(30);
    expect(speak.spoken).toEqual(["one", "two"]);
    c.dispose();
  });

  it("does not skip a chunk after a drill turn", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{ text: "a" }, { text: "b" }, { text: "c" }]);
    // Hold the first chunk so the barge-in lands while "a" is playing.
    const g = makeGatedSpeak("a");
    const drill: DrillHandler = { async handle() { return { responseText: "ok" }; } };
    const c = createSkeleton(baseOptions(bus, { content: src, drill }, g.fn, "hi"));
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    g.release(); // TTS cancelled by pause → resolves
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(40);
    // "a" is replayed after the drill, then b, c — nothing skipped.
    expect(g.spoken).toEqual(["a", "ok", "a", "b", "c"]);
    c.dispose();
  });

  it("asks a due review question, waits for the answer, passes it as context", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{ text: "lesson" }, { text: "more" }]);
    const g = makeGatedSpeak("lesson");
    const speak = Object.assign(g.fn, { spoken: g.spoken });
    const seen: Array<{ u: string; review?: string }> = [];
    const drill: DrillHandler = {
      async handle(u, ctx) {
        seen.push({ u, ...(ctx?.review ? { review: ctx.review.id } : {}) });
        return ctx?.review
          ? { responseText: "Correct.", grade: 4 }
          : { responseText: "Noted.", reviewItems: [{ id: "q1", question: "What is X?", answer: "Y" }] };
      },
    };
    const opts = baseOptions(bus, { content: src, drill }, speak, "Y");
    const c = createSkeleton(opts);
    await c.start();
    // Turn 1: user speaks during "lesson" → creates review item q1.
    bus.dispatchEvent(new CustomEvent("speechstart"));
    g.release();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(30);
    // "lesson" replays and ends → q1 is due → question asked, app waits.
    expect(speak.spoken).toContain("What is X?");
    expect(seen).toHaveLength(1);
    // Turn 2: the user answers.
    bus.dispatchEvent(new CustomEvent("speechstart"));
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(30);
    expect(seen[1]).toEqual({ u: "Y", review: "q1" });
    expect(speak.spoken).toContain("Correct.");
    // Card was rated (no longer due) and playback moved on.
    const cards = JSON.parse(opts.reviewStorage.getItem("skeleton:fsrs:cards")!) as Record<string, { reps?: number }>;
    expect(Object.keys(cards)).toContain("q1");
    expect(speak.spoken).toContain("more");
    c.dispose();
  });

  it("an unanswered review prompt times out and playback continues", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{ text: "lesson" }, { text: "more" }]);
    const g = makeGatedSpeak("lesson");
    const speak = Object.assign(g.fn, { spoken: g.spoken });
    const drill: DrillHandler = {
      async handle() { return { responseText: "Noted.", reviewItems: [{ id: "q1", question: "Q?", answer: "A" }] }; },
    };
    const c = createSkeleton(baseOptions(bus, { content: src, drill }, speak, "x", 50));
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    g.release();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(30);
    expect(speak.spoken).toContain("Q?");
    await new Promise((r) => setTimeout(r, 80));
    await flushMicrotasks(20);
    expect(speak.spoken).toContain("more");
    c.dispose();
  });

  it("contentChanged drops the interrupted chunk instead of replaying it", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{ text: "a" }, { text: "b" }]);
    const g = makeGatedSpeak("a");
    const drill: DrillHandler = { async handle() { return { responseText: "ok", contentChanged: true }; } };
    const c = createSkeleton(baseOptions(bus, { content: src, drill }, g.fn, "hi"));
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    g.release();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(40);
    expect(g.spoken).toEqual(["a", "ok", "b"]);
    c.dispose();
  });

  it("a text chunk with pauseMs waits before the next chunk", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{ text: "q", pauseMs: 600 }, { text: "next" }]);
    const speak = makeSpeak();
    const c = createSkeleton(baseOptions(bus, { content: src, drill: makeDrillHandler() }, speak, null));
    await c.start();
    await flushMicrotasks(5);
    expect(speak.spoken).toEqual(["q"]);
    await new Promise((r) => setTimeout(r, 700));
    await flushMicrotasks(5);
    expect(speak.spoken).toEqual(["q", "next"]);
    c.dispose();
  });

  it("an answer given before the review question finishes still counts as the answer", async () => {
    const bus = new EventTarget();
    const src = makeListSource([{ text: "lesson" }, { text: "more" }]);
    const spoken: string[] = [];
    let releaseQ = () => {};
    let heldLesson = false;
    const speak = async (t: string) => {
      spoken.push(t);
      if (t === "lesson" && !heldLesson) { heldLesson = true; await new Promise<void>((r) => { releaseLesson = r; }); }
      if (t === "What is X?") await new Promise<void>((r) => { releaseQ = r; });
    };
    let releaseLesson = () => {};
    const seen: Array<string | undefined> = [];
    const drill: DrillHandler = {
      async handle(_u, ctx) {
        seen.push(ctx?.review?.id);
        return ctx?.review ? { responseText: "Correct.", grade: 4 } : { responseText: "Noted.", reviewItems: [{ id: "q1", question: "What is X?", answer: "Y" }] };
      },
    };
    const c = createSkeleton(baseOptions(bus, { content: src, drill }, speak, "Y"));
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    releaseLesson();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(30);
    expect(spoken).toContain("What is X?");
    // Barge in while the question is still being read.
    bus.dispatchEvent(new CustomEvent("speechstart"));
    releaseQ();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flushMicrotasks(30);
    expect(seen).toEqual([undefined, "q1"]);
    c.dispose();
  });
});
