import { describe, it, expect } from "vitest";
import { extractFact, parseNotes, parseQuestions, parseQuestionsWithNote } from "../notes.js";

const facts = (raw: string, lang?: "en" | "fr") => parseNotes(raw, 1, lang).segments.flatMap((s) => s.facts ?? []);

describe("practice language (D21): notes", () => {
  const raw = "1. RAG\nDéfinition: un moteur\nRôle: aider\nMémoire en une phrase: court\nDefinition: english\nPurpose: p\nSummary: s\n";

  it("French mode maps the French labels and skips the English ones", () => {
    expect(facts(raw, "fr")).toEqual([
      { q: "Qu'est-ce que RAG ?", a: "un moteur" },
      { q: "À quoi sert RAG ?", a: "aider" },
      { q: "Résumez RAG en une phrase.", a: "court" },
    ]);
  });

  it("English mode (default) is unchanged: English labels map, French labels are skipped", () => {
    const en = facts(raw);
    expect(en).toEqual([
      { q: "What is RAG?", a: "english" },
      { q: "What is RAG for?", a: "p" },
      { q: "Sum up RAG in one line.", a: "s" },
    ]);
    expect(facts(raw, "en")).toEqual(en);
  });

  it("French labels need a topic heading", () => {
    expect(extractFact("Définition: x", null, "fr")).toBeNull();
    expect(extractFact("Définition: x", "X", "fr")).toEqual({ q: "Qu'est-ce que X ?", a: "x" });
  });

  it("'Term: def' lines get the French question in French mode", () => {
    expect(extractFact("TCP: reliable", null, "fr")).toEqual({ q: "Qu'est-ce que TCP ?", a: "reliable" });
    expect(extractFact("TCP: reliable")).toEqual({ q: "What is TCP?", a: "reliable" });
  });
});

describe("practice language (D21): questions", () => {
  it("uses 'Expliquez <topic>.' in French mode and 'Explain <topic>.' otherwise", () => {
    const raw = "1. RAG\n2. Fine-tuning\n3. Agents\n";
    expect(parseQuestions(raw, 1, "fr").segments.map((s) => s.text)).toEqual([
      "Expliquez RAG.",
      "Expliquez Fine-tuning.",
      "Expliquez Agents.",
    ]);
    expect(parseQuestions(raw, 1).segments.map((s) => s.text)).toEqual(["Explain RAG.", "Explain Fine-tuning.", "Explain Agents."]);
  });

  it("question lines are kept as written in either language", () => {
    const r = parseQuestionsWithNote("Qu'est-ce que RAG ?\n", 1, "fr");
    expect(r.pack.segments.map((s) => s.text)).toEqual(["Qu'est-ce que RAG ?"]);
    expect(r.note).toBeNull();
  });
});
