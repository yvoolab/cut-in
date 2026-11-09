/**
 * radio.test.ts — DD-T21, DD-T22 (Req D10, D11)
 *
 * Radio mode: no review questions, no session review, content loops,
 * barge-in still answered; sleep() stops playback and releases the mic.
 */

import { describe, it, expect } from "vitest";
import { createSkeleton } from "../skeleton.js";
import { ReviewStore } from "../review-store.js";
import type {
  AppState,
  AudioChunk,
  DrillHandler,
  IAudioContext,
  IAudioNode,
  IVADAudioContext,
  ReviewItem,
  SpeakFn,
  ISpeechRecognition,
} from "../types.js";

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

function fakeRec(): ISpeechRecognition & { resolve(t: string): void } {
  const rec = new EventTarget() as EventTarget & ISpeechRecognition & { resolve(t: string): void };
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
  rec.resolve = (transcript: string) => {
    const ev = new Event("result") as Event & { results: unknown; resultIndex: number };
    ev.resultIndex = 0;
    ev.results = { length: 1, item: () => ({ isFinal: true, item: () => ({ transcript, confidence: 1 }) }) };
    rec.dispatchEvent(ev);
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

interface Opts {
  chunks: string[];
  radio: boolean;
  /** Block forever once this many lesson chunks have been spoken (stops loops). */
  maxLessonSpeaks: number;
  seed?: ReviewItem[];
}

function harness(o: Opts) {
  const bus = new EventTarget();
  const spoken: string[] = [];
  const states: AppState[] = [];
  const recs: Array<ReturnType<typeof fakeRec>> = [];
  const seeks: unknown[] = [];
  const stops = { n: 0 };
  const reviewStorage = memStorage();
  for (const s of o.seed ?? []) new ReviewStore(reviewStorage).upsert(s);
  let lessonSpeaks = 0;

  const speak: SpeakFn = async (t) => {
    spoken.push(t);
    if (o.chunks.includes(t) && ++lessonSpeaks >= o.maxLessonSpeaks) await new Promise<void>(() => undefined);
  };
  let pos = 0;
  const content = {
    async next(): Promise<AudioChunk | null> { return pos < o.chunks.length ? { text: o.chunks[pos++]! } : null; },
    async seek(p: unknown) { seeks.push(p); pos = (p as number) ?? 0; },
    snapshot() { return pos; },
  };
  const drill: DrillHandler = { async handle() { return { responseText: "ok" }; } };
  const ctx = audioCtx();
  const c = createSkeleton({
    adapter: { content, drill },
    audioContext: ctx,
    audioDestination: ctx.destination,
    vadAudioContext: ctx,
    getUserMedia: async () => ({ getTracks: () => [{ stop() { stops.n++; } }] }),
    speechRecognitionFactory: () => { const r = fakeRec(); recs.push(r); return r; },
    speak,
    sessionStorage: memStorage(),
    reviewStorage,
    eventBus: bus,
    sessionReview: true,
    radio: () => o.radio,
    onStateChange: (s) => { states.push(s); },
  });
  async function say(text: string): Promise<void> {
    bus.dispatchEvent(new CustomEvent("speechstart"));
    recs[recs.length - 1]!.resolve(text);
    bus.dispatchEvent(new CustomEvent("speechend"));
    await flush();
  }
  return { bus, spoken, states, seeks, stops, c, say };
}

const due: ReviewItem[] = [{ id: "old", question: "Old?", answer: "O" }];

describe("Radio mode (D10)", () => {
  it("asks no review question at chunk end, speaks no session review, loops to segment 0", async () => {
    const h = harness({ chunks: ["a", "b"], radio: true, maxLessonSpeaks: 3, seed: due });
    await h.c.start();
    await flush();

    expect(h.spoken).toEqual(["a", "b", "a"]);
    expect(h.seeks).toContain(null);
    expect(h.spoken.some((s) => s === "Old?" || s.includes("answered"))).toBe(false);
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    h.c.dispose();
  });

  it("radio off: the due card is still asked (unchanged behaviour)", async () => {
    const h = harness({ chunks: ["a", "b"], radio: false, maxLessonSpeaks: 9, seed: due });
    await h.c.start();
    await flush();
    expect(h.spoken).toContain("Old?");
    h.c.dispose();
  });

  it("an empty source does not loop", async () => {
    const h = harness({ chunks: [], radio: true, maxLessonSpeaks: 9 });
    await h.c.start();
    await flush();
    expect(h.seeks).toEqual([]);
    h.c.dispose();
  });

  it("barge-in is answered, then the stream resumes (interrupted chunk replayed)", async () => {
    const h = harness({ chunks: ["lesson"], radio: true, maxLessonSpeaks: 1, seed: due });
    await h.c.start();
    await flush();
    await h.say("what is a thing?");

    expect(h.spoken).toContain("ok");
    expect(h.spoken.filter((s) => s === "lesson").length).toBe(2);
    expect(h.spoken).not.toContain("Old?");
    expect(h.states[h.states.length - 1]).toBe("PLAY");
    h.c.dispose();
  });
});

describe("sleep() (D10)", () => {
  it("goes to PAUSED, releases the microphone and ignores later speech and resume", async () => {
    const h = harness({ chunks: ["lesson"], radio: true, maxLessonSpeaks: 1 });
    await h.c.start();
    await flush();
    expect(h.stops.n).toBe(0);

    h.c.sleep();
    expect(h.states[h.states.length - 1]).toBe("PAUSED");
    expect(h.stops.n).toBe(1);

    const before = h.states.length;
    h.bus.dispatchEvent(new CustomEvent("speechstart"));
    h.c.resume();
    expect(h.states.length).toBe(before);
    h.c.dispose();
  });

  it("works while the coach is mid-turn (DRILL)", async () => {
    const h = harness({ chunks: ["a"], radio: false, maxLessonSpeaks: 9, seed: due });
    await h.c.start();
    await flush();
    expect(h.states[h.states.length - 1]).toBe("DRILL"); // waiting for the answer to Old?
    h.c.sleep();
    expect(h.states[h.states.length - 1]).toBe("PAUSED");
    h.c.dispose();
  });
});
