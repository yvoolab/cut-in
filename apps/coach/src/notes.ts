/** Pasted notes → revise pack (C2); pasted questions → interview pack (D13). */
import type { Fact, Pack, Segment } from "./packs.js";

/** Practice language (D21). English is the default and behaves exactly as before. */
export type PracticeLang = "en" | "fr";

const DEF = /^\s*([^:\-–.?!]{2,60}?)\s*(?::|\s[-–]\s)\s*(.+?)\s*$/; // "Term: def" / "Term - def"
const IS = /^\s*(.{2,60}?)\s+(?:is|are)\s+(.+?)[.!]?\s*$/i;            // "X is Y."

/** Generic field names (D19): "Definition: …" is about the current topic, never "What is Definition?". */
const LABEL =
  /^\s*(definition|role|purpose|one[- ]line memory|summary|model answer|suggested answer|answer|example|note|english|french|chinese|français|francais|中文|英文|法文|définition|rôle|mémoire en une phrase|réponse modèle|question additionnelle)\s*(?::|：|\s[-–]\s)\s*(.+?)\s*$/i;
/** "X is Y" subjects that are really sentence starts, not terms. */
const BAD_SUBJECT = /^(?:it|its|this|that|these|those|they|there|if|when|while|because|so)\b/i;
const HEADING = /^\s*(?:\d+[.)]|\d+、)\s+(.{1,60}?)\s*$/;
const CJK = /[\u3400-\u9fff]/;

const unbold = (s: string): string => s.replace(/\*\*/g, "");

