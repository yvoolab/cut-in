import { describe, it, expect } from "vitest";
import { documentXmlToText } from "../docx.js";
import { extractFact, headingOf, parseNotes, parseQuestions, parseQuestionsWithNote } from "../notes.js";
import { pickSpeechLang } from "../lang.js";

const facts = (raw: string) => parseNotes(raw).segments.flatMap((s) => s.facts ?? []);

describe("DOCX soft breaks (D19)", () => {
  it("turns <w:br/> and <w:cr/> into line breaks and <w:tab/> into a space", () => {
    const xml =
      "<w:p><w:r><w:t>One</w:t><w:br/><w:t>Two</w:t><w:cr/><w:t>Three</w:t><w:tab/><w:t>Four</w:t></w:r></w:p>";
    expect(documentXmlToText(xml)).toBe("One\nTwo\nThree Four");
  });
  it("handles <w:br> with attributes and keeps paragraphs as lines", () => {
    const xml = '<w:p><w:t>A</w:t><w:br w:type="textWrapping"/><w:t>B</w:t></w:p><w:p><w:t>C</w:t></w:p>';
    expect(documentXmlToText(xml)).toBe("A\nB\nC");
  });
  it("ignores tab-stop definitions in paragraph properties", () => {
    const xml = '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:t>a</w:t><w:t>b</w:t></w:p>';
    expect(documentXmlToText(xml)).toBe("ab");
  });
  it("a paragraph full of soft breaks yields many lines, not one", () => {
    const runs = Array.from({ length: 50 }, (_, i) => `<w:t>line ${i}</w:t>`).join("<w:br/>");
    expect(documentXmlToText(`<w:p>${runs}</w:p>`).split("\n")).toHaveLength(50);
  });
});

describe("headings and label lines (D19)", () => {
  it("detects numbered headings of at most 60 chars", () => {
    expect(headingOf("1. RAG")).toBe("RAG");
    expect(headingOf("2) Fine-tuning")).toBe("Fine-tuning");
    expect(headingOf("3. " + "x".repeat(61))).toBeNull();
    expect(headingOf("1. Use caching.")).toBeNull();
    expect(headingOf("1. Why this role?")).toBeNull();
    expect(headingOf("Definition: x")).toBeNull();
  });

  it("Definition / Role / One-line memory use the current topic", () => {
    const raw = [
      "1. RAG",
      "Definition: Retrieval-augmented generation adds documents to the prompt.",
      "Role: Gives the model fresh facts.",
      "One-line memory: Look it up, then answer.",
      "Example: A support bot reading the manual.",
    ].join("\n");
    expect(facts(raw)).toEqual([
      { q: "What is RAG?", a: "Retrieval-augmented generation adds documents to the prompt" },
      { q: "What is RAG for?", a: "Gives the model fresh facts" },
      { q: "Sum up RAG in one line.", a: "Look it up, then answer" },
    ]);
  });

  it("labels are case-insensitive, Purpose and Summary map like Role and One-line memory", () => {
    expect(extractFact("DEFINITION: a thing", "X")).toEqual({ q: "What is X?", a: "a thing" });
    expect(extractFact("purpose: to help", "X")).toEqual({ q: "What is X for?", a: "to help" });
    expect(extractFact("Summary: short", "X")).toEqual({ q: "Sum up X in one line.", a: "short" });
  });

  it("other labels give no fact, and without a heading nothing is made", () => {
    expect(extractFact("Example: a bot", "X")).toBeNull();
    expect(extractFact("Note: careful", "X")).toBeNull();
    expect(extractFact("Model answer: it depends", "X")).toBeNull();
    expect(extractFact("Definition: a thing")).toBeNull();
    expect(facts("Definition: a thing\nRole: a job")).toEqual([]);
  });

  it("'Suggested answer' and 'Answer' labels give no fact, not 'What is Suggested answer?'", () => {
    expect(extractFact("Suggested answer: it depends", "X")).toBeNull();
    expect(extractFact("Answer: it depends", "X")).toBeNull();
    expect(facts("1. RAG\nSuggested answer: Use retrieval.\nAnswer: Cache it.\nDefinition: z")).toEqual([
      { q: "What is RAG?", a: "z" },
    ]);
  });

  it("the topic follows the latest heading", () => {
    const raw = "1. RAG\nDefinition: a\n\n2) Fine-tuning\nDefinition: b";
    expect(facts(raw).map((f) => f.q)).toEqual(["What is RAG?", "What is Fine-tuning?"]);
  });

  it("language sub-blocks of a trilingual glossary never become 'What is English?'", () => {
    const raw = [
      "1. RAG",
      "中文",
      "English: Retrieval-augmented generation",
      "Français: Génération augmentée par récupération",
      "Definition: It is a way to add documents to the prompt.",
    ].join("\n");
    const qs = facts(raw).map((f) => f.q);
    expect(qs).toEqual(["What is RAG?"]);
  });
});

