/** Pasted notes → revise pack (C2); pasted questions → interview pack (D13). */
import type { Fact, Pack, Segment } from "./packs.js";

const DEF = /^\s*([^:\-–.?!]{2,60}?)\s*(?::|\s[-–]\s)\s*(.+?)\s*$/; // "Term: def" / "Term - def"
const IS = /^\s*(.{2,60}?)\s+(?:is|are)\s+(.+?)[.!]?\s*$/i;            // "X is Y."

export function extractFact(sentence: string): Fact | null {
  const m = DEF.exec(sentence) ?? IS.exec(sentence);
  if (m == null) return null;
  const term = m[1]!.trim();
  const def = m[2]!.trim().replace(/[.!]$/, "");
  if (def.length === 0) return null;
  return { q: `What is ${term}?`, a: def };
}

/** Split into sentences, keeping "Term: def" lines whole. */
function sentences(block: string): string[] {
  return block
    .split(/\n+/)
    .flatMap((line) => (DEF.test(line) ? [line] : line.split(/(?<=[.!?])\s+/)))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function parseNotes(raw: string, now = Date.now()): Pack {
  const segments: Segment[] = raw
    .split(/\n\s*\n/)
    .flatMap((block) => {
      // Up to 2 sentences per spoken segment.
      const ss = sentences(block);
      const out: Segment[] = [];
      for (let i = 0; i < ss.length; i += 2) {
        const part = ss.slice(i, i + 2);
        const facts = part.map(extractFact).filter((f): f is Fact => f != null);
        out.push(facts.length > 0 ? { text: part.join(" "), facts } : { text: part.join(" ") });
      }
      return out;
    });
  return { id: `notes-${now}`, title: "My notes", mode: "revise", segments };
}

/** Each line ending with "?" (list markers stripped) becomes one interview question. */
export function parseQuestions(raw: string, now = Date.now()): Pack {
  const segments: Segment[] = raw
    .split(/\n+/)
    .map((l) => l.trim().replace(/^(?:\d+[.)]|[-*•])\s+/, ""))
    .filter((l) => l.endsWith("?") && l.length > 1)
    .map((text) => ({ text }));
  return { id: `questions-${now}`, title: "My questions", mode: "interview", segments };
}
