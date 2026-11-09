import { describe, it, expect } from "vitest";
import { parseAgentReply, askAgent } from "../agent.js";

const reply = (r: unknown, status = 200) => (async () => new Response(JSON.stringify(r), { status })) as unknown as typeof fetch;
const hang = ((_u: unknown, init?: RequestInit) =>
  new Promise((_r, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("aborted"))))) as typeof fetch;

describe("parseAgentReply (DD-T13)", () => {
  it("accepts each action", () => {
    for (const action of ["hold", "continue", "quiz", "repeat", "skip"]) {
      expect(parseAgentReply({ text: " hi ", action })).toEqual({ text: "hi", action });
    }
  });

  it("{ text } only → hold; unknown action → hold", () => {
    expect(parseAgentReply({ text: "x" })).toEqual({ text: "x", action: "hold" });
    expect(parseAgentReply({ text: "x", action: "dance" })).toEqual({ text: "x", action: "hold" });
  });

  it("missing / non-string text, or non-object → null", () => {
    expect(parseAgentReply({ action: "hold" })).toBeNull();
    expect(parseAgentReply({ text: 5, action: "hold" })).toBeNull();
    expect(parseAgentReply(null)).toBeNull();
    expect(parseAgentReply("x")).toBeNull();
  });

  it("items only for quiz; bad entries filtered; max 3", () => {
    const items = [{ q: "a?", a: "b" }];
    expect(parseAgentReply({ text: "x", action: "hold", items })).toEqual({ text: "x", action: "hold" });
    expect(parseAgentReply({ text: "x", action: "quiz", items })).toEqual({ text: "x", action: "quiz", items });
    expect(
      parseAgentReply({ text: "x", action: "quiz", items: [{ q: "a" }, { q: "", a: "b" }, null, { q: "q", a: "a" }] })!.items,
    ).toEqual([{ q: "q", a: "a" }]);
    expect(parseAgentReply({ text: "x", action: "quiz", items: [{ q: "a" }] })).toEqual({ text: "x", action: "quiz" });
    const many = [1, 2, 3, 4].map((i) => ({ q: `q${i}`, a: `a${i}` }));
    expect(parseAgentReply({ text: "x", action: "quiz", items: many })!.items).toHaveLength(3);
  });
});

describe("askAgent (DD-T13)", () => {
  const body = { utterance: "hello", context: "ctx" };

  it("posts mode agent and returns the parsed reply", async () => {
    let sent: { mode?: string; utterance?: string; context?: string } = {};
    const f = (async (_u: unknown, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ text: "ok", action: "continue" }), { status: 200 });
    }) as typeof fetch;
    expect(await askAgent(f, body)).toEqual({ text: "ok", action: "continue" });
    expect(sent).toEqual({ mode: "agent", utterance: "hello", context: "ctx" });
  });

  it("null on non-ok, thrown fetch, abort at timeout, undefined fetch", async () => {
    expect(await askAgent(reply({}, 503), body)).toBeNull();
    const boom = (async () => {
      throw new Error("x");
    }) as unknown as typeof fetch;
    expect(await askAgent(boom, body)).toBeNull();
    expect(await askAgent(hang, body, 20)).toBeNull();
    expect(await askAgent(undefined, body)).toBeNull();
  });
});
