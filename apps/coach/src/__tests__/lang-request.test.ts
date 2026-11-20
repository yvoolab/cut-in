import { describe, it, expect } from "vitest";
import { askAgent } from "../agent.js";
import { CoachDrillHandler, askCoach } from "../drill.js";
import { CoachContentSource } from "../content.js";
import { SAMPLE_PACKS, type Pack } from "../packs.js";

/** Stub that records every request body and answers with an agent/coach reply. */
function recorder() {
  const bodies: Array<Record<string, unknown>> = [];
  const f = (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ text: "ok", action: "hold" }), { status: 200 });
  }) as typeof fetch;
  return { f, bodies };
}

describe("practice language in /api/coach requests (D21)", () => {
  it("askAgent sends lang when given and omits it otherwise", async () => {
    const r = recorder();
    await askAgent(r.f, { utterance: "u", context: "c", lang: "fr" });
    await askAgent(r.f, { utterance: "u", context: "c" });
    expect(r.bodies[0]).toEqual({ mode: "agent", utterance: "u", context: "c", lang: "fr" });
    expect(r.bodies[1]).toEqual({ mode: "agent", utterance: "u", context: "c" });
  });

  it("askCoach sends lang when given", async () => {
    const r = recorder();
    await askCoach(r.f, { mode: "feedback", utterance: "u", context: "c", lang: "fr" });
    expect(r.bodies[0]).toEqual({ mode: "feedback", utterance: "u", context: "c", lang: "fr" });
  });

  it("revise-mode handler sends lang 'en' by default and the constructor lang otherwise", async () => {
    const pack: Pack = { id: "n", title: "t", mode: "revise", segments: [{ text: "Caching stores copies." }] };
    for (const [lang, expected] of [[undefined, "en"], ["fr", "fr"]] as const) {
      const r = recorder();
      const src = new CoachContentSource(pack);
      await src.next();
      const h = new CoachDrillHandler(src, r.f, undefined, lang);
      await h.handle("what is caching?");
      expect(r.bodies).toHaveLength(1);
      expect(r.bodies[0]!["mode"]).toBe("agent");
      expect(r.bodies[0]!["lang"]).toBe(expected);
    }
  });

  it("'test me' without facts also carries the lang", async () => {
    const pack: Pack = { id: "n", title: "t", mode: "revise", segments: [{ text: "Caching stores copies." }] };
    const r = recorder();
    const src = new CoachContentSource(pack);
    await src.next();
    await new CoachDrillHandler(src, r.f, undefined, "fr").handle("test me");
    expect(r.bodies[0]!["lang"]).toBe("fr");
  });

  it("interview-mode feedback carries the lang", async () => {
    const pack = SAMPLE_PACKS.find((p) => p.mode === "interview")!;
    const r = recorder();
    const src = new CoachContentSource(pack);
    expect(src.skipToTest()).toBe(true); // C12: skip the study phase so next() hands out question 1
    await src.next();
    await new CoachDrillHandler(src, r.f, undefined, "fr").handle("I led a migration that cut costs by 30 percent for the whole team");
    expect(r.bodies[0]).toMatchObject({ mode: "feedback", lang: "fr" });
  });
});
