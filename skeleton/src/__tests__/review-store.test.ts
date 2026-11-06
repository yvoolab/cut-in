/**
 * review-store.test.ts — property-based tests for the FSRS review store.
 * T9 (R5)
 *
 * Properties tested:
 * 1. Successive Good ratings produce non-decreasing scheduledDays.
 * 2. card.due >= Date.now() immediately after every rate() call.
 *
 * Uses an in-memory localStorage stub — no jsdom required.
 */

import { describe, it, expect, beforeEach } from "vitest";
import * as fc from "fast-check";
import { ReviewStore, Rating } from "../review-store.js";

// ---------------------------------------------------------------------------
// In-memory localStorage stub (no jsdom)
// ---------------------------------------------------------------------------

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    get length(): number {
      return store.size;
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null;
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let storage: Storage;

beforeEach(() => {
  // Fresh storage before every test to avoid cross-test pollution.
  storage = makeMemoryStorage();
});

function makeStore(): ReviewStore {
  return new ReviewStore(storage);
}

// ---------------------------------------------------------------------------
// Property 1: successive Good ratings produce non-decreasing scheduledDays
// ---------------------------------------------------------------------------

describe("review-store — property-based", () => {
  it("successive Good ratings produce non-decreasing scheduledDays", () => {
    fc.assert(
      fc.property(
        // Generate a sequence of 3–10 Good ratings (all the same, just the count varies).
        fc.integer({ min: 3, max: 10 }),
        (numRatings) => {
          storage = makeMemoryStorage();
          const reviewStore = makeStore();
          const item = { id: "card-good", question: "Q", answer: "A" };
          reviewStore.upsert(item);

          const scheduledDaysSeries: number[] = [];

          for (let i = 0; i < numRatings; i++) {
            reviewStore.rate(item.id, Rating.Good);
            // Load the updated card to inspect scheduledDays.
            const due = reviewStore.nextDue();
            // After a Good rating the card is no longer due right now,
            // so we inspect via a fresh store reading all cards directly.
            // We'll check scheduledDays via a helper that reads storage.
            const raw = storage.getItem("skeleton:fsrs:cards");
            if (raw == null) throw new Error("No cards in storage");
            const parsed = JSON.parse(raw) as Record<
              string,
              { scheduled_days: number }
            >;
            const entry = parsed[item.id];
            if (entry == null) throw new Error("Card missing from storage");
            scheduledDaysSeries.push(entry.scheduled_days);
          }

          // Verify non-decreasing
          for (let i = 1; i < scheduledDaysSeries.length; i++) {
            const prev = scheduledDaysSeries[i - 1]!;
            const curr = scheduledDaysSeries[i]!;
            expect(curr).toBeGreaterThanOrEqual(prev);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Property 2: due >= now immediately after every rate() call
  // -------------------------------------------------------------------------

  it("card.due >= Date.now() immediately after every rate() call", () => {
    fc.assert(
      fc.property(
        // Pick a random rating from the four non-Manual ratings.
        fc.constantFrom(Rating.Again, Rating.Hard, Rating.Good, Rating.Easy),
        (rating) => {
          storage = makeMemoryStorage();
          const reviewStore = makeStore();
          const item = {
            id: "card-due",
            question: "What is 2+2?",
            answer: "4",
          };
          reviewStore.upsert(item);

          const before = Date.now();
          reviewStore.rate(item.id, rating);
          const afterMs = Date.now();

          // Read the updated due date directly from storage.
          const raw = storage.getItem("skeleton:fsrs:cards");
          if (raw == null) throw new Error("No cards in storage");
          const parsed = JSON.parse(raw) as Record<string, { due: string }>;
          const entry = parsed[item.id];
          if (entry == null) throw new Error("Card missing from storage");
          const dueMs = new Date(entry.due).getTime();

          // The due date must be >= before (i.e. not in the past).
          // We use before because Date.now() advances; due could equal before.
          expect(dueMs).toBeGreaterThanOrEqual(before);
          void afterMs; // referenced to avoid lint warning
        },
      ),
      { numRuns: 400 },
    );
  });

  // -------------------------------------------------------------------------
  // Unit: upsert is idempotent
  // -------------------------------------------------------------------------

  it("upsert is a no-op when the card already exists", () => {
    const reviewStore = makeStore();
    const item = { id: "dup", question: "Q", answer: "A" };
    reviewStore.upsert(item);

    const raw1 = storage.getItem("skeleton:fsrs:cards")!;
    reviewStore.upsert(item); // second call — must not overwrite
    const raw2 = storage.getItem("skeleton:fsrs:cards")!;

    expect(raw1).toBe(raw2);
  });

  // -------------------------------------------------------------------------
  // Unit: nextDue returns null when no card is due
  // -------------------------------------------------------------------------

  it("nextDue returns null when no card is due", () => {
    const reviewStore = makeStore();
    const item = { id: "future", question: "Q", answer: "A" };
    reviewStore.upsert(item);

    // Rate Good — card is now scheduled days in the future.
    reviewStore.rate(item.id, Rating.Good);

    expect(reviewStore.nextDue()).toBeNull();
  });

  // -------------------------------------------------------------------------
  // Unit: nextDue returns the card immediately after upsert (new card is due now)
  // -------------------------------------------------------------------------

  it("nextDue returns a card immediately after upsert", () => {
    const reviewStore = makeStore();
    const item = { id: "new-card", question: "What?", answer: "This." };
    reviewStore.upsert(item);

    const due = reviewStore.nextDue();
    expect(due).not.toBeNull();
    expect(due!.id).toBe("new-card");
    expect(due!.question).toBe("What?");
    expect(due!.answer).toBe("This.");
  });

  // -------------------------------------------------------------------------
  // Unit: rate throws for unknown id
  // -------------------------------------------------------------------------

  it("rate throws for an unknown card id", () => {
    const reviewStore = makeStore();
    expect(() => reviewStore.rate("no-such-id", Rating.Good)).toThrow(
      /card not found/i,
    );
  });
});
