/**
 * vad.ts — Voice-Activity Detection using the Web Audio API AnalyserNode.
 * T6 (R2)
 *
 * Algorithm: energy-based RMS threshold with a hangover counter.
 * - Compute RMS of the time-domain signal every `frameIntervalMs` ms.
 * - If RMS >= `speechThreshold` → declare speech active.
 * - Speech remains "on" for `hangoverFrames` frames after the last loud frame
 *   (the hangover prevents cutting off trailing consonants).
 *
 * This is sufficient for a headphones-first product (no echo from loudspeakers
 * to cancel) and requires zero external dependencies.
 *
 * Events fired on the provided EventTarget:
 *   "speechstart"  — user started speaking  (no detail)
 *   "speechend"    — user stopped speaking   (no detail)
 *
 * All browser types are hidden behind injectable interfaces so the module
 * can be exercised in Node tests with stubs (no jsdom).
 *
 * Usage:
 *   const vad = new VAD({ audioContext, getUserMedia, eventTarget });
 *   await vad.start();
 *   vad.setActive(true);   // start detecting
 *   vad.setActive(false);  // suppress events (e.g. during DRILL / PAUSED)
 *   vad.dispose();
 */

import type {
  IVADAudioContext,
  IAnalyserNode,
  IMediaStream,
  GetUserMediaFn,
} from "./types.js";

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface VADOptions {
  /** Injected audio context (production: `new AudioContext()`). */
  audioContext: IVADAudioContext;
  /** getUserMedia factory (production: `c => navigator.mediaDevices.getUserMedia(c)`). */
  getUserMedia: GetUserMediaFn;
  /** EventTarget on which the VAD fires "speechstart" / "speechend". */
  eventTarget: EventTarget;

  /** RMS amplitude (0–1) above which a frame is considered speech.  Default: 0.01 */
  speechThreshold?: number;
  /** Number of consecutive silent frames before "speechend" fires. Default: 30 */
  hangoverFrames?: number;
  /** Polling interval in ms. Default: 30 */
  frameIntervalMs?: number;
  /** FFT size for the AnalyserNode (must be power of 2). Default: 2048 */
  fftSize?: number;
}

// ---------------------------------------------------------------------------
// VAD
// ---------------------------------------------------------------------------

export class VAD {
  private readonly _ctx: IVADAudioContext;
  private readonly _getUserMedia: GetUserMediaFn;
  private readonly _events: EventTarget;

  private readonly _speechThreshold: number;
  private readonly _hangoverFrames: number;
  private readonly _frameIntervalMs: number;
  private readonly _fftSize: number;

  private _stream: IMediaStream | null = null;
  private _analyser: IAnalyserNode | null = null;
  private _timerId: ReturnType<typeof setInterval> | null = null;

  private _active = false;
  private _speechActive = false;
  private _hangoverCount = 0;
  private _disposed = false;

  constructor(options: VADOptions) {
    this._ctx = options.audioContext;
    this._getUserMedia = options.getUserMedia;
    this._events = options.eventTarget;

    this._speechThreshold = options.speechThreshold ?? 0.01;
    this._hangoverFrames = options.hangoverFrames ?? 30;
    this._frameIntervalMs = options.frameIntervalMs ?? 30;
    this._fftSize = options.fftSize ?? 2048;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Acquire the microphone and start the polling loop.
   * Must be called once before setActive().
   */
  async start(): Promise<void> {
    this._assertNotDisposed();
    if (this._stream != null) return; // already started

    this._stream = await this._getUserMedia({ audio: true });

    const analyser = this._ctx.createAnalyser();
    analyser.fftSize = this._fftSize;
    const source = this._ctx.createMediaStreamSource(this._stream);
    source.connect(analyser);
    // Do NOT connect analyser to destination — we don't want mic playback.
    this._analyser = analyser;

    this._timerId = setInterval(() => this._tick(), this._frameIntervalMs);
  }

  /**
   * Enable or disable VAD event emission.
   * When set to false mid-speech the speechend event is suppressed and
   * internal state is reset so the next activation starts clean.
   */
  setActive(active: boolean): void {
    if (this._active === active) return;
    this._active = active;
    if (!active) {
      // Reset without firing speechend so the orchestrator isn't confused.
      this._speechActive = false;
      this._hangoverCount = 0;
    }
  }

  /**
   * Stop polling and release the microphone.
   */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._active = false;

    if (this._timerId != null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }

    if (this._stream != null) {
      for (const track of this._stream.getTracks()) {
        track.stop();
      }
      this._stream = null;
    }
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private _tick(): void {
    if (!this._active || this._analyser == null) return;

    const bufferLength = this._analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    this._analyser.getByteTimeDomainData(dataArray);

    const rms = computeRMS(dataArray);
    const isLoud = rms >= this._speechThreshold;

    if (isLoud) {
      this._hangoverCount = this._hangoverFrames;
      if (!this._speechActive) {
        this._speechActive = true;
        this._events.dispatchEvent(new CustomEvent("speechstart"));
      }
    } else if (this._speechActive) {
      if (this._hangoverCount > 0) {
        this._hangoverCount--;
      } else {
        this._speechActive = false;
        this._events.dispatchEvent(new CustomEvent("speechend"));
      }
    }
  }

  private _assertNotDisposed(): void {
    if (this._disposed) {
      throw new Error("VAD has been disposed");
    }
  }
}

// ---------------------------------------------------------------------------
// Pure helper — exported for unit tests
// ---------------------------------------------------------------------------

/**
 * Compute the RMS (root-mean-square) of an 8-bit PCM buffer
 * where 128 = silence (Web Audio API convention).
 * Returns a value in [0, 1].
 */
export function computeRMS(data: Uint8Array): number {
  if (data.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i++) {
    const sample = (data[i]! - 128) / 128; // normalise to [-1, 1]
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / data.length);
}