/** Topic of a numbered heading line such as `1. RAG` or `2) Fine-tuning` (≤ 60 chars), else null. */
export function headingOf(line: string): string | null {
  const m = HEADING.exec(unbold(line).trim().replace(/^#+\s*/, ""));
  if (m == null) return null;
  const topic = m[1]!.trim();
  if (/[.!?。！？:：]$/.test(topic) || /[:：]/.test(topic)) return null;
  return topic;
}

function labelFact(label: string, text: string, topic: string | null, lang: PracticeLang): Fact | null {
  const a = text.trim().replace(/[.!]$/, "");
  if (topic == null || a.length === 0) return null;
  const key = label.toLowerCase().replace(/-/g, " ");
  if (lang === "fr") {
    // D21: only the French labels make quiz facts; English labels are skipped.
    switch (key) {
      case "définition":
        return { q: `Qu'est-ce que ${topic} ?`, a };
      case "rôle":
        return { q: `À quoi sert ${topic} ?`, a };
      case "mémoire en une phrase":
        return { q: `Résumez ${topic} en une phrase.`, a };
      default:
        return null;
    }
  }
  switch (key) {
    case "definition":
      return { q: `What is ${topic}?`, a };
    case "role":
    case "purpose":
      return { q: `What is ${topic} for?`, a };
    case "one line memory":
    case "summary":
      return { q: `Sum up ${topic} in one line.`, a };
    default:
      return null;
  }
}

/** `topic` is the current numbered heading, used by label lines like "Definition: …". */
export function extractFact(sentence: string, topic: string | null = null, lang: PracticeLang = "en"): Fact | null {
  const lm = LABEL.exec(unbold(sentence));
  if (lm != null) return labelFact(lm[1]!, lm[2]!, topic, lang);
  const d = DEF.exec(sentence);
  const m = d ?? IS.exec(sentence);
  if (m == null) return null;
  const term = m[1]!.trim();
  if (d == null && (BAD_SUBJECT.test(term) || term.split(/\s+/).length > 4)) return null;
  const def = m[2]!.trim().replace(/[.!]$/, "");
  if (def.length === 0) return null;
  return { q: lang === "fr" ? `Qu'est-ce que ${term} ?` : `What is ${term}?`, a: def };
}

/** Split into sentences, keeping "Term: def" lines and heading lines whole. */
function sentences(block: string): string[] {
  return block
    .split(/\n+/)
    .flatMap((line) => (DEF.test(line) || LABEL.test(unbold(line)) || headingOf(line) != null ? [line] : line.split(/(?<=[.!?])\s+/)))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function parseNotes(raw: string, now = Date.now(), lang: PracticeLang = "en"): Pack {
  let topic: string | null = null;
  const segments: Segment[] = raw
    .split(/\n\s*\n/)
    .flatMap((block) => {
      // Up to 2 sentences per spoken segment.
      const ss = sentences(block);
      const out: Segment[] = [];
      for (let i = 0; i < ss.length; i += 2) {
        const part = ss.slice(i, i + 2);
        const facts: Fact[] = [];
        for (const s of part) {
          const h = headingOf(s);
          if (h != null) {
            topic = h;
            continue;
          }
          const f = extractFact(s, topic, lang);
          if (f != null) facts.push(f);
        }
        out.push(facts.length > 0 ? { text: part.join(" "), facts } : { text: part.join(" ") });
      }
      return out;
    });
  return { id: `notes-${now}`, title: "My notes", mode: "revise", segments };
}

/**
 * Each line ending with "?" or the full-width "？" (list markers stripped) becomes one interview question.
 * Numbered topic headings (not containing Chinese characters) add "Explain <topic>." questions (D19/D20)
 * ("Expliquez <topic>." in French mode, D21):
 * always when there are 3 or more, merged with the question lines in document order; as a fallback when
 * there are no question lines at all. `note` says so.
 */
export function parseQuestionsWithNote(
  raw: string,
  now = Date.now(),
  lang: PracticeLang = "en",
): { pack: Pack; note: string | null } {
  const lines = raw.split(/\n+/);
  const topicOf = (l: string): string | null => {
    const t = headingOf(l);
    return t != null && !CJK.test(t) ? t : null; // Chinese headings are usually procedure lists
  };
  const questionOf = (l: string): string | null => {
    const q = l.trim().replace(/^(?:\d+[.)]|[-*•])\s+/, "");
    return /[?？]$/.test(q) && q.length > 1 ? q : null;
  };
  const topicCount = lines.filter((l) => topicOf(l) != null).length;
  const qCount = lines.filter((l) => questionOf(l) != null).length;
  const useTopics = topicCount >= 3 || (qCount === 0 && topicCount > 0);
  // C16: "A: …" right after a real question line starts its answer; non-question, non-heading lines continue it.
  const ANSWER_START = /^\s*(?:A|Answer|R|Réponse)\s*:\s*(.*)$/i;
  const texts: { text: string; answer?: string }[] = [];
  let lastIsQuestion = false;
  let open = false;
  for (const l of lines) {
    const am = ANSWER_START.exec(l);
    // An answer start is tested before the question test, so "A: …?" is an answer, not a new question.
    if (am != null && !open && lastIsQuestion && texts[texts.length - 1]!.answer === undefined) {
      open = true;
      const piece = am[1]!.trim();
      if (piece.length > 0) texts[texts.length - 1]!.answer = piece;
      continue;
    }
    const q = open && am != null ? null : questionOf(l);
    if (q != null) {
      texts.push({ text: q });
      lastIsQuestion = true;
      open = false;
      continue;
    }
    if (open && (am != null || headingOf(l) == null)) {
      const last = texts[texts.length - 1]!;
      const piece = l.trim();
      if (piece.length > 0) last.answer = last.answer === undefined ? piece : `${last.answer} ${piece}`;
      continue;
    }
    open = false;
    if (useTopics) {
      const t = topicOf(l);
      if (t != null) {
        texts.push({ text: lang === "fr" ? `Expliquez ${t}.` : `Explain ${t}.` });
        lastIsQuestion = false;
      }
    }
  }
  let note: string | null = null;
  if (useTopics)
    note =
      qCount === 0
        ? 'No lines ending with a question mark were found, so I made one "Explain …" question per numbered heading.'
        : 'I added one "Explain …" question per numbered heading to your question lines.';
  const segments: Segment[] = texts.map((t) => (t.answer !== undefined ? { text: t.text, answer: t.answer } : { text: t.text }));
  return { pack: { id: `questions-${now}`, title: "My questions", mode: "interview", segments }, note };
}

export function parseQuestions(raw: string, now = Date.now(), lang: PracticeLang = "en"): Pack {
  return parseQuestionsWithNote(raw, now, lang).pack;
}
