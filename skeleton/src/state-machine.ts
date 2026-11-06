/**
 * state-machine.ts — pure finite-state machine; no I/O.
 * T3 (R3)
 *
 * Transition table derived from design.md:
 *
 * | From    | Event            | To      |
 * |---------|------------------|---------|
 * | IDLE    | load             | PLAY    |
 * | PLAY    | speech_start     | LISTEN  |
 * | PLAY    | pause_requested  | PAUSED  |
 * | PLAY    | review_due       | DRILL   |
 * | LISTEN  | speech_end       | DRILL   |
 * | LISTEN  | silence_timeout  | PLAY    |
 * | DRILL   | drill_done       | PLAY    |
 * | DRILL   | speech_start     | LISTEN  |
 * | PAUSED  | resume           | PLAY    |
 * | ANY     | reset            | IDLE    |
 *
 * All other (state, event) pairs throw IllegalTransitionError.
 */

import type { AppState, SkeletonEvent } from "./types.js";

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

export class IllegalTransitionError extends Error {
  constructor(
    public readonly state: AppState,
    public readonly event: SkeletonEvent,
  ) {
    super(
      `Illegal transition: cannot apply event "${event}" in state "${state}"`,
    );
    this.name = "IllegalTransitionError";
  }
}

// ---------------------------------------------------------------------------
// Transition table
// ---------------------------------------------------------------------------

/**
 * TRANSITIONS[fromState][event] = toState
 *
 * The outer Map key is the current AppState.
 * The inner Map key is the SkeletonEvent.
 * The value is the resulting AppState.
 *
 * The "reset" event is handled specially (ANY → IDLE) before the table lookup.
 */
const TRANSITIONS: ReadonlyMap<
  AppState,
  ReadonlyMap<SkeletonEvent, AppState>
> = new Map<AppState, Map<SkeletonEvent, AppState>>([
  [
    "IDLE",
    new Map<SkeletonEvent, AppState>([["load", "PLAY"]]),
  ],
  [
    "PLAY",
    new Map<SkeletonEvent, AppState>([
      ["speech_start", "LISTEN"],
      ["pause_requested", "PAUSED"],
      ["review_due", "DRILL"],
    ]),
  ],
  [
    "LISTEN",
    new Map<SkeletonEvent, AppState>([
      ["speech_end", "DRILL"],
      ["silence_timeout", "PLAY"],
    ]),
  ],
  [
    "DRILL",
    new Map<SkeletonEvent, AppState>([
      ["drill_done", "PLAY"],
      ["speech_start", "LISTEN"],
    ]),
  ],
  [
    "PAUSED",
    new Map<SkeletonEvent, AppState>([["resume", "PLAY"]]),
  ],
]);

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Given the current state and an incoming event, return the next state.
 *
 * The special "reset" event is accepted from ANY state and always returns IDLE.
 *
 * @throws {IllegalTransitionError} if the (state, event) pair is not in the table.
 */
export function transition(state: AppState, event: SkeletonEvent): AppState {
  // "reset" is valid from every state
  if (event === "reset") {
    return "IDLE";
  }

  const row = TRANSITIONS.get(state);
  if (row !== undefined) {
    const next = row.get(event);
    if (next !== undefined) {
      return next;
    }
  }

  throw new IllegalTransitionError(state, event);
}

/**
 * Returns the set of events that are legal from a given state.
 * Includes "reset" for every state.
 */
export function legalEvents(state: AppState): ReadonlySet<SkeletonEvent> {
  const events: SkeletonEvent[] = ["reset"];
  const row = TRANSITIONS.get(state);
  if (row !== undefined) {
    for (const event of row.keys()) {
      events.push(event);
    }
  }
  return new Set(events);
}

/**
 * Returns all AppState values.
 */
export const ALL_STATES: readonly AppState[] = [
  "IDLE",
  "PLAY",
  "LISTEN",
  "DRILL",
  "PAUSED",
] as const;

/**
 * Returns all SkeletonEvent values.
 */
export const ALL_EVENTS: readonly SkeletonEvent[] = [
  "load",
  "speech_start",
  "pause_requested",
  "speech_end",
  "silence_timeout",
  "drill_done",
  "resume",
  "review_due",
  "reset",
] as const;
