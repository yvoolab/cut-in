import { describe, it, expect } from "vitest";
import { CoachContentSource } from "../content.js";
import { CoachDrillHandler, NUDGE } from "../drill.js";
import { loadNote } from "../note.js";
import { SAMPLE_PACKS, type Pack } from "../packs.js";

const revise = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
const interview = SAMPLE_PACKS.find((p) => p.mode === "interview")!;
const downFetch = (async () => new Response("", { status: 503 })) as typeof fetch;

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

async function at(pack: Pack, n: number, fetchFn: typeof fetch | undefined, storage?: Storage) {
  const src = new CoachContentSource(pack);
  for (let i = 0; i <= n; i++) await src.next();
  return { d: new CoachDrillHandler(src, fetchFn, storage), src };
}

/** Stub that answers with `{ text, action }` and records every request body. */
function agent(text: string, action = "hold") {
  const bodies: Array<{ mode: string; utterance: string; context: string }> = [];
  const f = (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ text, action }), { status: 200 });
  }) as typeof fetch;
  return { f, bodies };
}

function counting() {
  const state = { calls: 0 };
  const f = (async () => {
    state.calls++;
    return new Response(JSON.stringify({ text: "An answer.", action: "hold" }), { status: 200 });
  }) as typeof fetch;
  return { f, state };
}

describe("session note: recording and pinning (DD-T34)", () => {
  it("a question appears verbatim in the next agent call's context, after the segment text", async () => {
    const { f, bodies } = agent("Fine.");
    const { d } = await at(revise, 1, f);
    await d.handle("what's rate limiting?");
    await d.handle("and why?");
    expect(bodies[0]!.context).not.toContain("Earlier:");
    const ctx = bodies[1]!.context;
    expect(ctx).toContain(`Earlier: you asked "what's rate limiting?"`);
    expect(ctx.indexOf(revise.segments[1]!.text)).toBeLessThan(ctx.indexOf("what's rate limiting?"));
  });

  it("'carry on', 'repeat that' and 'test me' are not recorded", async () => {
    const { f, bodies } = agent("Fine.");
    const { d } = await at(revise, 2, f);
    await d.handle("carry on");
    await d.handle("repeat that");
    await d.handle("test me");
    await d.handle("what is an API?");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.context).not.toContain("Earlier:");
    await d.handle("and a token?");
    expect(bodies[1]!.context).toContain(`you asked "what is an API?"`);
    expect(bodies[1]!.context).not.toContain("carry on");
    expect(bodies[1]!.context).not.toContain("repeat that");
    expect(bodies[1]!.context).not.toContain("test me");
  });

  it("a statement that is not a question is not recorded", async () => {
    const { f, bodies } = agent("Fine.");
    const { d } = await at(revise, 1, f);
    await d.handle("I think that makes sense");
    await d.handle("what is an API?");
    // The statement is correctly present as a thread turn (D2), so check only the pinned note block:
    // it is built from `asked`/`missed`, and the statement must not be in it.
    const ctx = bodies[1]!.context;
    expect(ctx).toContain("I think that makes sense"); // thread turn
    expect(ctx).not.toContain("Earlier:"); // nothing was recorded, so no pinned "Earlier: you asked …" block
    expect(ctx).not.toMatch(/Earlier:[^\n]*I think that makes sense/);
  });

  it("a wrong quiz answer (grade 1) is pinned as missed; a later right answer removes it", async () => {
    const { f, bodies } = agent("Fine.");
    const { d } = await at(revise, 1, f);
    const review = { id: "x", question: "What does status 404 mean?", answer: "not found" };
    const wrong = await d.handle("server error", { review });
    expect(wrong.grade).toBe(1);
    await d.handle("why is that?");
    expect(bodies[0]!.context).toContain(`You missed: "What does status 404 mean?"`);

    const right = await d.handle("not found", { review });
    expect(right.grade).toBe(4);
    d.onResume();
    await d.handle("and another thing?");
    expect(bodies[1]!.context).not.toContain("You missed");
  });

  it("interview mode never adds to asked", async () => {
    const storage = memStorage();
    const { d } = await at(interview, 0, agent("Good.").f, storage);
    await d.handle("What is this?");
    await d.handle("Why would anyone do that?");
    expect(loadNote(storage).asked).toEqual([]);
  });

  it("offline questions are recorded too", async () => {
    const storage = memStorage();
    const { d } = await at(revise, 1, downFetch, storage);
    await d.handle("what does 404 mean?");
    expect(loadNote(storage).asked).toEqual(["what does 404 mean?"]);
  });

  it("'test me' without facts pins the note into the agent context", async () => {
    const bare: Pack = { id: "bare", title: "Bare", mode: "revise", segments: [{ text: "Plain segment text." }] };
    const { f, bodies } = agent("Quiz.", "quiz");
    const { d } = await at(bare, 0, f);
    await d.handle("what is an API?");
    await d.handle("test me");
    expect(bodies[1]!.context).toContain(`you asked "what is an API?"`);
  });
});

