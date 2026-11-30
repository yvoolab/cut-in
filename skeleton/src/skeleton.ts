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
import { buildSessionReview } from "./session-review.js";

import type {
  AppAdapter,
  AppState,
  DrillContext,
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
  /**
   * How long to keep listening for a follow-up after a drill response that
   * sets `holdForFollowUp`. Default: 6000 ms
   */
  followUpMs?: number;
  /**
   * Speak a session review (counts + missed cards) when the content ends or
   * the handler returns `sessionAction: "end"`. Default: false (D8).
   */
  sessionReview?: boolean;
  /**
   * Radio mode (D10), read live: when it returns true no review questions are
   * asked at chunk end, no session review is spoken, and the content loops
   * from the start when it ends. Barge-in still works. Default: off.
   */
  radio?: () => boolean;
  /**
   * Read live: when it returns false the skeleton asks no review questions by itself (none after a
   * chunk, no quiz on missed cards after the session review). The app then rates cards with
   * `rateCard`. Default: on.
   */
  reviewPrompts?: () => boolean;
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

/** Maximum number of questions in one "test me" quiz (D4). */
const QUIZ_MAX_QUESTIONS = 5;

/** D25: said once when the pack is over and the review has been answered. */
const END_OF_PACK_LINE = 'That is the end of this pack. Say "new session" or tap Start to hear it again.';

interface QuizState {
  /** Explicit cards still to ask, in order. */
  queue: ReviewItem[];
  /** Ids already asked in this quiz (never ask twice). */
  asked: Set<string>;
  /** Questions still allowed. */
  left: number;
}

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
    followUpMs = 6000,
    sessionReview = false,
    onStateChange,
    onTranscript,
    asrFallbackBaseUrl,
    lang = "en-US",
    sessionStorage,
    reviewStorage,
  } = options;

  const radioOn = (): boolean => options.radio?.() === true;
  const promptsOn = (): boolean => options.reviewPrompts?.() !== false;

  // ---- Sub-systems ----
  // Use an injected event bus when provided (e.g. integration tests that need
  // to fire synthetic VAD events).  Production always uses its own EventTarget.
  const bus: EventTarget = options.eventBus ?? new EventTarget();

  const player = new AudioPlayer({
    audioContext,
    destination: audioDestination,
    eventTarget: bus,
    // C9: caption content lines like replies. Replies and review questions call `speak`
    // directly (and caption themselves), so only the player's content chunks go through here.
    speakText: (text: string) => {
      onTranscript?.("coach", text);
      return speak(text);
    },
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
   * T-T5: may be non-null before speechstart fires when an answer window has
   * started early recognition right after a spoken prompt.  The
   * speechstart handler reuses this promise instead of spawning a second one.
   * Self-nulls if it resolves to "" (browser silence auto-end, case a).
   */
  let transcript: Promise<string> | null = null;
  /** Review card the user is currently being asked about. */
  let pendingReview: ReviewItem | null = null;
  let reviewTimer: ReturnType<typeof setTimeout> | null = null;
  /** D4: active "test me" quiz, or null. */
  let quiz: QuizState | null = null;
  /**
   * D4: quiz cards that were upserted (so they exist and are due) but never
   * asked because the quiz was cancelled or hit its limit. The ordinary
   * end-of-chunk review must not pick them up, otherwise the "rest of the
   * quiz" would be asked anyway and the 5-question cap would be bypassed.
   */
  const skippedQuizIds = new Set<string>();

  /**
   * D8: session statistics. `missed` holds the cards whose latest rating this
   * session was wrong (a later right answer removes the card again).
   */
  const stats = { asked: 0, right: 0, missed: new Map<string, ReviewItem>() };
  /** D8: the "keep going or start a new session?" question is open. */
  let pendingSessionPrompt = false;
  /** D8: the content source ran out and the review was already started. */
  let packEnded = false;
  /** D25: the review of the ended pack was answered (or its window ran out) with "keep going". */
  let reviewDone = false;
  /** D25: the end-of-pack line was said; the session is over until a new session. */
  let packFinished = false;
  /** D10: chunks finished since the last loop; stops an empty source looping forever. */
  let chunksPlayed = 0;
  /** D10: sleep() ran — microphone released, resume() is a no-op. */
  let slept = false;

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

  function rate(card: ReviewItem, grade: number): void {
    stats.asked++;
    if (grade >= 3) {
      stats.right++;
      stats.missed.delete(card.id);
    } else {
      stats.missed.set(card.id, { id: card.id, question: card.question, answer: card.answer });
    }
    try {
      reviewStore.rate(card.id, grade as Rating);
    } catch {
      // Unknown card — non-fatal.
    }
  }

  /** D4: end the quiz; cards never asked stay out of ordinary reviews. */
  function endQuiz(): void {
    if (quiz != null) {
      for (const c of quiz.queue) {
        if (!quiz.asked.has(c.id)) skippedQuizIds.add(c.id);
      }
    }
    quiz = null;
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

  /**
   * Open an answer window: start recognition right now (so the first words
   * are not lost to ASR startup latency) and, if nobody speaks within `ms`,
   * abort it and call `onTimeout`.
   *
   * Case (b): timer fires with no answer — abort the early recognition,
   * clear transcript and pending review, then let the caller finish.
   */
  function armAnswerWindow(myTurn: number, ms: number, onTimeout: () => void): void {
    clearReviewTimer();
    startEarlyTranscript();
    // Wait for the user (speechstart → LISTEN → speechend → DRILL).
    reviewTimer = setTimeout(() => {
      if (myTurn !== turn || state !== "DRILL") return;
      asr.abort();
      transcript = null;
      pendingReview = null;
      onTimeout();
    }, ms);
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
    // T-T5: if an answer window already started early recognition, reuse
    // that promise — don't spawn a second one.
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
    chunksPlayed++;
    saveSession(); // listen-only users keep their place too
    void afterChunkEnded();
  });

  // ---- Content exhausted → loop (Radio, D10) or session review (D8) ----
  bus.addEventListener("content-ended", () => {
    if (state !== "PLAY") return;
    if (radioOn()) {
      // Loop from the first segment, unless nothing played since the last loop.
      if (chunksPlayed === 0) return;
      chunksPlayed = 0;
      void player
        .seek(null)
        .catch(() => undefined)
        .then(() => saveSession());
      return;
    }
    if (!sessionReview) return;
    if (packEnded) {
      // D25: the review was answered and nothing is left to quiz or play: say so once.
      if (reviewDone && !packFinished) {
        packFinished = true;
        onTranscript?.("coach", END_OF_PACK_LINE);
        void speak(END_OF_PACK_LINE).catch(() => undefined);
      }
      return;
    }
    packEnded = true;
    send("review_due");
    void startSessionReview();
  });

  async function handleDrillTurn(myTurn: number): Promise<void> {
    const utterance = ((await transcript) ?? "").trim();
    if (myTurn !== turn) return;
    transcript = null;
    const review = pendingReview;
    pendingReview = null;
    // D8: the prompt (if any) is consumed by this turn.
    const sessionPrompt = pendingSessionPrompt;
    pendingSessionPrompt = false;

    if (utterance.length === 0) {
      if (sessionPrompt) {
        // D8: silence after the review prompt behaves like "keep going".
        keepGoing();
        return;
      }
      if (review != null) rate(review, Rating.Again);
      endQuiz(); // D4: an empty answer cancels the quiz
      finishTurn();
      return;
    }

    onTranscript?.("you", utterance);
    let responseText = "";
    let hold = false;
    let endSession = false;
    let newSess = false;
    try {
      const context: DrillContext | undefined =
        review != null ? { review } : sessionPrompt ? { sessionPrompt: true } : undefined;
      const result = await adapter.drill.handle(utterance, context);
      if (myTurn !== turn) return;
      responseText = result.responseText;
      hold = result.holdForFollowUp === true;
      // D19: "end session" / "how did I do" said while a question is open is not an answer.
      const endsOpenQuestion = review != null && result.sessionAction === "end";
      endSession = sessionReview && !radioOn() && !sessionPrompt && result.sessionAction === "end";
      // Product decision: "new" is acted on outside the review prompt too (also in Radio mode),
      // so one "new session" starts a new session at once. A review-card answer never does.
      newSess = result.sessionAction === "new" && (sessionPrompt || review == null);
      for (const item of result.reviewItems ?? []) reviewStore.upsert(item);
      if (result.contentChanged === true) player.dropCurrent();
      if (endsOpenQuestion) endQuiz();
      else if (review != null) rate(review, result.grade ?? Rating.Good);
      const quizItems = result.quizNow ?? [];
      if (quizItems.length > 0) {
        // D4: "test me" — upsert the items and queue them in order.
        for (const item of quizItems) reviewStore.upsert(item);
        quiz = {
          queue: quizItems.map((q) => ({ id: q.id, question: q.question, answer: q.answer })),
          asked: new Set<string>(),
          left: QUIZ_MAX_QUESTIONS,
        };
      }
    } catch {
      responseText = "";
      hold = false;
      endSession = false;
      newSess = false;
    }

    if (responseText.length > 0) {
      onTranscript?.("coach", responseText);
      await speak(responseText).catch(() => undefined);
    }
    // The user may have barged in while we were speaking.
    if (myTurn !== turn || state !== "DRILL") return;
    if (newSess) {
      // "new session": start over at once (after the review prompt or spoken directly).
      newSession();
    } else if (endSession) {
      // D8: spoken "end session" — read the review, then ask keep/new.
      void startSessionReview();
    } else if (sessionPrompt) {
      // D8: answer to "keep going or new session?" — anything but "new" keeps going.
      keepGoing();
    } else if (hold && review == null && quiz == null) {
      // D1: stay in DRILL and keep listening for a follow-up.
      armAnswerWindow(myTurn, followUpMs, finishTurn);
    } else {
      finishTurn();
    }
  }

  /**
   * D4: pick the next quiz card (explicit queue first, then due cards) and
   * ask it. Returns false when the quiz is over (nothing left / limit hit).
   */
  function askNextQuizCard(): boolean {
    const q = quiz;
    if (q == null || q.left <= 0) return false;
    let card: ReviewItem | null = null;
    while (q.queue.length > 0) {
      const c = q.queue.shift()!;
      if (!q.asked.has(c.id)) {
        card = c;
        break;
      }
    }
    if (card == null) {
      const due = reviewStore.nextDue(new Set([...q.asked, ...skippedQuizIds]));
      if (due != null) {
        card = { id: due.id, question: due.question, answer: due.answer };
      }
    }
    if (card == null) return false;
    q.asked.add(card.id);
    skippedQuizIds.delete(card.id);
    q.left--;
    void askReview(card);
    return true;
  }

  function finishTurn(): void {
    // D4: keep going with the quiz while there are questions left.
    if (quiz != null) {
      if (askNextQuizCard()) {
        saveSession();
        return;
      }
      endQuiz();
    }
    send("drill_done");
    saveSession();
    try {
      adapter.drill.onResume?.();
    } catch {
      // App hook failure must not stop playback.
    }
    void player.resume().catch(() => undefined);
  }

  // T12 — after each chunk ends, ask a due review question before new content.
  async function afterChunkEnded(): Promise<void> {
    // D10: Radio mode never interrupts the stream with review questions.
    const due = radioOn() || !promptsOn() ? null : reviewStore.nextDue(skippedQuizIds);
    if (due == null) {
      await player.resume().catch(() => undefined); // advance to next chunk
      return;
    }
    player.pause();
    send("review_due");
    await askReview(due);
  }

  /** Speak a review question, then open the answer window for it. */
  async function askReview(card: ReviewItem): Promise<void> {
    const myTurn = ++turn;
    // Set before speaking: the user may answer before the question ends.
    pendingReview = { id: card.id, question: card.question, answer: card.answer };
    onTranscript?.("coach", card.question);
    await speak(card.question).catch(() => undefined);
    if (myTurn !== turn || state !== "DRILL") return;
    // T-T5: recognition starts immediately after the question TTS finishes.
    // Timeout (case b): rate the card Again, cancel any quiz and finish.
    armAnswerWindow(myTurn, reviewTimeoutMs, () => {
      rate(card, Rating.Again);
      endQuiz();
      finishTurn();
    });
  }

  /**
   * D8: speak the session review followed by "keep going or new session?",
   * then open an answer window. State is already DRILL when this is called.
   */
  async function startSessionReview(): Promise<void> {
    const myTurn = ++turn;
    // Set before speaking: the learner may answer before the prompt ends.
    pendingSessionPrompt = true;
    const text =
      `${buildSessionReview({ asked: stats.asked, right: stats.right, missed: stats.missed.values() })}` +
      " Keep going, or start a new session?";
    onTranscript?.("coach", text);
    await speak(text).catch(() => undefined);
    if (myTurn !== turn || state !== "DRILL") return;
    armAnswerWindow(myTurn, followUpMs, keepGoing);
  }

  /**
   * D8: continue after the review. Missed cards are quizzed first (max 5);
   * finishTurn() then resumes playback. When the pack has already ended,
   * resume() finds nothing; the content-ended handler then says the end-of-pack line (D25).
   */
  function keepGoing(): void {
    pendingSessionPrompt = false;
    if (packEnded) reviewDone = true;
    if (stats.missed.size > 0 && promptsOn()) {
      quiz = {
        queue: [...stats.missed.values()].map((c) => ({ id: c.id, question: c.question, answer: c.answer })),
        asked: new Set<string>(),
        left: QUIZ_MAX_QUESTIONS,
      };
    }
    finishTurn();
  }

  /** D8: reset session state and restart the content from the beginning. FSRS cards are kept. */
  function newSession(): void {
    pendingSessionPrompt = false;
    stats.asked = 0;
    stats.right = 0;
    stats.missed.clear();
    quiz = null;
    skippedQuizIds.clear();
    packEnded = false;
    reviewDone = false;
    packFinished = false;
    send("drill_done");
    try {
      adapter.drill.onResume?.();
    } catch {
      // App hook failure must not stop playback.
    }
    saveSession();
    void player
      .seek(null)
      .catch(() => undefined)
      .then(() => saveSession());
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
      if (state !== "PAUSED" || slept) return;
      send("resume");
      vad.setActive(true);
      void player.resume();
    },

    skipChunk(): void {
      if (state !== "PLAY") return;
      // pause() cancels the speech (cancelSpeech) and invalidates the pending
      // end / pauseMs wait of the current chunk, so it never fires chunk-ended.
      player.pause();
      player.dropCurrent();
      void player.resume().catch(() => undefined);
    },

    sleep(): void {
      if (state === "IDLE" || slept) return;
      slept = true;
      clearReviewTimer();
      turn++; // stale continuations bail out
      transcript = null;
      pendingReview = null;
      pendingSessionPrompt = false;
      quiz = null;
      player.pause(); // also cancels speech
      asr.abort();
      vad.dispose(); // releases the microphone
      // Force PAUSED from any active state (the state machine only pauses from PLAY).
      state = "PAUSED";
      onStateChange?.(state);
      saveSession();
    },

    rateCard(item: ReviewItem, grade: 1 | 2 | 3 | 4): void {
      reviewStore.upsert(item);
      rate(item, grade);
    },

    get packFinished(): boolean {
      return packFinished;
    },

    newSession(): void {
      // D25: the Start button in the ended state; same effect as saying "new session".
      if (!packFinished || slept) return;
      cancelSpeech?.();
      turn++; // stale continuations bail out
      newSession();
    },

    dispose(): void {
      clearReviewTimer();
      quiz = null;
      packEnded = false;
      reviewDone = false;
      packFinished = false;
      pendingSessionPrompt = false;
      stats.asked = 0;
      stats.right = 0;
      stats.missed.clear();
      turn++;
      send("reset");
      player.dispose();
      vad.dispose();
      asr.abort();
    },
  };

  return controller;
}
