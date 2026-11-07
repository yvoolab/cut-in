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
import { ReviewStore, Rating } from "./review-store.js";

import type {
  AppAdapter,
  AppState,
  ReviewItem,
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
  /** Production: `() => speechSynthesis.cancel()` — used for barge-in. */
  cancelSpeech?: () => void;
  /** How long to wait for an answer to a review prompt. Default: 8000 ms */
  reviewTimeoutMs?: number;
  /** Called after every state change (for a UI state label). */
  onStateChange?: (state: AppState) => void;
  /** Called with what the user said and what the coach said back. */
  onTranscript?: (who: "you" | "coach", text: string) => void;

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
    cancelSpeech,
    reviewTimeoutMs = 8000,
    onStateChange,
    onTranscript,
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
    speakText: speak,
    ...(cancelSpeech !== undefined ? { cancelSpeech } : {}),
  });

  const vad = new VAD({
    audioContext: vadAudioContext,
    getUserMedia,
    eventTarget: bus,
    speechThreshold: 0.01,
    hangoverFrames: 30, // 900 ms — covers natural sentence pauses (0.4–0.6 s)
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
  /** Bumped whenever a new turn starts; stale async continuations bail out. */
  let turn = 0;
  /**
   * Transcript of the current LISTEN turn.
   *
   * T-T5: may be non-null before speechstart fires when afterChunkEnded starts
   * early recognition right after the review question TTS finishes.  The
   * speechstart handler reuses this promise instead of spawning a second one.
   * Self-nulls if it resolves to "" (browser silence auto-end, case a).
   */
  let transcript: Promise<string> | null = null;
  /** Review card the user is currently being asked about. */
  let pendingReview: ReviewItem | null = null;
  let reviewTimer: ReturnType<typeof setTimeout> | null = null;

  function send(event: Parameters<typeof transition>[1]): void {
    try {
      state = transition(state, event);
      onStateChange?.(state);
    } catch {
      // Illegal transition — ignore defensively.
    }
  }

  function clearReviewTimer(): void {
    if (reviewTimer != null) clearTimeout(reviewTimer);
    reviewTimer = null;
  }

  function rate(id: string, grade: number): void {
    try {
      reviewStore.rate(id, grade as Rating);
    } catch {
      // Unknown card — non-fatal.
    }
  }

  /**
   * T-T5: start ASR and self-null if it resolves to "" (browser auto-end).
   *
   * When the early recognition fires because the review question TTS just
   * finished, the browser may end it after ~8 s of silence with an empty
   * result.  In that case the promise should clear itself so the speechstart
   * handler knows to start a fresh one rather than reuse the stale empty one.
   */
  function startEarlyTranscript(): void {
    const p = asr.transcribe().catch(() => "");
    transcript = p;
    // Case (a): if this promise settles to "" while it is still the active
    // transcript (i.e., no speechstart claimed it yet), clear it so that
    // the next speechstart will start a brand-new recognition.
    void p.then((t) => {
      if (transcript === p && t === "") transcript = null;
    });
  }

  // The VAD stays active in PLAY, LISTEN and DRILL (it must keep running to
  // detect the end of speech); it is only off while PAUSED / IDLE.

  // ---- VAD → LISTEN (barge-in) ----
  bus.addEventListener("speechstart", () => {
    if (state === "PLAY") {
      player.pause();
    } else if (state === "DRILL") {
      cancelSpeech?.();
      clearReviewTimer();
    } else {
      return;
    }
    send("speech_start");
    turn++;
    // T-T5: if afterChunkEnded already started early recognition after the
    // review question finished, reuse that promise — don't spawn a second one.
    // Case (a): if the early recognition already ended on its own (browser
    // silence timeout ~8 s → resolved to ""), startEarlyTranscript self-nulled
    // transcript, so we fall through and start a fresh one here.
    if (transcript == null) {
      transcript = asr.transcribe().catch(() => "");
    }
  });

  // ---- VAD → DRILL ----
  bus.addEventListener("speechend", () => {
    if (state !== "LISTEN") return;
    send("speech_end");
    void handleDrillTurn(turn);
  });

  // ---- Chunk ended → review prompt or next chunk ----
  bus.addEventListener("chunk-ended", () => {
    if (state !== "PLAY") return;
    saveSession(); // listen-only users keep their place too
    void afterChunkEnded();
  });

  async function handleDrillTurn(myTurn: number): Promise<void> {
    const utterance = ((await transcript) ?? "").trim();
    if (myTurn !== turn) return;
    transcript = null;
    const review = pendingReview;
    pendingReview = null;

    if (utterance.length === 0) {
      if (review != null) rate(review.id, Rating.Again);
      finishTurn();
      return;
    }

    onTranscript?.("you", utterance);
    let responseText = "";
    try {
      const result = await adapter.drill.handle(
        utterance,
        review != null ? { review } : undefined,
      );
      if (myTurn !== turn) return;
      responseText = result.responseText;
      for (const item of result.reviewItems ?? []) reviewStore.upsert(item);
      if (result.contentChanged === true) player.dropCurrent();
      if (review != null) rate(review.id, result.grade ?? Rating.Good);
    } catch {
      responseText = "";
    }

    if (responseText.length > 0) {
      onTranscript?.("coach", responseText);
      await speak(responseText).catch(() => undefined);
    }
    // The user may have barged in while we were speaking.
    if (myTurn !== turn || state !== "DRILL") return;
    finishTurn();
  }

  function finishTurn(): void {
    send("drill_done");
    saveSession();
    void player.resume().catch(() => undefined);
  }

  // T12 — after each chunk ends, ask a due review question before new content.
  async function afterChunkEnded(): Promise<void> {
    const due = reviewStore.nextDue();
    if (due == null) {
      await player.resume().catch(() => undefined); // advance to next chunk
      return;
    }
    player.pause();
    send("review_due");
    const myTurn = ++turn;
    // Set before speaking: the user may answer before the question ends.
    pendingReview = { id: due.id, question: due.question, answer: due.answer };
    onTranscript?.("coach", due.question);
    await speak(due.question).catch(() => undefined);
    if (myTurn !== turn || state !== "DRILL") return;
    // T-T5: start recognition immediately after the question TTS finishes so
    // the first words of a short or fast answer are not lost to ASR startup
    // latency.  The speechstart handler will reuse this promise if it is still
    // pending when the user starts speaking.
    // Case (a): handled by startEarlyTranscript — self-nulls on empty resolve.
    // Case (b): review timer fires with no answer — abort this early recognition,
    //             clear transcript, rate Again and finishTurn (see timeout below).
    startEarlyTranscript();
    // Wait for the user's answer (speechstart → LISTEN → speechend → DRILL).
    reviewTimer = setTimeout(() => {
      if (myTurn !== turn || state !== "DRILL") return;
      // Case (b): abort the early recognition so the slot is clean.
      asr.abort();
      transcript = null;
      pendingReview = null;
      rate(due.id, Rating.Again);
      finishTurn();
    }, reviewTimeoutMs);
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

      // Restore yesterday's position if there is one; always resume in PLAY.
      const snapshot = sessionStore.restore();
      if (snapshot != null) {
        await adapter.content.seek(snapshot.position);
      }
      send("load");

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
      clearReviewTimer();
      turn++;
      send("reset");
      player.dispose();
      vad.dispose();
      asr.abort();
    },
  };

  return controller;
}