describe("session note: leading filler words (D27)", () => {
  /** Fresh handler (no open thread) per utterance; returns what the note recorded. */
  async function recorded(utterance: string): Promise<string[]> {
    const storage = memStorage();
    const { d } = await at(revise, 1, agent("Fine.").f, storage);
    await d.handle(utterance);
    return loadNote(storage).asked;
  }

  it.each([
    "wait what is the difference between 401 and 403",
    "okay so why is that",
    "Wait. What does 429 mean",
    "um, uh, hey sorry could you explain 429",
  ])("%j is recorded as asked, verbatim", async (u) => {
    expect(await recorded(u)).toEqual([u]);
  });

  it.each(["wait", "okay test me", "so", "okay I see"])("%j is not recorded as asked", async (u) => {
    expect(await recorded(u)).toEqual([]);
  });

  it("a filler prefix alone does not make a word like 'android' or 'something' a filler", async () => {
    expect(await recorded("android is a system")).toEqual([]);
    expect(await recorded("something is odd")).toEqual([]);
  });

  it("an open thread still makes any speech a question (rule unchanged)", async () => {
    const storage = memStorage();
    const { d } = await at(revise, 1, agent("Fine.").f, storage);
    await d.handle("what is an API?");
    await d.handle("wait");
    expect(loadNote(storage).asked).toEqual(["what is an API?", "wait"]);
  });
});

describe("session note: save and load (DD-T32)", () => {
  it("a new handler on the same storage starts with the previous handler's note", async () => {
    const storage = memStorage();
    const first = await at(revise, 1, agent("Fine.").f, storage);
    await first.d.handle("what is an API?");
    const key = storage.getItem("note");
    expect(key).not.toBeNull();

    const { f, bodies } = agent("Fine.");
    const second = await at(revise, 1, f, storage);
    await second.d.handle("and a token?");
    expect(bodies[0]!.context).toContain(`Earlier: you asked "what is an API?"`);
  });

  it("clearing the storage empties the note for the next handler", async () => {
    const storage = memStorage();
    const first = await at(revise, 1, agent("Fine.").f, storage);
    await first.d.handle("what is an API?");
    storage.clear();
    const { f, bodies } = agent("Fine.");
    const second = await at(revise, 1, f, storage);
    await second.d.handle("and a token?");
    expect(bodies[0]!.context).not.toContain("Earlier:");
  });

  it("without storage the note lives in memory only", async () => {
    const { f, bodies } = agent("Fine.");
    const { d } = await at(revise, 1, f);
    await d.handle("what is an API?");
    await d.handle("and a token?");
    expect(bodies[1]!.context).toContain(`you asked "what is an API?"`);
  });
});

describe("nudge (DD-T35)", () => {
  const short: Pack = { id: "short", title: "Short", mode: "revise", segments: [{ text: "Short segment." }] };
  const LONG = "w".repeat(700);

  it("is appended once, on the call where a turn first has to be dropped", async () => {
    const { f, bodies } = agent(LONG);
    const { d } = await at(short, 0, f);
    const replies: string[] = [];
    for (let i = 0; i < 6; i++) replies.push((await d.handle("why?")).responseText);
    // 3 turns of ~720 chars overflow 2000 on the 4th call.
    expect(replies.slice(0, 3).every((r) => r === LONG)).toBe(true);
    expect(replies[3]).toBe(`${LONG} ${NUDGE}`);
    expect(replies[4]).toBe(LONG);
    expect(replies[5]).toBe(LONG);
    // The thread entry never contains the nudge.
    expect(bodies[5]!.context).not.toContain("lock it in");
  });

  it("onResume re-arms it for the next overflowing thread", async () => {
    const { f } = agent(LONG);
    const { d } = await at(short, 0, f);
    for (let i = 0; i < 4; i++) await d.handle("why?");
    d.onResume();
    const replies: string[] = [];
    for (let i = 0; i < 4; i++) replies.push((await d.handle("why?")).responseText);
    expect(replies.filter((r) => r.includes(NUDGE))).toHaveLength(1);
    expect(replies[3]).toContain(NUDGE);
  });

  it("is not added when nothing is dropped", async () => {
    const { f } = agent("A short answer.");
    const { d } = await at(short, 0, f);
    for (let i = 0; i < 6; i++) {
      expect((await d.handle("why?")).responseText).toBe("A short answer.");
    }
  });

  it("is not added offline", async () => {
    const { d } = await at(revise, 1, downFetch);
    for (let i = 0; i < 6; i++) {
      expect((await d.handle("what does 404 mean?")).responseText).not.toContain("lock it in");
    }
  });

  it("with an empty model text, a hold speaks only the nudge", async () => {
    // Fill the thread with long turns first, then reply with empty text on the overflowing call.
    let n = 0;
    const f = (async () => {
      n++;
      const text = n === 4 ? "" : LONG;
      return new Response(JSON.stringify({ text, action: "continue" }), { status: 200 });
    }) as typeof fetch;
    const { d } = await at(short, 0, f);
    for (let i = 0; i < 3; i++) await d.handle("why?");
    expect((await d.handle("why?")).responseText).toBe(NUDGE);
  });

  it("'new session' and 'start over' are control phrases with no model call", async () => {
    const { f, state } = counting();
    const { d } = await at(revise, 1, f);
    for (const phrase of ["new session", "start over"]) {
      const r = await d.handle(phrase);
      // Product decision (design P5.4): the skeleton acts on "new" outside the review prompt too.
      expect(r).toEqual({ responseText: "Starting a new session.", sessionAction: "new" });
    }
    expect(state.calls).toBe(0);
  });

  it("a 10-word sentence containing 'start over' is not swallowed", async () => {
    const { f, state } = counting();
    const { d } = await at(revise, 1, f);
    const r = await d.handle("I think we should start over with the whole topic");
    expect(state.calls).toBe(1);
    expect(r.sessionAction).toBeUndefined();
    expect(r.responseText).toBe("An answer.");
  });

  it("the review prompt still maps 'new session' to sessionAction new", async () => {
    const { d } = await at(revise, 1, downFetch);
    expect(await d.handle("new session", { sessionPrompt: true })).toEqual({
      responseText: "Starting a new session.",
      sessionAction: "new",
    });
  });
});
