/**
 * session-review.ts — pure text for the spoken end-of-session review.
 * DD-T15 (Req D8)
 */

import type { ReviewItem } from "./types.js";

export interface SessionStats {
  /** Number of ratings given this session. */
  asked: number;
  /** Number of those rated Good or Easy. */
  right: number;
  /** Cards whose latest rating this session was wrong. */
  missed: Iterable<ReviewItem>;
}

const MAX_NAMES = 3;
const NAME_WORDS = 8;

/** Spoken name of a card: the first 8 words of its question, without trailing ? ! . : or spaces (D25). */
function cardName(card: ReviewItem): string {
  return card.question
    .trim()
    .split(/\s+/)
    .slice(0, NAME_WORDS)
    .join(" ")
    .replace(/[?!.:\s]+$/, "");
}

/** "You answered 5 questions, 3 right. Missed: A, B, and 2 more." */
export function buildSessionReview(stats: SessionStats): string {
  if (stats.asked <= 0) return "You haven't answered any questions yet.";

  const noun = stats.asked === 1 ? "question" : "questions";
  let text = `You answered ${stats.asked} ${noun}, ${stats.right} right.`;

  const missed = [...stats.missed];
  if (missed.length === 0) return `${text} Nothing missed.`;

  const names = missed.slice(0, MAX_NAMES).map(cardName).join(", ");
  const more = missed.length - MAX_NAMES;
  text += ` Missed: ${names}`;
  if (more > 0) text += `, and ${more} more`;
  return `${text}.`;
}
