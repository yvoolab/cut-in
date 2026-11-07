/** Keyword matching for spoken choices (S3). */
import type { Choice } from "./story.js";

/** Crude English stem: -ing, -ed, -es (after s/x/ch/sh), -s; ≥3 letters kept. */
export function stem(word: string): string {
  const w = word.toLowerCase();
  const cut = (n: number) => (w.length - n >= 3 ? w.slice(0, -n) : w);
  if (w.endsWith("ing")) return cut(3);
  if (w.endsWith("ed")) return cut(2);
  if (/(s|x|ch|sh)es$/.test(w)) return cut(2);
  if (w.endsWith("s") && !w.endsWith("ss")) return cut(1);
  return w;
}

export function toWords(utterance: string): string[] {
  return utterance.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
}

/** First choice with a keyword the child said, or null. */
export function matchChoice(utterance: string, choices: Choice[]): Choice | null {
  const said = new Set(toWords(utterance).map(stem));
  return choices.find((c) => c.keywords.some((k) => said.has(stem(k)))) ?? null;
}
