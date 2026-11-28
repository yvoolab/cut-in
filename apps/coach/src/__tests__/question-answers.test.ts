import { describe, it, expect } from "vitest";
import { parseQuestions, parseQuestionsWithNote } from "../notes.js";

describe("Use as: interview questions with answers (C16)", () => {
  it("gives each question its answer", () => {
    const p = parseQuestions("Why this role?\nA: Because I like it.\nWhat is a closure?\nA: A function with its scope.");
    expect(p.mode).toBe("interview");
    expect(p.segments).toEqual([
      { text: "Why this role?", answer: "Because I like it." },
      { text: "What is a closure?", answer: "A function with its scope." },
    ]);
  });
  it("joins a multi-line answer with one space", () => {
    const p = parseQuestions("Why this role?\nA: First part.\nSecond part.\n  Third part.\nWhat is X?\nA: Y.");
    expect(p.segments[0]!.answer).toBe("First part. Second part. Third part.");
    expect(p.segments[1]!.answer).toBe("Y.");
  });
  it("accepts 'Réponse :' and lower-case 'answer:'", () => {
    const { pack } = parseQuestionsWithNote("Pourquoi ?\nRéponse : Parce que.\nWhat is X?\nanswer: Y.");
    expect(pack.segments.map((s) => s.answer)).toEqual(["Parce que.", "Y."]);
  });
  it("gives segments without an answer key when there are no A: lines", () => {
    const p = parseQuestions("Why this role?\nWhat is a closure?");
    expect(p.segments).toEqual([{ text: "Why this role?" }, { text: "What is a closure?" }]);
    expect("answer" in p.segments[0]!).toBe(false);
  });
  it("ignores an A: line before any question", () => {
    const p = parseQuestions("A: orphan answer\nWhy this role?\nA: Because.");
    expect(p.segments).toEqual([{ text: "Why this role?", answer: "Because." }]);
  });
  it("treats an A: line ending with a question mark as the answer", () => {
    const p = parseQuestions("Should I accept?\nA: It depends. Why would you not?\nWhat is X?\nA: Y.");
    expect(p.segments).toEqual([
      { text: "Should I accept?", answer: "It depends. Why would you not?" },
      { text: "What is X?", answer: "Y." },
    ]);
  });
  it("appends a later A: line to the open answer as a continuation", () => {
    const p = parseQuestions("Why this role?\nA: First part.\n  A: Second part.\nWhat is X?");
    expect(p.segments).toEqual([
      { text: "Why this role?", answer: "First part. A: Second part." },
      { text: "What is X?" },
    ]);
  });
  it("handles numbered questions followed by A:", () => {
    const p = parseQuestions("1. What is X?\nA: It is Y.\n\n2. What is Z?\nA: It is W.");
    expect(p.segments).toEqual([
      { text: "What is X?", answer: "It is Y." },
      { text: "What is Z?", answer: "It is W." },
    ]);
  });
});
