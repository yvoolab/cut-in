/**
 * types.ts — shared TypeScript interfaces only; no runtime code.
 * T2 (R3, R5, R6)
 */

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

/** All valid states of the skeleton state machine. */
export type AppState = "IDLE" | "PLAY" | "LISTEN" | "DRILL" | "PAUSED";

/** All valid events the state machine can receive. */
export type SkeletonEvent =
  | "load"
  | "speech_start"
  | "pause_requested"
  | "speech_end"
  | "silence_timeout"
  | "drill_done"
  | "resume"
  | "review_due"
  | "reset";

// ---------------------------------------------------------------------------
// Content & drill — app-supplied adapters (R6)
// ---------------------------------------------------------------------------

/** Text to be read aloud with the injected TTS (e.g. the user's own notes). */
export interface TextChunk {
  text: string;
  /** Silence to wait after speaking before the chunk counts as ended. */
  pauseMs?: number;
}

/** A chunk of content: an audio URL, a decoded AudioBuffer, or text for TTS. */
export type AudioChunk = string | AudioBuffer | TextChunk;

/**
 * App-supplied content source.
 * The skeleton streams chunks from here; the app decides what to play.
 */
export interface ContentSource {
  /** Return the next audio chunk, or null when the source is exhausted. */
  next(): Promise<AudioChunk | null>;
  /**
   * Seek to a previously snapshotted position. `null` means "from the
   * beginning" (used when the learner starts a new session).
   */
  seek(position: unknown): Promise<void>;
  /** Return an opaque, JSON-serialisable snapshot of the current position. */
  snapshot(): unknown;
}

/** The result returned by a drill handler. */
export interface DrillResult {
  /** Text that the skeleton will speak via TTS. */
  responseText: string;
  /** Zero or more review items to upsert into the review store. */
  reviewItems?: ReviewItem[];
  /**
   * When the turn answered a review prompt: FSRS grade for that card
   * (1 Again · 2 Hard · 3 Good · 4 Easy). Defaults to 3.
   */
  grade?: 1 | 2 | 3 | 4;
  /**
   * The handler moved the content source (e.g. a story branch). The
   * interrupted chunk is dropped instead of replayed.
   */
  contentChanged?: boolean;
  /**
   * Keep listening for a follow-up after responseText instead of resuming
   * playback. (drill-down D1)
   */
  holdForFollowUp?: boolean;
  /**
   * Quiz now: after responseText, ask these cards one per turn (upserted
   * first), then any other due cards, then resume. (drill-down D4)
   */
  quizNow?: ReviewItem[];
  /**
   * Session review (only honoured when `sessionReview` is on). (drill-down D8)
   *  - "end":  speak the session review now.
   *  - "keep" / "new": the learner's answer to "keep going or new session?".
   */
  sessionAction?: "end" | "keep" | "new";
}

/** Extra context for a drill turn. */
export interface DrillContext {
  /** Set when the user is answering a due review prompt. */
  review?: ReviewItem;
  /** Set while the "keep going or start a new session?" question is open. */
  sessionPrompt?: boolean;
}

/**
 * App-supplied drill handler.
 * Receives the user's utterance and returns a spoken response + review items.
 */
export interface DrillHandler {
  handle(utterance: string, context?: DrillContext): Promise<DrillResult>;
  /**
   * Called once when playback resumes after a drill turn, thread or quiz.
   * (drill-down D2)
   */
  onResume?(): void;
}

/** A single flashcard-style item managed by the review store. */
export interface ReviewItem {
  id: string;
  question: string;
  answer: string;
}

// ---------------------------------------------------------------------------
// AppAdapter — the surface an app must implement (R6)
// ---------------------------------------------------------------------------

export interface AppAdapter {
  content: ContentSource;
  drill: DrillHandler;
}

// ---------------------------------------------------------------------------
// SkeletonController — returned by createSkeleton() (R6)
// ---------------------------------------------------------------------------

