/** C15 self-test: the learner's own rating is the only thing that reaches the review schedule (FSRS). */
import type { ReviewStore } from "../../../skeleton/src/index.js";

/** The four self-rating buttons, best to worst. */
export type SelfKey = "correct" | "close" | "hint" | "missed";

/**
 * One button per FSRS rating (4 Easy · 3 Good · 2 Hard · 1 Again). The top two follow the grades the
 * rule-based grading already uses (grade.ts: all key words = 4, most = 3); the product owner fixed the
 * bottom two (needed the hint = Hard, nothing came = Again).
 */
export const SELF_RATING: Record<SelfKey, 1 | 2 | 3 | 4> = { correct: 4, close: 3, hint: 2, missed: 1 };

export const SELF_LABEL: Record<SelfKey, string> = {
  correct: "All correct",
  close: "Almost",
  hint: "With the hint",
  missed: "Missed",
};

export const isSelfKey = (v: unknown): v is SelfKey => typeof v === "string" && Object.hasOwn(SELF_RATING, v);

/** Self-rated cards have their own ids, so cards graded by the rules before C15 never mix in. */
export const selfCardId = (packId: string, index: number): string => `${packId}:self:q${index}`;

/** A card due within this time counts as due now, so a question missed near the end still comes back. */
export const LEARN_AHEAD_MS = 20 * 60 * 1000;

/** Question indexes of this pack's self-rated cards that are due (within LEARN_AHEAD_MS), earliest first. */
export function dueSelfSegs(store: ReviewStore, packId: string, now: Date = new Date()): number[] {
  const prefix = selfCardId(packId, 0).slice(0, -1);
  const until = new Date(now.getTime() + LEARN_AHEAD_MS);
  const seen = new Set<string>();
  const out: number[] = [];
  for (let c = store.nextDue(seen, until); c != null; c = store.nextDue(seen, until)) {
    seen.add(c.id);
    if (c.id.startsWith(prefix)) out.push(Number(c.id.slice(prefix.length)));
  }
  return out;
}
