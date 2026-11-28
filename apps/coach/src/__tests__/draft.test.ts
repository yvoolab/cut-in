import { describe, it, expect, vi } from "vitest";
import { draftQuestions, draftToNotes } from "../draft.js";
import { parseQuestions } from "../notes.js";

const reply = (body: unknown, status = 200): typeof fetch =>
  (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

describe("draftQuestions (C16)", () => {
  it("posts the topic and returns the valid items", async () => {
    let url = "";
    let init: RequestInit | undefined;
    const f = (async (u: unknown, i?: RequestInit) => {
      url = String(u);
      init = i;
      return new Response(
        JSON.stringify({ items: [{ q: " What is SQL? ", a: " A query language. " }, { q: "", a: "x" }, { q: "y?", a: 3 }, null] }),
        { status: 200 },
      );
    }) as typeof fetch;
    const r = await draftQuestions(f, "  Data analyst ", "fr");
    expect(r).toEqual([{ q: "What is SQL?", a: "A query language." }]);
    expect(url).toBe("/api/coach");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ mode: "generate", utterance: "Data analyst", context: "", lang: "fr" });
  });
  it("returns null on a non-ok status", async () => {
    expect(await draftQuestions(reply({ items: [{ q: "a?", a: "b" }] }, 503), "topic", "en")).toBeNull();
  });
  it("returns null on a network error", async () => {
    const f = (async () => {
      throw new Error("down");
    }) as typeof fetch;
    expect(await draftQuestions(f, "topic", "en")).toBeNull();
  });
  it("returns null on time-out", async () => {
    const f = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () => rej(new Error("aborted")));
      })) as typeof fetch;
    expect(await draftQuestions(f, "topic", "en", 20)).toBeNull();
  });
  it("returns null on bad JSON", async () => {
    const f = (async () => new Response("not json", { status: 200 })) as typeof fetch;
    expect(await draftQuestions(f, "topic", "en")).toBeNull();
  });
  it("returns null when no item is valid", async () => {
    expect(await draftQuestions(reply({ items: [] }), "topic", "en")).toBeNull();
    expect(await draftQuestions(reply({ items: [{ q: " ", a: "b" }] }), "topic", "en")).toBeNull();
    expect(await draftQuestions(reply({}), "topic", "en")).toBeNull();
  });
  it("makes no call for a topic shorter than 2 characters", async () => {
    const f = vi.fn(reply({ items: [{ q: "a?", a: "b" }] }));
    expect(await draftQuestions(f, " a ", "en")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("returns null without a fetch function", async () => {
    expect(await draftQuestions(undefined, "topic", "en")).toBeNull();
  });
});

describe("draftToNotes (C16)", () => {
  it("numbers the questions with A: lines and a blank line between", () => {
    expect(draftToNotes([{ q: "What is X?", a: "Y." }, { q: "Why Z?", a: "Because." }])).toBe(
      "1. What is X?\nA: Y.\n\n2. Why Z?\nA: Because.",
    );
  });
  it("appends ? when missing and keeps a full-width ？", () => {
    expect(draftToNotes([{ q: "Describe X", a: "a" }, { q: "什么？", a: "b" }])).toBe("1. Describe X?\nA: a\n\n2. 什么？\nA: b");
  });
  it("turns newlines into single spaces", () => {
    expect(draftToNotes([{ q: "What\nis X?", a: "line one\n\nline two" }])).toBe("1. What is X?\nA: line one line two");
  });
  it("round-trips through parseQuestions", () => {
    const items = [
      { q: "What is a join?", a: "It combines rows from two tables." },
      { q: "Tell me about a project you led?", a: "I led a dashboard rebuild. It cut report time by 40%." },
    ];
    const p = parseQuestions(draftToNotes(items));
    expect(p.segments.map((s) => ({ q: s.text, a: s.answer }))).toEqual(items);
  });
});