export interface SkeletonController {
  /** Load a content source and begin playing. Transitions IDLE → PLAY. */
  start(): Promise<void>;
  /** Pause playback. Transitions PLAY → PAUSED. */
  pause(): void;
  /** Resume from PAUSED → PLAY. */
  resume(): void;
  /**
   * Only in PLAY: stop the chunk being spoken (or the wait after it), drop it
   * and play the next chunk from the content source. No-op in other states.
   */
  skipChunk(): void;
  /**
   * Stop from any active state: cancel speech and recognition, release the
   * microphone and go to PAUSED. Not resumable; start a new skeleton. (D10)
   */
  sleep(): void;
  /**
   * Record a rating the app collected itself (for example a self-rating button): the card is
   * created when new, rated in the review store and counted in the session review.
   * Grade: 1 Again · 2 Hard · 3 Good · 4 Easy.
   */
  rateCard(item: ReviewItem, grade: 1 | 2 | 3 | 4): void;
  /**
   * True once the coach has said that the pack is over (after "keep going" with nothing left to
   * quiz or play). Cleared by a new session. Read-only. (D25)
   */
  readonly packFinished: boolean;
  /** Same effect as the learner saying "new session". Only acts while `packFinished`. (D25) */
  newSession(): void;
  /** Tear down all resources. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Injectable browser-API interfaces (for testability in Node — T5, T6, T7, T11)
// ---------------------------------------------------------------------------

/**
 * Minimal AudioContext surface used by the audio player.
 * Production: pass `new AudioContext()`.
 * Tests: pass a stub.
 */
export interface IAudioContext {
  readonly state: AudioContextState;
  decodeAudioData(arrayBuffer: ArrayBuffer): Promise<AudioBuffer>;
  createBufferSource(): IAudioBufferSourceNode;
  resume(): Promise<void>;
  close(): Promise<void>;
}

/** Minimal AudioBufferSourceNode surface. */
export interface IAudioBufferSourceNode {
  buffer: AudioBuffer | null;
  connect(destination: IAudioNode): void;
  start(when?: number): void;
  stop(when?: number): void;
  addEventListener(type: "ended", listener: () => void): void;
  removeEventListener(type: "ended", listener: () => void): void;
}

/** Minimal AudioNode (just the destination marker). */
export interface IAudioNode {
  connect(destination: IAudioNode): void;
}

/**
 * Minimal AnalyserNode surface used by the VAD.
 */
export interface IAnalyserNode extends IAudioNode {
  fftSize: number;
  readonly frequencyBinCount: number;
  getByteTimeDomainData(array: Uint8Array): void;
  connect(destination: IAudioNode): void;
}

/**
 * Full audio context used by VAD (needs createAnalyser + createMediaStreamSource).
 */
export interface IVADAudioContext extends IAudioContext {
  readonly destination: IAudioNode;
  createAnalyser(): IAnalyserNode;
  createMediaStreamSource(stream: IMediaStream): IAudioNode;
}

/** Minimal MediaStream surface. */
export interface IMediaStream {
  getTracks(): Array<{ stop(): void }>;
}

/**
 * getUserMedia function injectable interface.
 * Production: `(constraints) => navigator.mediaDevices.getUserMedia(constraints)`
 */
export type GetUserMediaFn = (constraints: { audio: boolean }) => Promise<IMediaStream>;

/**
 * SpeechRecognition instance interface (Web Speech API subset).
 */
export interface ISpeechRecognition extends EventTarget {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
}

/** SpeechRecognitionEvent result item. */
export interface ISpeechRecognitionResult {
  readonly transcript: string;
  readonly confidence: number;
}

/** SpeechRecognitionResultList entry. */
export interface ISpeechRecognitionResultList {
  readonly length: number;
  item(index: number): { item(altIndex: number): ISpeechRecognitionResult; isFinal: boolean };
}

/** SpeechRecognitionEvent (subset). */
export interface ISpeechRecognitionEvent extends Event {
  readonly results: ISpeechRecognitionResultList;
  readonly resultIndex: number;
}

/**
 * Factory that creates a SpeechRecognition instance.
 * Production: `() => new window.SpeechRecognition()` (or webkitSpeechRecognition).
 */
export type SpeechRecognitionFactory = () => ISpeechRecognition;

/**
 * TTS speak function injectable interface.
 * Production: `(text) => { const u = new SpeechSynthesisUtterance(text); speechSynthesis.speak(u); return new Promise(...) }`
 */
export type SpeakFn = (text: string) => Promise<void>;
