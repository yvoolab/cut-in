/**
 * vad.test.ts — unit tests for VAD hangover / event sequencing.
 *
 * Drives VAD with a fake AudioContext whose analyser returns scripted
 * loud/silent frames, advancing time via vi.useFakeTimers().
 *
 * Key scenario (mirrors the real-browser bug fix):
 *   frameIntervalMs=30, hangoverFrames=30 (900 ms)
 *   loud×10 → silent×20 → loud×10 → silent×40
 *   → exactly ONE speechstart and ONE speechend;
 *     speechend fires only after the trailing 40 silent frames.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { VAD } from "../vad.js";
import type {
  IVADAudioContext,
  IAnalyserNode,
  IMediaStream,
  IAudioNode,
  IAudioBufferSourceNode,
  GetUserMediaFn,
} from "../types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a Uint8Array whose RMS exceeds the default 0.01 threshold. */
function loudFrame(size = 256): Uint8Array {
  // amplitude of ±64 out of 128 → normalised ±0.5 → RMS = 0.5
  const buf = new Uint8Array(size);
  for (let i = 0; i < size; i++) buf[i] = i % 2 === 0 ? 192 : 64; // 128+64 / 128-64
  return buf;
}

/** Build a Uint8Array that is pure silence (128 = zero in Web Audio). */
function silentFrame(size = 256): Uint8Array {
  return new Uint8Array(size).fill(128);
}

/**
 * Build a fake IVADAudioContext whose analyser's getByteTimeDomainData
 * replays `frames` in order (repeating the last frame once exhausted).
 */
function makeContext(frames: Uint8Array[]): {
  ctx: IVADAudioContext;
  analyser: IAnalyserNode;
} {
  let frameIndex = 0;

  const analyser: IAnalyserNode = {
    fftSize: 256,
    get frequencyBinCount() { return 128; },
    getByteTimeDomainData(arr: Uint8Array) {
      const src = frames[Math.min(frameIndex++, frames.length - 1)]!;
      // Copy as many bytes as fit in arr (arr.length may differ from src.length)
      arr.set(src.subarray(0, arr.length));
    },
    connect(_dest: IAudioNode) { /* no-op */ },
  };

  const noopNode: IAudioNode = { connect(_dest: IAudioNode) { /* no-op */ } };

  const ctx: IVADAudioContext = {
    state: "running" as AudioContextState,
    destination: noopNode,
    createAnalyser() { return analyser; },
    createMediaStreamSource(_stream: IMediaStream): IAudioNode { return noopNode; },
    async decodeAudioData(_ab: ArrayBuffer): Promise<AudioBuffer> { return {} as AudioBuffer; },
    createBufferSource(): IAudioBufferSourceNode {
      return {
        buffer: null,
        connect(_dest: IAudioNode) { /* no-op */ },
        start() { /* no-op */ },
        stop() { /* no-op */ },
        addEventListener(_type: "ended", _l: () => void) { /* no-op */ },
        removeEventListener(_type: "ended", _l: () => void) { /* no-op */ },
      };
    },
    async resume(): Promise<void> { /* no-op */ },
    async close(): Promise<void> { /* no-op */ },
  };

  return { ctx, analyser };
}

