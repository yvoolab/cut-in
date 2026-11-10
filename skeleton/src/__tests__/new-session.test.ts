/**
 * new-session.test.ts — product decision on DD-T35 (design P5.4):
 * `sessionAction: "new"` is acted on outside the review prompt too, so one
 * "new session" starts a new session at once (also in Radio mode), with no
 * session review spoken.
 */

import { describe, it, expect } from "vitest";
import { createSkeleton } from "../skeleton.js";
import type {
  AppState,
  AudioChunk,
  DrillContext,
  DrillHandler,
  DrillResult,
  GetUserMediaFn,
  IAnalyserNode,
  IAudioBufferSourceNode,
  IAudioContext,
  IAudioNode,
  ISpeechRecognition,
  IVADAudioContext,
  SpeakFn,
  SpeechRecognitionFactory,
} from "../types.js";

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

interface FakeRec extends ISpeechRecognition {
  resolve(transcript: string): void;
}

function makeFakeRec(): FakeRec {
  const rec = new EventTarget() as EventTarget & FakeRec;
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  rec.start = function () { /* no-op */ };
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

function makeHarness(opts: { sessionReview: boolean; radio: boolean }) {
  const bus = new EventTarget();
  const spoken: string[] = [];
  const states: AppState[] = [];
  const recs: FakeRec[] = [];
  const seeks: unknown[] = [];
  const handled: Array<{ u: string; ctx: DrillContext | undefined }> = [];
  const counters = { resumes: 0 };

  const drill: DrillHandler = {
    async handle(u: string, ctx?: DrillContext): Promise<DrillResult> {
      handled.push({ u, ctx });
      return { responseText: "Starting a new session.", sessionAction: "new" };
    },
    onResume() { counters.resumes++; },
  };

  // The lesson chunk never finishes by itself, so only the drill turn moves the state.
  const speak: SpeakFn = async (t: string) => {
    spoken.push(t);
    if (t === "lesson") await new Promise<void>(() => { /* gated forever */ });
  };
  const factory: SpeechRecognitionFactory = () => {
    const rec = makeFakeRec();
    recs.push(rec);
    return rec;
  };

  const audioCtx = makeAudioCtx();
  const c = createSkeleton({
    adapter: { content: makeListSource([{ text: "lesson" }], seeks), drill },
    audioContext: audioCtx,
    audioDestination: audioCtx.destination,
    vadAudioContext: audioCtx,
    getUserMedia: stubGetUserMedia,
    speechRecognitionFactory: factory,
    speak,
    sessionStorage: makeMemoryStorage(),
    reviewStorage: makeMemoryStorage(),
    eventBus: bus,
    reviewTimeoutMs: 5000,
    followUpMs: 5000,
    sessionReview: opts.sessionReview,
    radio: () => opts.radio,
    onStateChange: (s) => { states.push(s); },
    lang: "en-US",
  });

  async function say(text: string): Promise<void> {
    bus.dispatchEvent(new CustomEvent("speechstart"));
    recs[recs.length - 1]!.resolve(text);
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flush(20);
  }

  return { spoken, states, seeks, handled, counters, c, say };
}

describe("'new session' outside the review prompt", () => {
  const cases = [
    { name: "session review on, Radio off", sessionReview: true, radio: false },
    { name: "session review on, Radio on", sessionReview: true, radio: true },
    { name: "session review off", sessionReview: false, radio: false },
  ];

  for (const k of cases) {
    it(`starts a new session once, with no review spoken (${k.name})`, async () => {
      const h = makeHarness({ sessionReview: k.sessionReview, radio: k.radio });
      await h.c.start();
      await flush(10);
      expect(h.spoken).toEqual(["lesson"]);

      await h.say("new session");

      // The handler was asked once, outside the prompt (no sessionPrompt context).
      expect(h.handled).toEqual([{ u: "new session", ctx: undefined }]);
      // The new-session path ran exactly once: content restarted from the beginning, thread cleared.
      expect(h.seeks.filter((p) => p === null)).toHaveLength(1);
      expect(h.counters.resumes).toBe(1);
      // No session review and no "keep going / new session" prompt.
      expect(h.spoken.some((s) => s.includes("Keep going"))).toBe(false);
      expect(h.spoken.some((s) => s.includes("answered"))).toBe(false);
      expect(h.spoken).toContain("Starting a new session.");
      // The first chunk plays again and the state is back in PLAY.
      expect(h.spoken.filter((s) => s === "lesson")).toHaveLength(2);
      expect(h.states[h.states.length - 1]).toBe("PLAY");
      h.c.dispose();
    });
  }
});
