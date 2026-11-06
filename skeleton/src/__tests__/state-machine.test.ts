/**
 * state-machine.test.ts — property-based tests for the skeleton state machine.
 * T4 (R3)
 *
 * Properties tested:
 * 1. Illegal (state, event) pairs ALWAYS throw IllegalTransitionError.
 * 2. Valid random walks reach the expected state deterministically.
 */

import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import {
  transition,
  legalEvents,
  IllegalTransitionError,
  ALL_STATES,
  ALL_EVENTS,
} from "../state-machine.js";
import type { AppState, SkeletonEvent } from "../types.js";

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const arbState = fc.constantFrom<AppState>(...ALL_STATES);
const arbEvent = fc.constantFrom<SkeletonEvent>(...ALL_EVENTS);

/**
 * Build an arbitrary (state, event) pair where the event is NOT legal in that state.
 * We filter out pairs that are valid transitions.
 */
const arbIllegalPair = fc
  .tuple(arbState, arbEvent)
  .filter(([state, event]) => !legalEvents(state).has(event));

/**
 * Build an arbitrary valid walk: starting from a given state, pick a sequence
 * of legal events (1–8 steps) and record the expected final state.
 *
 * Returns { steps: SkeletonEvent[], expectedFinal: AppState }.
 */
const arbValidWalk = arbState.chain((startState) => {
  return fc
    .array(fc.integer({ min: 0, max: 100 }), { minLength: 1, maxLength: 8 })
    .map((seeds) => {
      const steps: SkeletonEvent[] = [];
      let current: AppState = startState;

      for (const seed of seeds) {
        const legal = Array.from(legalEvents(current));
        // legal always has at least "reset", so this is safe
        const event = legal[seed % legal.length] as SkeletonEvent;
        steps.push(event);
        current = transition(current, event);
      }

      return { startState, steps, expectedFinal: current };
    });
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("state-machine — property-based", () => {
  // -------------------------------------------------------------------------
  // Property 1: Illegal transitions always throw
  // -------------------------------------------------------------------------
  it("illegal (state, event) pairs always throw IllegalTransitionError", () => {
    fc.assert(
      fc.property(arbIllegalPair, ([state, event]) => {
        expect(() => transition(state, event)).toThrowError(
          IllegalTransitionError,
        );
      }),
      { numRuns: 1000 },
    );
  });

  // -------------------------------------------------------------------------
  // Property 2: Valid random walks reach the expected state
  // -------------------------------------------------------------------------
  it("valid random walks reach the expected state", () => {
    fc.assert(
      fc.property(arbValidWalk, ({ startState, steps, expectedFinal }) => {
        let state: AppState = startState;
        for (const event of steps) {
          state = transition(state, event);
        }
        expect(state).toBe(expectedFinal);
      }),
      { numRuns: 1000 },
    );
  });

  // -------------------------------------------------------------------------
  // Unit: "reset" is always legal from every state
  // -------------------------------------------------------------------------
  it("reset event always transitions to IDLE from any state", () => {
    fc.assert(
      fc.property(arbState, (state) => {
        expect(transition(state, "reset")).toBe("IDLE");
      }),
    );
  });

  // -------------------------------------------------------------------------
  // Unit: spot-check a few canonical transitions
  // -------------------------------------------------------------------------
  it("IDLE + load → PLAY", () => {
    expect(transition("IDLE", "load")).toBe("PLAY");
  });

  it("PLAY + speech_start → LISTEN", () => {
    expect(transition("PLAY", "speech_start")).toBe("LISTEN");
  });

  it("PLAY + pause_requested → PAUSED", () => {
    expect(transition("PLAY", "pause_requested")).toBe("PAUSED");
  });

  it("LISTEN + speech_end → DRILL", () => {
    expect(transition("LISTEN", "speech_end")).toBe("DRILL");
  });

  it("LISTEN + silence_timeout → PLAY", () => {
    expect(transition("LISTEN", "silence_timeout")).toBe("PLAY");
  });

  it("DRILL + drill_done → PLAY", () => {
    expect(transition("DRILL", "drill_done")).toBe("PLAY");
  });

  it("PAUSED + resume → PLAY", () => {
    expect(transition("PAUSED", "resume")).toBe("PLAY");
  });

  it("PLAY + review_due → DRILL", () => {
    expect(transition("PLAY", "review_due")).toBe("DRILL");
  });

  it("IDLE + speech_start throws IllegalTransitionError", () => {
    expect(() => transition("IDLE", "speech_start")).toThrow(
      IllegalTransitionError,
    );
  });

  it("PAUSED + load throws IllegalTransitionError", () => {
    expect(() => transition("PAUSED", "load")).toThrow(IllegalTransitionError);
  });

  // -------------------------------------------------------------------------
  // Unit: IllegalTransitionError carries state and event
  // -------------------------------------------------------------------------
  it("IllegalTransitionError exposes state and event properties", () => {
    try {
      transition("IDLE", "drill_done");
      expect.fail("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(IllegalTransitionError);
      const e = err as IllegalTransitionError;
      expect(e.state).toBe("IDLE");
      expect(e.event).toBe("drill_done");
    }
  });
});
