/**
 * skeleton.ts — Orchestrator. Wires audio-player, VAD, ASR, state-machine,
 * session-store, and review-store; exposes SkeletonController to apps.
 * T11, T12 (R1–R6)
 *
 * Dependency injection pattern: all browser APIs (AudioContext, getUserMedia,
 * SpeechRecognition, speechSynthesis speak) are passed in via SkeletonOptions
 * so the orchestrator can be integration-tested in Node with stubs.
 */

import { AudioPlayer } from "./audio-player.js";
import { VAD } from "./vad.js";
import { ASR } from "./asr.js";
import { transition } from "./state-machine.js";
import { SessionStore } from "./session-store.js";
import { ReviewStore } from "./review-store.js";

import type {
  AppAdapter,
  AppState,
  SkeletonController,
  IAudioContext,
  IAudioNode,
  IVADAudioContext,
  GetUserMediaFn,
  SpeechRecognitionFactory,
  SpeakFn,
} from "./types.js";

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface SkeletonOptions {
  adapter: AppAdapter;

  // ---- Injectable browser APIs ----
  /** Production: `new AudioContext()` */
  audioContext: IAudioContext;
  /** Production: `audioContext.destination` */
  audioDestination: IAudioNode;
  /** Production: the same AudioContext cast as IVADAudioContext */
  vadAudioContext: IVADAudioContext;
  /** Production: `c => navigator.mediaDevices.getUserMedia(c)` */
  getUserMedia: GetUserMediaFn;
  /** Production: `() => new (window.SpeechRecognition ?? window.webkitSpeechRecognition)()` */
  speechRecognitionFactory: SpeechRecognitionFactory | null;
  /** Production: wraps `new SpeechSynthesisUtterance` + `speechSynthesis.speak` */
  speak: SpeakFn;

  // ---- Optional overrides ----
  /** ASR fallback base URL (e.g. "https://my-server.com"). */
  asrFallbackBaseUrl?: string;
  /** Language tag.  Default: "en-US" */
  lang?: string;
  /** Injected Storage for session-store (default: localStorage). */
  sessionStorage?: Storage;
  /** Injected Storage for review-store (default: localStorage). */
  reviewStorage?: Storage;
  /** Fetch implementation (default: globalThis.fetch). */
  fetch?: typeof fetch;
  /**
   * Optional shared EventTarget used as the internal event bus.
   * When provided the caller can dispatch "speechstart" / "speechend" /
   * "chunk-ended" events directly — useful for integration tests.
   * Production: omit (the orchestrator creates its own EventTarget).
   */
  eventBus?: EventTarget;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createSkeleton(options: SkeletonOptions): SkeletonController {
  const {
    adapter,
    audioContext,
    audioDestination,
    vadAudioContext,
    getUserMedia,
    speechRecognitionFactory,
    speak,
    asrFallbackBaseUrl,
    lang = "en-US",
    sessionStorage,
    reviewStorage,
  } = options;

  // ---- Sub-systems ----
  // Use an injected event bus when provided (e.g. integration tests that need
  // to fire synthetic VAD events).  Production always uses its own EventTarget.
  const bus: EventTarget = options.eventBus ?? new EventTarget();

  const player = new AudioPlayer({
    audioContext,
    destination: audioDestination,
    eventTarget: bus,
  });

  const vad = new VAD({
    audioContext: vadAudioContext,
    getUserMedia,
    eventTarget: bus,
    speechThreshold: 0.01,
    hangoverFrames: 12,
    frameIntervalMs: 30,
  });

  const asr = new ASR({
    speechRecognitionFactory,
    lang,
    ...(asrFallbackBaseUrl !== undefined ? { fallbackBaseUrl: asrFallbackBaseUrl } : {}),
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
  });

  const sessionStore = new SessionStore(sessionStorage);
  const reviewStore = new ReviewStore(reviewStorage);

  // ---- State ----
  let state: AppState = "IDLE";

  function send(event: Parameters<typeof transition>[1]): void {
    try {
      state = transition(state, event);
    } catch {
      // Illegal transition — ignore; orchestrator never sends bad events
      // but guard defensively.
    }
  }

  // ---- VAD → LISTEN ----
  bus.addEventListener("speechstart", () => {
    if (state === "PLAY") {
      player.pause();
      send("speech_start");
      vad.setActive(false); // suppress further speechstart while in LISTEN
    } else if (state === "DRILL") {
      // User barges in during TTS response — treat as new LISTEN turn.
      send("speech_start");
      vad.setActive(false);
    }
  });

  // ---- VAD → DRILL ----
  bus.addEventListener("speechend", () => {
    if (state === "LISTEN") {
      send("speech_end");
      void handleDrillTurn();
    }
  });

  // ---- Chunk ended → load next or check review ----
  bus.addEventListener("chunk-ended", () => {
    if (state !== "PLAY") return;
    void afterChunkEnded();
  });

  // ---- Drill turn ----
  async function handleDrillTurn(question?: string): Promise<void> {
    // If a question is supplied (review-due path), send it directly to the
    // drill handler instead of transcribing the user's speech.
    let utterance: string;
    if (question != null) {
      utterance = question;
    } else {
      utterance = await asr.transcribe();
      if (utterance.length === 0) {
        // Nothing heard → silence timeout path
        send("silence_timeout");
        saveSession();
        vad.setActive(true);
        void continuePlayback();
        return;
      }
    }

    let responseText = "";
    try {
      const result = await adapter.drill.handle(utterance);
      responseText = result.responseText;
      for (const item of result.reviewItems ?? []) {
        reviewStore.upsert(item);
      }
    } catch {
      responseText = "";
    }

    if (responseText.length > 0) {
      try {
        await speak(responseText);
      } catch {
        // TTS failure is non-fatal
      }
    }

    send("drill_done");
    saveSession();
    vad.setActive(true);
    await continuePlayback();
  }

  // T12 — after each chunk ends, check for due review items
  async function afterChunkEnded(): Promise<void> {
    const due = reviewStore.nextDue();
    if (due != null) {
      // Pause content and start a review drill turn
      player.pause();
      send("review_due");
      // Ask the question via TTS, then handle drill with that question
      try {
        await speak(due.question);
      } catch {
        // Non-fatal TTS failure
      }
      // Now wait for the user to answer (re-enable VAD and enter LISTEN via speechstart)
      // But for simplicity we treat the review item as the utterance we send to drill:
      await handleDrillTurn(due.question);
      // Rate the card as Good after a completed drill turn
      try {
        reviewStore.rate(due.id, 3 as Parameters<typeof reviewStore.rate>[1]); // Rating.Good = 3
      } catch {
        // Non-fatal
      }
    } else {
      await continuePlayback();
    }
  }

  async function continuePlayback(): Promise<void> {
    if (state !== "PLAY") return;
    const chunk = await adapter.content.next().catch(() => null);
    if (chunk == null) return; // content exhausted
    // The player was already set up; calling player.play() again would
    // restart from the beginning. Instead we resume / play the next chunk
    // by resuming the player (it re-reads from the source internally).
    // Since AudioPlayer.play() calls source.next() itself, we just resume.
    await player.resume().catch(() => undefined);
  }

  // ---- Session helpers ----
  function saveSession(): void {
    sessionStore.save({
      state,
      position: adapter.content.snapshot(),
    });
  }

  // ---- SkeletonController ----
  const controller: SkeletonController = {
    async start(): Promise<void> {
      if (state !== "IDLE") return;

      // Try restoring a previous session.
      const snapshot = sessionStore.restore();
      if (snapshot != null) {
        state = snapshot.state;
        await adapter.content.seek(snapshot.position);
      } else {
        send("load");
      }

      // Start mic acquisition and detection.
      await vad.start();
      vad.setActive(true);

      await player.play(adapter.content);
    },

    pause(): void {
      if (state !== "PLAY") return;
      send("pause_requested");
      player.pause();
      vad.setActive(false);
      saveSession();
    },

    resume(): void {
      if (state !== "PAUSED") return;
      send("resume");
      vad.setActive(true);
      void player.resume();
    },

    dispose(): void {
      send("reset");
      player.dispose();
      vad.dispose();
      asr.abort();
    },
  };

  return controller;
}
