import { describe, it, expect } from "vitest";
import { parseNotes, extractFact } from "../notes.js";
import { gradeAnswer } from "../grade.js";
import { buildFeedback } from "../feedback.js";
import { CoachContentSource } from "../content.js";
import { CoachDrillHandler, askCoach } from "../drill.js";
import { SAMPLE_PACKS, type Pack } from "../packs.js";

const revise = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
const interview = SAMPLE_PACKS.find((p) => p.mode === "interview")!;

function okFetch(text: string): typeof fetch {
  return (async () => new Response(JSON.stringify({ text }), { status: 200 })) as typeof fetch;
}
const downFetch = (async () => new Response("", { status: 503 })) as typeof fetch;
const hangFetch = ((_u: unknown, init?: RequestInit) =>
  new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted"))))) as typeof fetch;

describe("notes → pack (C2)", () => {
  it("extracts the three fact shapes", () => {
    expect(extractFact("Mitochondria: the powerhouse of the cell")).toEqual({ q: "What is Mitochondria?", a: "the powerhouse of the cell" });
    expect(extractFact("RAM - short-term memory")).toEqual({ q: "What is RAM?", a: "short-term memory" });
    expect(extractFact("Photosynthesis is how plants make sugar from light.")).toEqual({
      q: "What is Photosynthesis?",
      a: "how plants make sugar from light",
    });
    expect(extractFact("We met on Tuesday and talked for hours.")).toBeNull();
  });

  it("splits blocks into short segments and keeps facts with their segment", () => {
    const pack = parseNotes("One. Two. Three.\n\nTCP: reliable ordered delivery\nWe use it everywhere.", 1);
    expect(pack.mode).toBe("revise");
    expect(pack.segments.map((s) => s.text)).toEqual(["One. Two.", "Three.", "TCP: reliable ordered delivery We use it everywhere."]);
    expect(pack.segments[2]!.facts).toEqual([{ q: "What is TCP?", a: "reliable ordered delivery" }]);
    expect(pack.segments[0]!.facts).toBeUndefined();
  });
});

describe("grading (C4)", () => {
  it("grades by keyword recall, ignoring case and punctuation", () => {
    expect(gradeAnswer("Not found!", "not found")).toBe(4);
    expect(gradeAnswer("it means the SERVER failed", "the server failed")).toBe(4);
    expect(gradeAnswer("unauthorized", "unauthorized, you must log in")).toBe(3);
    expect(gradeAnswer("no idea", "too many requests")).toBe(1);
  });
});

describe("interview feedback (C5)", () => {
  it("asks for more on a short answer", () => {
    expect(buildFeedback("I worked hard.")).toMatch(/say more/);
  });
  it("praises a concrete result and flags missing structure / fillers", () => {
    const good = "In my last job the release was late, so I decided to cut scope and we shipped two days early, which saved 20 percent of the budget.";
    expect(buildFeedback(good)).toMatch(/concrete result/);
    const vague = "Um I basically um like helped the team a lot with things and um like it went well in general I think overall yes.";
    expect(buildFeedback(vague)).toMatch(/Add a concrete result/);
    expect(buildFeedback(vague)).toMatch(/filler/);
  });
});

describe("content source (C3)", () => {
  it("yields text chunks, then null; resumes at the segment that was playing", async () => {
    const src = new CoachContentSource(revise);
    expect(await src.next()).toEqual({ text: revise.segments[0]!.text });
    await src.next();
    const snap = src.snapshot();
    const again = new CoachContentSource(revise);
    await again.seek(snap);
    expect(again.currentIndex()).toBe(0);
    expect(await again.next()).toEqual({ text: revise.segments[1]!.text });
    for (let i = 2; i < revise.segments.length; i++) await again.next();
    expect(await again.next()).toBeNull();
  });
});

describe("drill handler (C4–C6)", () => {
  async function at(pack: Pack, n: number, fetchFn: typeof fetch | undefined) {
    const src = new CoachContentSource(pack);
    for (let i = 0; i <= n; i++) await src.next();
    return new CoachDrillHandler(src, fetchFn);
  }

  it("revise: barge-in turns the segment's facts into review cards", async () => {
    const d = await at(revise, 2, downFetch);
    const r = await d.handle("got it");
    expect(r.reviewItems?.map((i) => i.answer)).toEqual(revise.segments[2]!.facts!.map((f) => f.a));
    expect(r.responseText).toMatch(/questions coming up/);
  });

  it("revise: grades a review answer and says the answer when wrong", async () => {
    const d = await at(revise, 0, downFetch);
    const review = { id: "x", question: "What does status 404 mean?", answer: "not found" };
    expect(await d.handle("not found", { review })).toEqual({ responseText: "Correct.", grade: 4 });
    const wrong = await d.handle("server error", { review });
    expect(wrong.grade).toBe(1);
    expect(wrong.responseText).toContain("not found");
  });

  it("repeat replays the current segment", async () => {
    const d = await at(revise, 1, downFetch);
    expect((await d.handle("can you repeat that")).responseText).toBe(revise.segments[1]!.text);
  });

  it("revise: questions go to /api/coach when it answers", async () => {
    const d = await at(revise, 1, okFetch("Because the page does not exist."));
    expect((await d.handle("why would a page be missing?")).responseText).toBe("Because the page does not exist.");
  });

  it("interview: online feedback, offline fallback, question comes back as a card", async () => {
    const online = await at(interview, 0, okFetch("Strong answer. Quantify the deadline."));
    const r1 = await online.handle("I planned the work and we delivered on time.");
    expect(r1.responseText).toBe("Strong answer. Quantify the deadline.");
    expect(r1.reviewItems).toEqual([{ id: "behavioural:q0", question: interview.segments[0]!.text, answer: "" }]);

    const offline = await at(interview, 0, downFetch);
    expect((await offline.handle("I worked hard.")).responseText).toMatch(/say more/);
  });

  it("askCoach gives up after the timeout", async () => {
    expect(await askCoach(hangFetch, { mode: "feedback", utterance: "x", context: "y" }, 20)).toBeNull();
    expect(await askCoach(undefined, { mode: "feedback", utterance: "x", context: "y" })).toBeNull();
  });

  it("revise: navigation phrase returns carry-on without calling the LLM", async () => {
    let calls = 0;
    const countingFetch = (async (...args: Parameters<typeof fetch>) => {
      calls++;
      return okFetch("some answer")(...args);
    }) as typeof fetch;
    const d = await at(revise, 1, countingFetch);
    const r = await d.handle("what's the next question");
    expect(r.responseText).toBe("Okay. Carrying on.");
    expect(r.reviewItems).toBeUndefined();
    expect(calls).toBe(0);
  });

  it("interview: 'next' returns carry-on without calling the LLM", async () => {
    let calls = 0;
    const countingFetch = (async (...args: Parameters<typeof fetch>) => {
      calls++;
      return okFetch("feedback text")(...args);
    }) as typeof fetch;
    const d = await at(interview, 0, countingFetch);
    const r = await d.handle("next");
    expect(r.responseText).toBe("Okay. Carrying on.");
    expect(r.reviewItems).toBeUndefined();
    expect(calls).toBe(0);
  });

  it("interview: long answer containing 'next' still calls the LLM and is not swallowed as navigation", async () => {
    let calls = 0;
    const countingFetch = (async (...args: Parameters<typeof fetch>) => {
      calls++;
      return okFetch("Good answer with a concrete result.")(...args);
    }) as typeof fetch;
    const d = await at(interview, 0, countingFetch);
    const r = await d.handle("The next day I continued the project and cut costs by 20 percent");
    expect(calls).toBe(1);
    expect(r.responseText).not.toBe("Okay. Carrying on.");
  });

  it("revise: a real question still calls the LLM (no regression)", async () => {
    let calls = 0;
    const countingFetch = (async (...args: Parameters<typeof fetch>) => {
      calls++;
      return okFetch("It means the resource was not found.")(...args);
    }) as typeof fetch;
    const d = await at(revise, 1, countingFetch);
    const r = await d.handle("what does 404 mean?");
    expect(r.responseText).toBe("It means the resource was not found.");
    expect(calls).toBe(1);
  });
});

describe("drill-down thread (DD-T6)", () => {
  async function at(pack: Pack, n: number, fetchFn: typeof fetch | undefined) {
    const src = new CoachContentSource(pack);
    for (let i = 0; i <= n; i++) await src.next();
    return new CoachDrillHandler(src, fetchFn);
  }

  /** Stub fetch that records each request's `context` and answers with a fixed text. */
  function capturing(text: string) {
    const contexts: string[] = [];
    const f = (async (_u: unknown, init?: RequestInit) => {
      contexts.push((JSON.parse(String(init?.body)) as { context: string }).context);
      return new Response(JSON.stringify({ text }), { status: 200 });
    }) as typeof fetch;
    return { f, contexts };
  }

  it("second question's context carries the first Learner/Coach turns", async () => {
    const { f, contexts } = capturing("First answer.");
    const d = await at(revise, 1, f);
    await d.handle("what is an API?");
    await d.handle("and a rate limit?");
    expect(contexts[0]).not.toContain("Learner:");
    expect(contexts[1]).toContain("Learner: what is an API?");
    expect(contexts[1]).toContain("Coach: First answer.");
  });

  it("onResume clears the thread", async () => {
    const { f, contexts } = capturing("An answer.");
    const d = await at(revise, 1, f);
    await d.handle("what is an API?");
    d.onResume();
    await d.handle("what is a token?");
    expect(contexts[1]).not.toContain("Learner:");
    expect(contexts[1]).not.toContain("Coach:");
  });

  it("answered and offline questions hold for a follow-up", async () => {
    const online = await at(revise, 1, okFetch("Because."));
    expect((await online.handle("why?")).holdForFollowUp).toBe(true);
    const offline = await at(revise, 1, downFetch);
    expect((await offline.handle("what does 404 mean?")).holdForFollowUp).toBe(true);
  });

  it("'carry on' does not hold and makes no LLM call", async () => {
    let calls = 0;
    const f = (async (...args: Parameters<typeof fetch>) => {
      calls++;
      return okFetch("x")(...args);
    }) as typeof fetch;
    const d = await at(revise, 1, f);
    await d.handle("what is an API?");
    const r = await d.handle("carry on");
    expect(r.holdForFollowUp).toBeUndefined();
    expect(r.responseText).toBe("Okay. Carrying on.");
    expect(calls).toBe(1);
  });

  it("inside a thread, 'I have no idea, just tell me' goes to the LLM", async () => {
    let calls = 0;
    const f = (async (...args: Parameters<typeof fetch>) => {
      calls++;
      return okFetch("Here is the explanation.")(...args);
    }) as typeof fetch;
    const d = await at(revise, 1, f);
    await d.handle("what is an API?");
    const r = await d.handle("I have no idea, just tell me");
    expect(calls).toBe(2);
    expect(r.responseText).toBe("Here is the explanation.");
    expect(r.holdForFollowUp).toBe(true);
  });

  it("interview results never set hold", async () => {
    const d = await at(interview, 0, okFetch("Good."));
    expect((await d.handle("What is this?")).holdForFollowUp).toBeUndefined();
    const off = await at(interview, 0, downFetch);
    expect((await off.handle("I worked hard.")).holdForFollowUp).toBeUndefined();
  });
});

describe("drill-down 'test me' (DD-T7)", () => {
  async function at(pack: Pack, n: number, fetchFn: typeof fetch | undefined) {
    const src = new CoachContentSource(pack);
    for (let i = 0; i <= n; i++) await src.next();
    return new CoachDrillHandler(src, fetchFn);
  }

  function counting() {
    const state = { calls: 0 };
    const f = (async (...args: Parameters<typeof fetch>) => {
      state.calls++;
      return okFetch("An answer.")(...args);
    }) as typeof fetch;
    return { f, state };
  }

  it("'test me' and 'quiz me' return the segment's facts as quizNow, no fetch", async () => {
    const { f, state } = counting();
    const d = await at(revise, 2, f);
    const facts = revise.segments[2]!.facts!;
    const expected = facts.map((x, k) => ({ id: `${revise.id}:2:${k}`, question: x.q, answer: x.a }));
    for (const phrase of ["test me", "quiz me"]) {
      const r = await d.handle(phrase);
      expect(r.responseText).toBe("Okay, quiz time.");
      expect(r.quizNow).toEqual(expected);
    }
    expect(state.calls).toBe(0);
  });

  it("a segment without facts returns no quizNow", async () => {
    const { f, state } = counting();
    const bare: Pack = { id: "bare", title: "Bare", mode: "revise", segments: [{ text: "Nothing to quiz here." }] };
    const d = await at(bare, 0, f);
    const r = await d.handle("test me");
    expect(r.quizNow).toBeUndefined();
    expect(r.responseText).toBe("Nothing to test on yet. Carrying on.");
    expect(state.calls).toBe(0);
  });

  it("a long sentence containing 'test me' goes the normal path", async () => {
    const { f, state } = counting();
    const d = await at(revise, 2, f);
    const r = await d.handle("why would you ever want to test me on this particular material today?");
    expect(r.quizNow).toBeUndefined();
    expect(state.calls).toBe(1);
    expect(r.responseText).toBe("An answer.");
  });
});
