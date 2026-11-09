/** Drill-down thread memory: pure context packing (DD-T5). */

export interface Turn { learner: string; coach: string }

/**
 * Segment text followed by `Learner: … / Coach: …` per turn, oldest first.
 * Drops the oldest turns until it fits `max`; slices the segment text only
 * when no turns remain. The result is always ≤ `max`.
 */
export function packContext(segmentText: string, turns: Turn[], max = 2000): string {
  const render = (ts: Turn[]): string =>
    segmentText + ts.map((t) => `\n\nLearner: ${t.learner}\nCoach: ${t.coach}`).join("");
  let kept = turns;
  let out = render(kept);
  while (out.length > max && kept.length > 0) {
    kept = kept.slice(1);
    out = render(kept);
  }
  return out.length > max ? out.slice(0, max) : out;
}
