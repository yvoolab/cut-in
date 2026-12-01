import { describe, it, expect } from "vitest";
import {
  addMissed,
  addQuestion,
  emptyNote,
  loadNote,
  recapText,
  removeMissed,
  renderNote,
  saveNote,
} from "../note.js";

/** Minimal in-memory Storage. */
function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  } as Storage;
}

describe("note caps and storage of text (DD-T31)", () => {
  it("keeps the last 8 questions, oldest dropped first", () => {
    let n = emptyNote();
    for (let i = 0; i < 10; i++) n = addQuestion(n, `question ${i}`);
    expect(n.asked).toHaveLength(8);
    expect(n.asked[0]).toBe("question 2");
    expect(n.asked[7]).toBe("question 9");
  });

  it("keeps the last 5 missed, oldest dropped first", () => {
    let n = emptyNote();
    for (let i = 0; i < 7; i++) n = addMissed(n, `card ${i}`);
    expect(n.missed).toEqual(["card 2", "card 3", "card 4", "card 5", "card 6"]);
  });

  it("cuts each item to 80 chars", () => {
    expect(addQuestion(emptyNote(), "x".repeat(200)).asked[0]).toHaveLength(80);
    expect(addMissed(emptyNote(), "y".repeat(200)).missed[0]).toHaveLength(80);
  });

  it("stores text verbatim (case and punctuation kept), trimmed", () => {
    expect(addQuestion(emptyNote(), "  What's Rate-Limiting, EXACTLY?  ").asked).toEqual(["What's Rate-Limiting, EXACTLY?"]);
  });

  it("ignores empty input", () => {
    expect(addQuestion(emptyNote(), "   ").asked).toEqual([]);
    expect(addMissed(emptyNote(), "").missed).toEqual([]);
  });

  it("stores a duplicate missed question once and removeMissed removes it", () => {
    let n = addMissed(emptyNote(), "What is TCP?");
    n = addMissed(n, "What is UDP?");
    n = addMissed(n, "What is TCP?");
    expect(n.missed).toEqual(["What is UDP?", "What is TCP?"]);
    n = removeMissed(n, "What is UDP?");
    expect(n.missed).toEqual(["What is TCP?"]);
    expect(removeMissed(n, "never missed").missed).toEqual(["What is TCP?"]);
  });
});

describe("renderNote (DD-T31)", () => {
  it("renders both lists", () => {
    let n = addQuestion(emptyNote(), "what is an API?");
    n = addQuestion(n, "and a rate limit?");
    n = addMissed(n, "What is TCP?");
    expect(renderNote(n)).toBe('Earlier: you asked "what is an API?", "and a rate limit?". You missed: "What is TCP?".');
  });

  it("renders only one list when the other is empty", () => {
    expect(renderNote(addQuestion(emptyNote(), "why?"))).toBe('Earlier: you asked "why?".');
    expect(renderNote(addMissed(emptyNote(), "What is TCP?"))).toBe('You missed: "What is TCP?".');
  });

  it("renders an empty note as an empty string", () => {
    expect(renderNote(emptyNote())).toBe("");
  });

  it("stays within 400 chars with long items, dropping the oldest first", () => {
    let n = emptyNote();
    for (let i = 0; i < 8; i++) n = addQuestion(n, `ask${i} ${"a".repeat(100)}`);
    for (let i = 0; i < 5; i++) n = addMissed(n, `miss${i} ${"b".repeat(100)}`);
    const out = renderNote(n);
    expect(out.length).toBeGreaterThan(0);
    expect(out.length).toBeLessThanOrEqual(400);
    expect(out).not.toContain("ask0");
    expect(out).toContain("ask7");
  });
});

describe("recapText (DD-T31)", () => {
  it("is null for an empty note", () => {
    expect(recapText(emptyNote())).toBeNull();
  });

  it("uses at most the 2 most recent asked and 2 most recent missed", () => {
    let n = emptyNote();
    for (const q of ["q1", "q2", "q3"]) n = addQuestion(n, q);
    for (const m of ["m1", "m2", "m3"]) n = addMissed(n, m);
    expect(recapText(n)).toBe('Last time you asked about "q2" and "q3". You missed "m2" and "m3".');
  });

  it("omits empty clauses", () => {
    expect(recapText(addQuestion(emptyNote(), "what is an API?"))).toBe('Last time you asked about "what is an API?".');
    expect(recapText(addMissed(emptyNote(), "What is TCP?"))).toBe('Last time you missed "What is TCP?".');
  });
});

