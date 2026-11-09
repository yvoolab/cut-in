/**
 * index.ts — public package entry point.
 * T14 (R6)
 *
 * Re-exports the factory, all controller/adapter types, and the injectable
 * browser-API interfaces (so apps can type their wiring code).
 */

// ---- Orchestrator ----
export { createSkeleton } from "./skeleton.js";
export type { SkeletonOptions } from "./skeleton.js";

// ---- Core types ----
export type {
  AppState,
  SkeletonEvent,
  AudioChunk,
  TextChunk,
  ContentSource,
  DrillHandler,
  DrillResult,
  DrillContext,
  ReviewItem,
  AppAdapter,
  SkeletonController,
} from "./types.js";

// ---- Injectable browser-API interfaces ----
export type {
  IAudioContext,
  IAudioBufferSourceNode,
  IAudioNode,
  IAnalyserNode,
  IVADAudioContext,
  IMediaStream,
  GetUserMediaFn,
  ISpeechRecognition,
  ISpeechRecognitionResult,
  ISpeechRecognitionResultList,
  ISpeechRecognitionEvent,
  SpeechRecognitionFactory,
  SpeakFn,
} from "./types.js";

// ---- Audio player ----
export { AudioPlayer } from "./audio-player.js";
export type { AudioPlayerOptions } from "./audio-player.js";

// ---- VAD ----
export { VAD, computeRMS } from "./vad.js";
export type { VADOptions } from "./vad.js";

// ---- ASR ----
export { ASR } from "./asr.js";
export type { ASROptions, AudioFrames } from "./asr.js";

// ---- State machine ----
export {
  transition,
  legalEvents,
  IllegalTransitionError,
  ALL_STATES,
  ALL_EVENTS,
} from "./state-machine.js";

// ---- Session store ----
export { SessionStore } from "./session-store.js";
export type { Snapshot } from "./session-store.js";

// ---- Review store ----
export { ReviewStore, Rating } from "./review-store.js";
export type { Card, Grade } from "./review-store.js";

// ---- Session review ----
export { buildSessionReview } from "./session-review.js";
export type { SessionStats } from "./session-review.js";
