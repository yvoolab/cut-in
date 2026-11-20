/**
 * captions.test.ts — C9: every content chunk the player speaks is captioned
 * (onTranscript("coach", text)) right before it is spoken; lines the skeleton
 * already captions itself (review questions, replies) are not captioned twice.
 */

import { describe, it, expect } from "vitest";
import { createSkeleton } from "../skeleton.js";
import { ReviewStore } from "../review-store.js";
import type {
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

function harness(chunks: string[], seed: ReviewItem[] = []) {
  /** Captions and speech in one log, so the order can be checked. */
  const log: string[] = [];
  const reviewStorage = memStorage();
  for (const s of seed) new ReviewStore(reviewStorage).upsert(s);
  const speak: SpeakFn = async (t) => { log.push(`speak:${t}`); };
  let pos = 0;
  const content = {
    async next(): Promise<AudioChunk | null> { return pos < chunks.length ? { text: chunks[pos++]! } : null; },
    async seek(p: unknown) { pos = (p as number) ?? 0; },
    snapshot() { return pos; },
  };
  const drill: DrillHandler = { async handle() { return { responseText: "ok" }; } };
  const ctx = audioCtx();
  const c = createSkeleton({
    adapter: { content, drill },
    audioContext: ctx,
    audioDestination: ctx.destination,
    vadAudioContext: ctx,
    getUserMedia: async () => ({ getTracks: () => [] }),
    speechRecognitionFactory: () => fakeRec(),
    speak,
    sessionStorage: memStorage(),
    reviewStorage,
    eventBus: new EventTarget(),
    onTranscript: (who, text) => { log.push(`${who}:${text}`); },
  });
  return { log, c };
}

describe("content captions (C9)", () => {
  it("captions each played text chunk right before speaking it", async () => {
    const h = harness(["first line", "second line"]);
    await h.c.start();
    await flush();
    expect(h.log).toEqual([
      "coach:first line",
      "speak:first line",
      "coach:second line",
      "speak:second line",
    ]);
    h.c.dispose();
  });

  it("a review question asked between chunks is captioned once", async () => {
    const h = harness(["lesson"], [{ id: "q1", question: "Old?", answer: "O" }]);
    await h.c.start();
    await flush();
    expect(h.log.filter((l) => l === "coach:Old?")).toHaveLength(1);
    expect(h.log.filter((l) => l === "coach:lesson")).toHaveLength(1);
    h.c.dispose();
  });
});
