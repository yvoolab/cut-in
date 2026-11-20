/**
 * skip-chunk.test.ts — controller.skipChunk() (coach C12): in PLAY it drops the
 * current chunk (also during the wait after it) and plays the next one; in any
 * other state it does nothing.
 */

import { describe, it, expect } from "vitest";
import { createSkeleton } from "../skeleton.js";
import type {
  AppState,
  AudioChunk,
  DrillHandler,
  IAudioContext,
  IAudioNode,
  IVADAudioContext,
  SpeakFn,
  ISpeechRecognition,
  TextChunk,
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

describe("skipChunk()", () => {
  it("in PLAY plays the next chunk without replaying the dropped one; in LISTEN it does nothing", async () => {
    // Every chunk waits a long time after it is spoken, so the player sits in the pauseMs wait.
    const chunks: TextChunk[] = [
      { text: "a", pauseMs: 60000 },
      { text: "b", pauseMs: 60000 },
      { text: "c", pauseMs: 60000 },
    ];
    const bus = new EventTarget();
    const spoken: string[] = [];
    const states: AppState[] = [];
    let cancels = 0;
    const speak: SpeakFn = async (t) => { spoken.push(t); };
    let pos = 0;
    const content = {
      async next(): Promise<AudioChunk | null> { return pos < chunks.length ? chunks[pos++]! : null; },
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
      cancelSpeech: () => { cancels++; },
      sessionStorage: memStorage(),
      reviewStorage: memStorage(),
      eventBus: bus,
      onStateChange: (s) => { states.push(s); },
    });

    await c.start();
    await flush();
    expect(spoken).toEqual(["a"]); // waiting after "a"

    c.skipChunk();
    await flush();
    expect(cancels).toBeGreaterThan(0);
    expect(spoken).toEqual(["a", "b"]);
    expect(states[states.length - 1]).toBe("PLAY");

    bus.dispatchEvent(new CustomEvent("speechstart"));
    expect(states[states.length - 1]).toBe("LISTEN");
    c.skipChunk();
    await flush();
    expect(spoken).toEqual(["a", "b"]);
    expect(states[states.length - 1]).toBe("LISTEN");
    c.dispose();
  });
});
