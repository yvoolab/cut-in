/**
 * review-store.ts — FSRS-backed review store.
 * T8 (R5)
 *
 * Stores Card records in localStorage under key "skeleton:fsrs:cards".
 * Each card is keyed by ReviewItem.id.
 *
 * API:
 *   upsert(item)       — create card if new; no-op if id already exists.
 *   nextDue(exclude?)  — return Card with earliest due ≤ now, or null.
 *   rate(id, rating)   — apply FSRS rating and persist updated card.
 */

import { fsrs, createEmptyCard, Rating } from "ts-fsrs";
import type { Card, Grade } from "ts-fsrs";
import type { ReviewItem } from "./types.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STORAGE_KEY = "skeleton:fsrs:cards";

// Re-export Rating so callers don't need a direct ts-fsrs import.
export { Rating };
export type { Card, Grade };

// ---------------------------------------------------------------------------
// Serialisation helpers
// ---------------------------------------------------------------------------

/**
 * A serialised card stores Date fields as ISO strings so they survive
 * JSON round-trips through localStorage.
 */
interface StoredCard {
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number; // State enum value
  last_review?: string | undefined;
  question: string;
  answer: string;
}

function cardToStored(card: Card, question: string, answer: string): StoredCard {
  const stored: StoredCard = {
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsed_days: card.elapsed_days,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    question,
    answer,
  };
  if (card.last_review !== undefined) {
    stored.last_review = card.last_review.toISOString();
  }
  return stored;
}

function storedToCard(s: StoredCard): Card {
  const card: Card = {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsed_days,
    scheduled_days: s.scheduled_days,
    learning_steps: s.learning_steps,
    reps: s.reps,
    lapses: s.lapses,
    state: s.state,
  };
  if (s.last_review !== undefined) {
    card.last_review = new Date(s.last_review);
  }
  return card;
}

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

function loadAll(storage: Storage): Map<string, StoredCard> {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw == null) return new Map();
  try {
    const obj = JSON.parse(raw) as Record<string, StoredCard>;
    return new Map(Object.entries(obj));
  } catch {
    return new Map();
  }
}

function saveAll(storage: Storage, map: Map<string, StoredCard>): void {
  const obj: Record<string, StoredCard> = {};
  for (const [id, card] of map) {
    obj[id] = card;
  }
  storage.setItem(STORAGE_KEY, JSON.stringify(obj));
}

// ---------------------------------------------------------------------------
// ReviewStore class
// ---------------------------------------------------------------------------

export class ReviewStore {
  private readonly _fsrs = fsrs();
  private readonly _storage: Storage;

  /**
   * @param storage - Defaults to globalThis.localStorage. Accepts any Storage
   *   implementation (e.g. an in-memory stub for tests).
   */
  constructor(storage?: Storage) {
    // Use provided storage or fall back to globalThis.localStorage.
    // This allows tests to pass an in-memory stub.
    this._storage = storage ?? (globalThis as unknown as { localStorage: Storage }).localStorage;
  }

  /**
   * Create a card for the given item if it doesn't exist yet.
   * No-op if a card for item.id already exists.
   */
  upsert(item: ReviewItem): void {
    const map = loadAll(this._storage);
    if (map.has(item.id)) return;

    const card = createEmptyCard(new Date());
    map.set(item.id, cardToStored(card, item.question, item.answer));
    saveAll(this._storage, map);
  }

  /**
   * Return the Card with the earliest due date that is ≤ now, or null.
   * Cards whose id is in `exclude` are skipped.
   * `now` defaults to the current time; a later time also returns cards that fall due before it.
   */
  nextDue(exclude?: ReadonlySet<string>, now: Date = new Date()): (Card & { id: string; question: string; answer: string }) | null {
    const map = loadAll(this._storage);
    let best: { id: string; stored: StoredCard } | null = null;

    for (const [id, stored] of map) {
      if (exclude?.has(id) === true) continue;
      const due = new Date(stored.due);
      if (due > now) continue;
      if (best == null || new Date(stored.due) < new Date(best.stored.due)) {
        best = { id, stored };
      }
    }

    if (best == null) return null;
    return {
      ...storedToCard(best.stored),
      id: best.id,
      question: best.stored.question,
      answer: best.stored.answer,
    };
  }

  /**
   * Apply an FSRS rating to the card identified by id, then persist.
   * rating should be one of Rating.Again | Rating.Hard | Rating.Good | Rating.Easy.
   *
   * @throws {Error} if id is not found.
   */
  rate(id: string, rating: Rating): void {
    const map = loadAll(this._storage);
    const stored = map.get(id);
    if (stored == null) {
      throw new Error(`ReviewStore: card not found for id "${id}"`);
    }

    const card = storedToCard(stored);
    const now = new Date();
    const result = this._fsrs.next(card, now, rating as Grade);
    map.set(id, cardToStored(result.card, stored.question, stored.answer));
    saveAll(this._storage, map);
  }
}
