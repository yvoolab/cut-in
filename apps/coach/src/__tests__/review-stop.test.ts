import { describe, it, expect } from "vitest";
import { CoachContentSource } from "../content.js";
import { CoachDrillHandler } from "../drill.js";
import { SAMPLE_PACKS } from "../packs.js";

const revise = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
const downFetch = (async () => new Response("", { status: 503 })) as typeof fetch;

async function handler(): Promise<CoachDrillHandler> {
  const src = new CoachContentSource(revise);
  await src.next();
  return new CoachDrillHandler(src, downFetch);
}

describe("answerReview full stop", () => {
  it("adds a full stop only when the answer has no sentence-final punctuation", async () => {
    const d = await handler();
    const cases: [string, string][] = [
      ["not found", "Not quite. The answer is: not found."],
      ["la réponse.", "Not quite. The answer is: la réponse."],
      ["really!", "Not quite. The answer is: really!"],
      ["why?", "Not quite. The answer is: why?"],
      ["好的。", "Not quite. The answer is: 好的。"],
      ["真的！", "Not quite. The answer is: 真的！"],
      ["什么？", "Not quite. The answer is: 什么？"],
    ];
    for (const [answer, expected] of cases) {
      const r = await d.handle("zzz qqq", { review: { id: "x", question: "Q", answer } });
      expect(r.grade).toBe(1);
      expect(r.responseText).toBe(expected);
    }
  });
});