describe("bad 'X is Y' subjects (D19)", () => {
  it("skips pronoun and conjunction subjects", () => {
    for (const s of [
      "It is a way to cache results.",
      "Its purpose is speed.",
      "This is fine.",
      "That is why it works.",
      "These are examples.",
      "Those are rare.",
      "They are slow.",
      "There are many options.",
      "If the main problem is latency, use caching.",
      "When the cache is cold, it is slow.",
      "While the job is running, wait.",
      "Because the key is missing, it fails.",
      "So the answer is no.",
    ])
      expect(extractFact(s), s).toBeNull();
  });
  it("skips subjects longer than 4 words, keeps normal terms", () => {
    expect(extractFact("The very quick brown fox is fast.")).toBeNull();
    expect(extractFact("Caching is storing results for reuse.")).toEqual({
      q: "What is Caching?",
      a: "storing results for reuse",
    });
    expect(extractFact("Time to live is how long a value stays.")).toEqual({
      q: "What is Time to live?",
      a: "how long a value stays",
    });
  });
});

describe("interview questions (D19)", () => {
  it("counts lines ending with the full-width question mark", () => {
    const p = parseQuestions("1. 你是谁？\nWhat is RAG?\nnot a question\n");
    expect(p.segments.map((s) => s.text)).toEqual(["你是谁？", "What is RAG?"]);
  });

  it("falls back to one 'Explain <topic>.' per numbered heading, with a note", () => {
    const raw = "1. RAG\nDefinition: x\n2) Fine-tuning\nRole: y\n";
    const r = parseQuestionsWithNote(raw);
    expect(r.pack.mode).toBe("interview");
    expect(r.pack.segments.map((s) => s.text)).toEqual(["Explain RAG.", "Explain Fine-tuning."]);
    expect(r.note).toMatch(/question mark/i);
    expect(parseQuestions(raw).segments).toHaveLength(2);
  });

  it("no fallback and no note when question lines exist", () => {
    const r = parseQuestionsWithNote("1. RAG\nWhy RAG?\n");
    expect(r.pack.segments.map((s) => s.text)).toEqual(["Why RAG?"]);
    expect(r.note).toBeNull();
  });

  it("no questions and no headings → empty pack, no note", () => {
    const r = parseQuestionsWithNote("just notes.\nmore.");
    expect(r.pack.segments).toEqual([]);
    expect(r.note).toBeNull();
  });
});

describe("re-check amendments (D19)", () => {
  it("French field labels give no fact", () => {
    for (const s of [
      "Définition: Une méthode",
      "Rôle: Aider",
      "Mémoire en une phrase: Cherche puis réponds",
      "Réponse modèle: Ça dépend",
      "Question additionnelle: Pourquoi",
    ])
      expect(extractFact(s, "RAG"), s).toBeNull();
    expect(facts("1. RAG\nDéfinition: x\nRôle: y\nDefinition: z")).toEqual([{ q: "What is RAG?", a: "z" }]);
  });

  it("3+ numbered headings always add Explain questions, merged in document order", () => {
    const raw = "1. RAG\nWhy RAG?\n2. Caching\n3) Fine-tuning\nWhat is a token?\n";
    const r = parseQuestionsWithNote(raw);
    expect(r.pack.segments.map((s) => s.text)).toEqual([
      "Explain RAG.",
      "Why RAG?",
      "Explain Caching.",
      "Explain Fine-tuning.",
      "What is a token?",
    ]);
    expect(r.note).toMatch(/Explain/);
  });

  it("fewer than 3 headings with question lines add nothing", () => {
    const r = parseQuestionsWithNote("1. RAG\n2. Caching\nWhy RAG?\n");
    expect(r.pack.segments.map((s) => s.text)).toEqual(["Why RAG?"]);
    expect(r.note).toBeNull();
  });

  it("headings with Chinese characters are not topics", () => {
    const r = parseQuestionsWithNote("1. 步骤一\n2. 步骤二\n3. 步骤三\n4. RAG\nWhy RAG?\n");
    expect(r.pack.segments.map((s) => s.text)).toEqual(["Why RAG?"]);
    expect(parseQuestionsWithNote("1. 步骤一\n2. 步骤二\n3. 步骤三\n").pack.segments).toEqual([]);
  });
});

describe("end to end: DOCX with soft breaks → notes", () => {
  it("one paragraph of soft-broken lines still gives clean facts and no nonsense", () => {
    const lines = [
      "1. RAG",
      "Definition: Retrieval-augmented generation adds documents to the prompt.",
      "It is a common pattern.",
      "If the main problem is latency, cache.",
      "One-line memory: Look it up, then answer.",
    ];
    const xml = `<w:p>${lines.map((l) => `<w:t>${l}</w:t>`).join("<w:br/>")}</w:p>`;
    const text = documentXmlToText(xml);
    expect(text.split("\n")).toHaveLength(5);
    const qs = facts(text).map((f) => f.q);
    expect(qs).toEqual(["What is RAG?", "Sum up RAG in one line."]);
    expect(qs.join(" ")).not.toMatch(/What is (It|If)\b/);
  });
});

describe("speech language picker (D19)", () => {
  it("Chinese characters → zh-CN, even mixed with English", () => {
    expect(pickSpeechLang("检索增强生成")).toBe("zh-CN");
    expect(pickSpeechLang("RAG 是 retrieval")).toBe("zh-CN");
  });
  it("clear French → fr-FR", () => {
    expect(pickSpeechLang("Génération augmentée pour les développeurs et la mémoire")).toBe("fr-FR");
    expect(pickSpeechLang("Le chat est sur la table")).toBe("fr-FR");
  });
  it("English and ambiguous text → en-US", () => {
    expect(pickSpeechLang("What is retrieval-augmented generation?")).toBe("en-US");
    expect(pickSpeechLang("Let us go to the café")).toBe("en-US");
    expect(pickSpeechLang("")).toBe("en-US");
  });
});
