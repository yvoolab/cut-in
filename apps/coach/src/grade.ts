/** Keyword-recall grading of a spoken answer (C4). */

const STOP = new Set(
  "the a an and or of to in on at for with by is are was were be been it its this that these those you your they them their there from as not but if then than so do does did have has had must can will would should".split(" "),
);

export function words(s: string): string[] {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
}

/** Key words of the expected answer: not stop words; numbers always count. */
export function keyWords(expected: string): string[] {
  const ws = words(expected).filter((w) => !STOP.has(w) && (w.length >= 3 || /\d/.test(w)));
  return [...new Set(ws.length > 0 ? ws : words(expected))];
}

/** 4 Easy if all key words present, 3 Good if at least half, else 1 Again. */
export function gradeAnswer(answer: string, expected: string): 1 | 3 | 4 {
  const keys = keyWords(expected);
  if (keys.length === 0) return 3;
  const said = new Set(words(answer));
  const hit = keys.filter((k) => said.has(k) || [...said].some((w) => w.length >= 4 && (w.startsWith(k) || k.startsWith(w)))).length;
  const ratio = hit / keys.length;
  return ratio >= 0.9 ? 4 : ratio >= 0.5 ? 3 : 1;
}
