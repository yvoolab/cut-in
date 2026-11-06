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

/** An opaque chunk of audio: either a URL string or an AudioBuffer. */
export type AudioChunk = string | AudioBuffer;

/**
 * App-supplied content source.
 * The skeleton streams chunks from here; the app decides what to play.
 */
export interface ContentSource {
  /** Return the next audio chunk, or null when the source is exhausted. */
  next(): Promise<AudioChunk | null>;
  /** Seek to a previously snapshotted position. */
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
}

/**
 * App-supplied drill handler.
 * Receives the user's utterance and returns a spoken response + review items.
 */
export interface DrillHandler {
  handle(utterance: string): Promise<DrillResult>;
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
  /** Tear down all resources. */
  dispose(): void;
}