describe("recapText leaves out leading filler words (D28)", () => {
  it("reads a question without its leading 'wait'", () => {
    const n = addQuestion(emptyNote(), "wait what is the difference between 401 and 403");
    expect(recapText(n)).toBe('Last time you asked about "what is the difference between 401 and 403".');
  });

  it("strips several filler words, with or without , or .", () => {
    expect(recapText(addQuestion(emptyNote(), "okay so why"))).toBe('Last time you asked about "why".');
    expect(recapText(addQuestion(emptyNote(), "Wait. What does 429 mean"))).toBe(
      'Last time you asked about "What does 429 mean".',
    );
    expect(recapText(addQuestion(emptyNote(), "Um, uh, so, how does it work?"))).toBe(
      'Last time you asked about "how does it work?".',
    );
  });

  it("matches at the start only and on whole words", () => {
    expect(recapText(addQuestion(emptyNote(), "what is a so-called proxy and why"))).toBe(
      'Last time you asked about "what is a so-called proxy and why".',
    );
    expect(recapText(addQuestion(emptyNote(), "sorting, how?"))).toBe('Last time you asked about "sorting, how?".');
  });

  it("drops an item that is only filler; with nothing else the recap is null", () => {
    expect(recapText(addQuestion(emptyNote(), "wait"))).toBeNull();
    expect(recapText(addQuestion(emptyNote(), "okay, so."))).toBeNull();
  });

  it("an item that is only filler does not use up one of the two slots", () => {
    let n = emptyNote();
    for (const q of ["why is that", "what is TCP", "wait"]) n = addQuestion(n, q);
    expect(recapText(n)).toBe('Last time you asked about "why is that" and "what is TCP".');
  });

  it("still says what was missed, and the note keeps the full utterance", () => {
    let n = addQuestion(emptyNote(), "wait what is TCP");
    n = addMissed(n, "What does 403 mean?");
    expect(recapText(n)).toBe('Last time you asked about "what is TCP". You missed "What does 403 mean?".');
    expect(n.asked).toEqual(["wait what is TCP"]);
    expect(recapText(addMissed(addQuestion(emptyNote(), "wait"), "What is TCP?"))).toBe(
      'Last time you missed "What is TCP?".',
    );
  });
});

describe("loadNote / saveNote (DD-T32)", () => {
  it("round-trips under the key 'note'", () => {
    const s = memStorage();
    let n = addQuestion(emptyNote(), "why?");
    n = addMissed(n, "What is TCP?");
    saveNote(s, n);
    expect(s.getItem("note")).not.toBeNull();
    expect(loadNote(s)).toEqual(n);
  });

  it("supports a custom key", () => {
    const s = memStorage();
    saveNote(s, addQuestion(emptyNote(), "why?"), "other");
    expect(loadNote(s, "other").asked).toEqual(["why?"]);
    expect(loadNote(s).asked).toEqual([]);
  });

  it("returns an empty note for missing, malformed or wrongly-shaped data", () => {
    const s = memStorage();
    expect(loadNote(s)).toEqual(emptyNote());
    s.setItem("note", "{not json");
    expect(loadNote(s)).toEqual(emptyNote());
    s.setItem("note", '{"asked":"x"}');
    expect(loadNote(s)).toEqual(emptyNote());
    s.setItem("note", "42");
    expect(loadNote(s)).toEqual(emptyNote());
    s.setItem("note", "null");
    expect(loadNote(s)).toEqual(emptyNote());
  });

  it("cleans non-string and over-long entries on load", () => {
    const s = memStorage();
    s.setItem("note", JSON.stringify({ asked: ["ok", 5, null, "z".repeat(300)], missed: ["m", "m", 7] }));
    const n = loadNote(s);
    expect(n.asked).toEqual(["ok", "z".repeat(80)]);
    expect(n.missed).toEqual(["m"]);
  });

  it("saveNote does not throw when setItem throws; loadNote does not throw when getItem throws", () => {
    const bad = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    } as unknown as Storage;
    expect(() => saveNote(bad, addQuestion(emptyNote(), "why?"))).not.toThrow();
    expect(loadNote(bad)).toEqual(emptyNote());
  });
});
