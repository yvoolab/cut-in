/** DD-T19 — session phrases (end / keep / new), seek(null), upsert keeps FSRS state. */
import { describe, it, expect } from "vitest";
import { CoachContentSource } from "../content.js";
import { CoachDrillHandler } from "../drill.js";
import { SAMPLE_PACKS, type Pack } from "../packs.js";
import { ReviewStore, Rating } from "../../../../skeleton/src/review-store.js";

const revise = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
const interview = SAMPLE_PACKS.find((p) => p.mode === "interview")!;

function counting() {
  const state = { calls: 0 };
  const f = (async () => {
    state.calls++;
    return new Response(JSON.stringify({ text: "An answer.", action: "hold" }), { status: 200 });
  }) as typeof fetch;
  return { f, state };
}

async function at(pack: Pack, n: number, fetchFn: typeof fetch) {
  const src = new CoachContentSource(pack);
  for (let i = 0; i <= n; i++) await src.next();
  return new CoachDrillHandler(src, fetchFn);
}

describe("end session phrases (DD-T19)", () => {
  it("'end session' and 'how did I do' return sessionAction end with no fetch, in both modes", async () => {
    for (const pack of [revise, interview]) {
      const { f, state } = counting();
      const d = await at(pack, 0, f);
      for (const phrase of ["end session", "how did I do", "end the session"]) {
        expect(await d.handle(phrase)).toEqual({ responseText: "", sessionAction: "end" });
      }
      expect(state.calls).toBe(0);
    }
  });

  it("a long sentence containing 'end session' is not swallowed", async () => {
    const { f, state } = counting();
    const d = await at(revise, 1, f);
    const r = await d.handle("what happens to my progress when I end session without finishing the pack?");
    expect(r.sessionAction).toBeUndefined();
    expect(state.calls).toBe(1);
  });
});

describe("session prompt answers (DD-T19)", () => {
  it("'keep going' and unrecognised speech → keep; 'new session' / 'start over' → new; no fetch", async () => {
    const { f, state } = counting();
    const d = await at(revise, 1, f);
    const ctx = { sessionPrompt: true };
    expect((await d.handle("keep going", ctx)).sessionAction).toBe("keep");
    expect((await d.handle("hmm", ctx)).sessionAction).toBe("keep");
    expect((await d.handle("new session", ctx)).sessionAction).toBe("new");
    expect((await d.handle("start over", ctx)).sessionAction).toBe("new");
    expect((await d.handle("from the beginning please", ctx)).sessionAction).toBe("new");
    expect((await d.handle("new session", ctx)).responseText).toBe("Starting a new session.");
    expect(state.calls).toBe(0);
  });
});

describe("restart and card persistence (DD-T19)", () => {
  it("seek(null) then next() returns segment 0", async () => {
    const src = new CoachContentSource(revise);
    await src.next();
    await src.next();
    await src.seek(null);
    expect(await src.next()).toEqual({ text: revise.segments[0]!.text });
  });

  it("upserting a rated card id again keeps its due date and state", () => {
    const map = new Map<string, string>();
    const storage: Storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => { map.set(k, v); },
      removeItem: (k) => { map.delete(k); },
      clear: () => { map.clear(); },
      get length() { return map.size; },
      key: (i) => Array.from(map.keys())[i] ?? null,
    };
    const store = new ReviewStore(storage);
    const item = { id: "c1", question: "Q", answer: "A" };
    store.upsert(item);
    store.rate("c1", Rating.Good);
    const before = storage.getItem("skeleton:fsrs:cards");
    store.upsert(item);
    expect(storage.getItem("skeleton:fsrs:cards")).toBe(before);
    expect(JSON.parse(before!)["c1"].reps).toBe(1);
  });
});
