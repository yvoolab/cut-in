/** Drill-down thread memory: pure context packing (DD-T5, DD-T33). */

export interface Turn { learner: string; coach: string }

/**
 * Segment text, then the pinned block (when non-empty), then `Learner: … / Coach: …`
 * per turn, oldest first. Only turns are dropped (oldest first, counted in `dropped`).
 * If the head (segment + pinned) alone exceeds `max`, the segment text is sliced and
 * the pinned block stays whole. The text is always ≤ `max`.
 */
export function packContextInfo(
  segmentText: string,
  turns: Turn[],
  max = 2000,
  pinned = "",
): { text: string; dropped: number } {
  const pinnedPart = pinned.length > 0 ? `\n\n${pinned}` : "";
  const render = (ts: Turn[]): string =>
    segmentText + pinnedPart + ts.map((t) => `\n\nLearner: ${t.learner}\nCoach: ${t.coach}`).join("");
  let kept = turns;
  let out = render(kept);
  while (out.length > max && kept.length > 0) {
    kept = kept.slice(1);
    out = render(kept);
  }
  const dropped = turns.length - kept.length;
  if (out.length <= max) return { text: out, dropped };
  // No turns left and the head is still too long.
  const segLen = max - pinnedPart.length;
  const text = segLen >= 0 ? segmentText.slice(0, segLen) + pinnedPart : out.slice(0, max);
  return { text, dropped };
}

/** Same as `packContextInfo(...).text`. */
export function packContext(segmentText: string, turns: Turn[], max = 2000, pinned = ""): string {
  return packContextInfo(segmentText, turns, max, pinned).text;
}
