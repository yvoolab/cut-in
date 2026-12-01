/** Session note: what the learner asked and missed, carried across sessions (DD-T31, DD-T32). Pure; storage is passed in. */

export interface SessionNote {
  /** Learner's own questions, verbatim, each ≤ 80 chars, last 8, oldest first. */
  asked: string[];
  /** Review-card questions graded wrong, each ≤ 80 chars, last 5, de-duplicated, oldest first. */
  missed: string[];
}

export const MAX_ITEM_CHARS = 80;
export const MAX_ASKED = 8;
export const MAX_MISSED = 5;
export const MAX_RENDER_CHARS = 400;

/**
 * D27/D28: leading filler words (each optionally followed by "," or ".") that are not part of the question.
 * The single definition, used by the question test in drill.ts (D27) and by the spoken recap (D28).
 * No `g` flag, so it is safe to share.
 */
export const LEADING_FILLER = /^(?:(?:wait|ok|okay|so|um|uh|hey|sorry|hmm|and|but)\b[,.]?\s*)+/i;

const cut = (s: string): string => s.trim().slice(0, MAX_ITEM_CHARS);

export function emptyNote(): SessionNote {
  return { asked: [], missed: [] };
}

/** Add the learner's own question (verbatim, trimmed, cut to 80 chars; last 8 kept). */
export function addQuestion(note: SessionNote, utterance: string): SessionNote {
  const q = cut(utterance);
  if (q.length === 0) return note;
  return { asked: [...note.asked, q].slice(-MAX_ASKED), missed: note.missed };
}

/** Add a missed card question (cut to 80 chars; last 5 kept; stored once). */
export function addMissed(note: SessionNote, question: string): SessionNote {
  const q = cut(question);
  if (q.length === 0) return note;
  return { asked: note.asked, missed: [...note.missed.filter((m) => m !== q), q].slice(-MAX_MISSED) };
}

/** Remove a missed card question (it was answered right later). */
export function removeMissed(note: SessionNote, question: string): SessionNote {
  const q = cut(question);
  if (!note.missed.includes(q)) return note;
  return { asked: note.asked, missed: note.missed.filter((m) => m !== q) };
}

const quoted = (items: string[]): string => items.map((s) => `"${s}"`).join(", ");

/**
 * Text pinned into the model context (≤ 400 chars, "" when empty):
 * `Earlier: you asked "…", "…". You missed: "…".`
 * Over the limit, the oldest `asked` entry and the oldest `missed` entry are dropped alternately.
 */
export function renderNote(note: SessionNote): string {
  const asked = [...note.asked];
  const missed = [...note.missed];
  const build = (): string => {
    const parts: string[] = [];
    if (asked.length > 0) parts.push(`Earlier: you asked ${quoted(asked)}.`);
    if (missed.length > 0) parts.push(`You missed: ${quoted(missed)}.`);
    return parts.join(" ");
  };
  let out = build();
  let dropAsked = true;
  while (out.length > MAX_RENDER_CHARS && (asked.length > 0 || missed.length > 0)) {
    if ((dropAsked && asked.length > 0) || missed.length === 0) asked.shift();
    else missed.shift();
    dropAsked = !dropAsked;
    out = build();
  }
  return out;
}

const joinAnd = (items: string[]): string => items.map((s) => `"${s}"`).join(" and ");

/**
 * Spoken recap for the start of the next session; null for an empty note.
 * D28: asked items are read without their leading filler words; an item that is only filler is left out
 * (before the two-item limit is applied). The note itself is not changed.
 */
export function recapText(note: SessionNote): string | null {
  const asked = note.asked
    .map((q) => q.trim().replace(LEADING_FILLER, "").trim())
    .filter((q) => q.length > 0)
    .slice(-2);
  const missed = note.missed.slice(-2);
  const parts: string[] = [];
  if (asked.length > 0) parts.push(`Last time you asked about ${joinAnd(asked)}.`);
  if (missed.length > 0) parts.push(`${asked.length > 0 ? "You" : "Last time you"} missed ${joinAnd(missed)}.`);
  return parts.length > 0 ? parts.join(" ") : null;
}

const cleanList = (v: unknown, max: number, dedupe: boolean): string[] => {
  if (!Array.isArray(v)) return [];
  let out = v.filter((x): x is string => typeof x === "string").map(cut).filter((s) => s.length > 0);
  if (dedupe) out = out.filter((s, i) => out.lastIndexOf(s) === i);
  return out.slice(-max);
};

/** Load the note; missing, malformed or wrongly-shaped data → empty note. Never throws. */
export function loadNote(storage: Storage, key = "note"): SessionNote {
  try {
    const raw = storage.getItem(key);
    if (raw == null) return emptyNote();
    const data = JSON.parse(raw) as unknown;
    if (typeof data !== "object" || data === null) return emptyNote();
    const { asked, missed } = data as { asked?: unknown; missed?: unknown };
    if (!Array.isArray(asked) || !Array.isArray(missed)) return emptyNote();
    return { asked: cleanList(asked, MAX_ASKED, false), missed: cleanList(missed, MAX_MISSED, true) };
  } catch {
    return emptyNote();
  }
}

/** Save the note as JSON; storage failures are ignored. */
export function saveNote(storage: Storage, note: SessionNote, key = "note"): void {
  try {
    storage.setItem(key, JSON.stringify(note));
  } catch {
    // Quota or privacy mode: the note simply is not kept.
  }
}
