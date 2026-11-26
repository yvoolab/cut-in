/** C12: voice commands while studying (drill.ts). */
import { describe, it, expect } from "vitest";
import { CoachContentSource, INTERVIEW_ANSWER_PAUSE_MS } from "../content.js";
import { CoachDrillHandler } from "../drill.js";
import type { Pack } from "../packs.js";

const pack: Pack = {
  id: "t", title: "t", mode: "interview",
  segments: [{ text: "Q one?", answer: "A one." }, { text: "Q two?", answer: "A two." }],
};
const OFFLINE = 'I will take that after the reading. Say "test me" when you want to start the test.';

const downFetch = (async () => new Response("", { status: 503 })) as typeof fetch;

function recording(text: string) {
  const bodies: Array<{ mode: string; utterance: string; context: string }> = [];
  const f = (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ text }), { status: 200 });
  }) as typeof fetch;
  return { f, bodies };
}

/** Source in "study" (after intro, Question 1 and its answer) or "ready" (after the ready prompt). */
async function make(where: "study" | "ready", fetchFn: typeof fetch) {
  const src = new CoachContentSource(pack);
  if (where === "study") {
    for (let i = 0; i < 3; i++) await src.next();
  } else {
    for (let i = 0; i < 100 && src.phase !== "ready"; i++) await src.next();
  }
  expect(src.phase).toBe(where);
  return { src, d: new CoachDrillHandler(src, fetchFn) };
}

const COMMANDS = [
  "test me", "start the test", "start", "ready", "I am ready", "I'm ready", "Skip.", "skip to the test",
  "prêt", "prête", "je suis prêt", "je suis prête", "commence", "commencer le test", "teste-moi",
];

describe("C12 start commands", () => {
  for (const where of ["study", "ready"] as const) {
    it(`start the test from ${where}`, async () => {
      for (const phrase of COMMANDS) {
        const { src, d } = await make(where, downFetch);
        expect(await d.handle(phrase)).toEqual({ responseText: "Okay, starting the test.", contentChanged: true });
        expect(src.phase).toBe("test");
        expect(await src.next()).toEqual({ text: "Question 1. Q one?", pauseMs: INTERVIEW_ANSWER_PAUSE_MS });
      }
    });
  }

  it("a longer sentence containing 'ready' is not a command", async () => {
    const { src, d } = await make("study", downFetch);
    const r = await d.handle("I am not sure I am ready for this kind of question");
    expect(r.contentChanged).toBeUndefined();
    expect(r.responseText).toBe(OFFLINE);
    expect(src.phase).toBe("study");
  });

  it("makes no model call", async () => {
    const { f, bodies } = recording("x");
    const { d } = await make("study", f);
    await d.handle("test me");
    expect(bodies).toHaveLength(0);
  });
});

describe("C12 questions about the material", () => {
  it("online: asks in question mode with the current question and answer, no card", async () => {
    const { f, bodies } = recording("Because it shows impact.");
    const { src, d } = await make("study", f);
    const r = await d.handle("why is the answer so short");
    expect(r).toEqual({ responseText: "Because it shows impact." });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.mode).toBe("question");
    expect(bodies[0]!.context).toContain("Q one?");
    expect(bodies[0]!.context).toContain("A one.");
    expect(src.phase).toBe("study");
  });

  it("offline: fixed fallback text, no card, no contentChanged", async () => {
    const { d } = await make("study", downFetch);
    expect(await d.handle("what does that mean")).toEqual({ responseText: OFFLINE });
  });

  it("'next' in the study phase is a question, not navigation", async () => {
    const { d } = await make("ready", downFetch);
    expect(await d.handle("next")).toEqual({ responseText: OFFLINE });
  });

  it("without a current segment (intro) it still asks in question mode", async () => {
    const { f, bodies } = recording("Sure.");
    const src = new CoachContentSource(pack);
    await src.next(); // intro
    const d = new CoachDrillHandler(src, f);
    expect((await d.handle("how long is this")).responseText).toBe("Sure.");
    expect(bodies[0]!.mode).toBe("question");
  });
});

describe("test phase (C15: self-test, the spoken answer is not graded)", () => {
  it("gives feedback, moves on to the answer, and makes no review card", async () => {
    const { f, bodies } = recording("Good. Add a number.");
    const { src, d } = await make("study", f);
    await d.handle("start the test");
    await src.next();
    const r = await d.handle("I planned the work and we delivered on time.");
    expect(r).toEqual({ responseText: "Good. Add a number.", contentChanged: true });
    expect(bodies[0]!.mode).toBe("feedback");
    expect(await src.next()).toEqual({ text: "Answer. A one.", pauseMs: 600 }); // no hint after an attempt
  });

  it("'next' still means carry on", async () => {
    const { src, d } = await make("study", downFetch);
    await d.handle("test me");
    await src.next();
    expect((await d.handle("next")).responseText).toBe("Okay. Carrying on.");
  });
});