/** Stub getUserMedia — immediately returns a silent stream. */
const stubGetUserMedia: GetUserMediaFn = async (_constraints) => ({
  getTracks: () => [{ stop() { /* no-op */ } }],
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("VAD — hangover / event sequencing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // -------------------------------------------------------------------------
  // Core scenario: sentence pause must NOT split speech into two events
  // -------------------------------------------------------------------------
  it("loud×10, silent×20, loud×10, silent×40 produces exactly one speechstart and one speechend", async () => {
    // Build frame sequence: 10 loud, 20 silent, 10 loud, 40 silent
    const frames: Uint8Array[] = [
      ...Array.from({ length: 10 }, () => loudFrame()),
      ...Array.from({ length: 20 }, () => silentFrame()),
      ...Array.from({ length: 10 }, () => loudFrame()),
      ...Array.from({ length: 40 }, () => silentFrame()),
    ];

    const { ctx } = makeContext(frames);
    const bus = new EventTarget();
    const starts: number[] = [];
    const ends: number[] = [];

    bus.addEventListener("speechstart", () => starts.push(Date.now()));
    bus.addEventListener("speechend", () => ends.push(Date.now()));

    const vad = new VAD({
      audioContext: ctx,
      getUserMedia: stubGetUserMedia,
      eventTarget: bus,
      speechThreshold: 0.01,
      hangoverFrames: 30,
      frameIntervalMs: 30,
    });

    await vad.start();
    vad.setActive(true);

    // Total frames: 10 + 20 + 10 + 40 = 80.
    // After the last loud frame (tick 39, 0-based), the hangover counter is 30.
    // It decrements once per silent tick; after 30 decrements (ticks 40–69) it
    // reaches 0, then fires speechend on tick 70.
    // Advance 80 ticks × 30 ms = 2 400 ms to ensure speechend has fired.
    vi.advanceTimersByTime(80 * 30);

    expect(starts).toHaveLength(1);
    expect(ends).toHaveLength(1);

    // speechstart must precede speechend
    expect(starts[0]).toBeLessThan(ends[0]!);

    vad.dispose();
  });

  // -------------------------------------------------------------------------
  // speechend fires only after hangover is fully exhausted
  // -------------------------------------------------------------------------
  it("speechend does not fire before hangoverFrames silent frames have elapsed", async () => {
    // loud×5, then silence — we check at the exact boundary
    const frames: Uint8Array[] = [
      ...Array.from({ length: 5 }, () => loudFrame()),
      ...Array.from({ length: 100 }, () => silentFrame()),
    ];

    const { ctx } = makeContext(frames);
    const bus = new EventTarget();
    const ends: number[] = [];
    bus.addEventListener("speechend", () => ends.push(Date.now()));

    const vad = new VAD({
      audioContext: ctx,
      getUserMedia: stubGetUserMedia,
      eventTarget: bus,
      speechThreshold: 0.01,
      hangoverFrames: 30,
      frameIntervalMs: 30,
    });

    await vad.start();
    vad.setActive(true);

    // After loud×5, the hangover counter is set to 30.
    // The counter decrements on each silent tick; it hits 0 on the 30th silent
    // tick and speechend fires on the 31st silent tick (when count is already 0).
    // Advance through the 5 loud frames + 30 silent frames: counter is 0 but the
    // firing tick hasn't run yet.
    vi.advanceTimersByTime((5 + 30) * 30);
    expect(ends).toHaveLength(0);

    // One more tick: hangoverCount is 0 → speechend fires.
    vi.advanceTimersByTime(30);
    expect(ends).toHaveLength(1);

    vad.dispose();
  });

  // -------------------------------------------------------------------------
  // setActive(false) mid-speech suppresses speechend and resets state
  // -------------------------------------------------------------------------
  it("setActive(false) during speech suppresses speechend and resets", async () => {
    const frames: Uint8Array[] = [
      ...Array.from({ length: 10 }, () => loudFrame()),
      ...Array.from({ length: 50 }, () => silentFrame()),
    ];

    const { ctx } = makeContext(frames);
    const bus = new EventTarget();
    const starts: number[] = [];
    const ends: number[] = [];
    bus.addEventListener("speechstart", () => starts.push(Date.now()));
    bus.addEventListener("speechend", () => ends.push(Date.now()));

    const vad = new VAD({
      audioContext: ctx,
      getUserMedia: stubGetUserMedia,
      eventTarget: bus,
      hangoverFrames: 30,
      frameIntervalMs: 30,
    });

    await vad.start();
    vad.setActive(true);

    // Run through the loud frames so speechstart fires.
    vi.advanceTimersByTime(10 * 30);
    expect(starts).toHaveLength(1);

    // Deactivate before the hangover ends.
    vad.setActive(false);

    // Advance through all remaining silent frames.
    vi.advanceTimersByTime(50 * 30);

    // speechend must NOT have fired.
    expect(ends).toHaveLength(0);

    vad.dispose();
  });

  // -------------------------------------------------------------------------
  // Purely silent input → no events at all
  // -------------------------------------------------------------------------
  it("all-silent input fires neither speechstart nor speechend", async () => {
    const frames = Array.from({ length: 60 }, () => silentFrame());

    const { ctx } = makeContext(frames);
    const bus = new EventTarget();
    let eventCount = 0;
    bus.addEventListener("speechstart", () => eventCount++);
    bus.addEventListener("speechend", () => eventCount++);

    const vad = new VAD({
      audioContext: ctx,
      getUserMedia: stubGetUserMedia,
      eventTarget: bus,
      hangoverFrames: 30,
      frameIntervalMs: 30,
    });

    await vad.start();
    vad.setActive(true);

    vi.advanceTimersByTime(60 * 30);
    expect(eventCount).toBe(0);

    vad.dispose();
  });
});
