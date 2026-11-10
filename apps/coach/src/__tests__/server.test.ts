import { describe, it, expect } from "vitest";

type AgentReply = { text: string; action: string; items?: Array<{ q: string; a: string }> };
type ServerModule = {
  resolvePath(p: string): string | null;
  coach(
    body: unknown,
    fetchFn: typeof fetch,
    key: string | undefined,
    proxy?: { url?: string; token?: string },
  ): Promise<string | null>;
  coachAgent(
    body: unknown,
    fetchFn: typeof fetch,
    key: string | undefined,
    proxy?: { url?: string; token?: string },
  ): Promise<AgentReply | null>;
  AGENT_SYSTEM: string;
  AGENT_SCHEMA: unknown;
  normaliseAgent(out: unknown): AgentReply | null;
};
const SERVER: string = "../../../../server.mjs";
const m = (await import(SERVER)) as ServerModule;

/** D21: the sentence every coach prompt ends with. */
const REPLY_RULE =
  "Reply in the language named on the 'Reply language' line (English if there is none), even when the material is in another language; translate what you use from it, and write quiz items (q and a) in that language too.";

describe("server.mjs", () => {
  it("serves only the allowed folders, no traversal", () => {
    expect(m.resolvePath("/apps/coach/")).toBe("apps/coach/index.html");
    expect(m.resolvePath("/apps/coach")).toBe("apps/coach/index.html");
    expect(m.resolvePath("/dist/apps/coach/src/main.js")).toBe("dist/apps/coach/src/main.js");
    expect(m.resolvePath("/node_modules/ts-fsrs/dist/index.mjs")).toBe("node_modules/ts-fsrs/dist/index.mjs");
    expect(m.resolvePath("/package.json")).toBeNull();
    expect(m.resolvePath("/apps/../.git/config")).toBeNull();
    expect(m.resolvePath("/apps/%2e%2e/.git/config")).toBeNull();
    expect(m.resolvePath("/apps/..%5c.git%5cconfig")).toBeNull();
  });

  it("coach(): no key → null; sends key only upstream; returns the text", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const stub = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return new Response(JSON.stringify({ content: [{ type: "text", text: "Nice." }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const body = { mode: "feedback", utterance: "I did it", context: "Q?" };
    expect(await m.coach(body, stub, undefined, {})).toBeNull();
    expect(await m.coach({ ...body, mode: "toString" }, stub, "k", {})).toBeNull();
    expect(await m.coach(body, stub, "k", {})).toBe("Nice.");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]!.headers["x-api-key"]).toBe("k");
  });

  it("coach(): proxy set → calls proxy URL (trimming trailing slash), correct headers, no system prompt, returns text", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const stub = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ text: "Proxy reply." }), { status: 200 });
    }) as unknown as typeof fetch;
    const body = { mode: "feedback", utterance: "Hello", context: "Some context" };
    // trailing slash on url should be trimmed
    const result = await m.coach(body, stub, "also-has-key", { url: "https://p.example/", token: "t" });
    expect(result).toBe("Proxy reply.");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://p.example/v1/coach");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers["authorization"]).toBe("Bearer t");
    expect(headers["x-api-key"]).toBeUndefined();
    const sent = JSON.parse(calls[0]!.init.body as string);
    expect(sent.mode).toBe("feedback");
    expect(sent.utterance).toBe("Hello");
    expect(sent.context).toBe("Some context");
    // proxy holds system prompts — no system text in the request body
    expect(sent.system).toBeUndefined();
  });

  it("coach(): proxy wins even when key is also set", async () => {
    const calls: Array<string> = [];
    const stub = (async (url: string, _init: RequestInit) => {
      calls.push(url);
      return new Response(JSON.stringify({ text: "Proxy." }), { status: 200 });
    }) as unknown as typeof fetch;
    const body = { mode: "question", utterance: "What?", context: "Material." };
    const result = await m.coach(body, stub, "real-key", { url: "https://p.example", token: "t" });
    expect(result).toBe("Proxy.");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe("https://p.example/v1/coach");
  });

  it("coach(): proxy non-ok → null; proxy returns no text → null; url without token → falls back to key", async () => {
    const body = { mode: "feedback", utterance: "Hi", context: "ctx" };

    // non-ok response from proxy → null
    const stubNonOk = (async (_url: string, _init: RequestInit) => {
      return new Response("", { status: 502 });
    }) as unknown as typeof fetch;
    expect(await m.coach(body, stubNonOk, "k", { url: "https://p.example", token: "t" })).toBeNull();

    // proxy returns ok but body has no text field → null
    const stubNoText = (async (_url: string, _init: RequestInit) => {
      return new Response(JSON.stringify({}), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await m.coach(body, stubNoText, "k", { url: "https://p.example", token: "t" })).toBeNull();

    // url set but no token → proxy branch skipped, falls back to key
    const calls: Array<string> = [];
    const stubKey = (async (url: string, _init: RequestInit) => {
      calls.push(url);
      return new Response(JSON.stringify({ content: [{ type: "text", text: "Direct." }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await m.coach(body, stubKey, "k", { url: "https://p.example" });
    expect(result).toBe("Direct.");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe("https://api.anthropic.com/v1/messages");
  });

  it("coach(): drill-down prompts (DD-T8, D21) — question allows earlier turns and 'no idea'; feedback + D21 sentence; long context whole", async () => {
    const sent: Array<{ system: string; messages: Array<{ content: string }> }> = [];
    const stub = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), { status: 200 });
    }) as unknown as typeof fetch;

    await m.coach({ mode: "question", utterance: "why?", context: "Material." }, stub, "k", {});
    const q = sent[0]!.system;
    expect(q).toMatch(/earlier Learner\/Coach turns/);
    expect(q).toMatch(/no idea/);
    expect(q).toContain("two short spoken sentences");
    expect(q).toContain("No markdown");
    expect(q.endsWith(REPLY_RULE)).toBe(true);
    expect(q).not.toContain("always reply in English");

    await m.coach({ mode: "feedback", utterance: "I did it", context: "Q?" }, stub, "k", {});
    expect(sent[1]!.system).toBe(
      `You are a concise interview coach. The user answered, out loud, the interview question given as context. Reply in at most two short spoken sentences: one strength, one concrete improvement. No lists, no markdown. ${REPLY_RULE}`,
    );

    const long = "x".repeat(2000);
    await m.coach({ mode: "question", utterance: "why?", context: long }, stub, "k", {});
    expect(sent[2]!.messages[0]!.content).toContain(`Context: ${long}\n\n`);
  });

  it("coach(): D21 — direct path ends the user content with the Reply language line (fr → French, else English)", async () => {
    const sent: Array<{ messages: Array<{ content: string }> }> = [];
    const stub = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const base = { mode: "question", utterance: "why?", context: "Material." };
    await m.coach({ ...base, lang: "fr" }, stub, "k", {});
    await m.coach(base, stub, "k", {});
    await m.coach({ ...base, lang: "en" }, stub, "k", {});
    await m.coach({ ...base, lang: "de" }, stub, "k", {});
    await m.coach({ ...base, lang: 5 }, stub, "k", {});
    expect(sent[0]!.messages[0]!.content).toBe("Context: Material.\n\nUser said: why?\nReply language: French");
    for (const s of sent.slice(1)) expect(s.messages[0]!.content).toBe("Context: Material.\n\nUser said: why?\nReply language: English");
  });

  it("coach(): D21 — proxy path forwards the validated lang (absent/invalid → en)", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const stub = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify({ text: "ok" }), { status: 200 });
    }) as unknown as typeof fetch;
    const proxy = { url: "https://p.example", token: "t" };
    const base = { mode: "feedback", utterance: "Hi", context: "ctx" };
    await m.coach({ ...base, lang: "fr" }, stub, undefined, proxy);
    await m.coach(base, stub, undefined, proxy);
    await m.coach({ ...base, lang: "xx" }, stub, undefined, proxy);
    expect(bodies.map((b) => b["lang"])).toEqual(["fr", "en", "en"]);
  });
});

describe("server.mjs agent mode (DD-T12)", () => {
  const body = { mode: "agent", utterance: "so what is a token?", context: "Material." };
  const anthropic = (reply: unknown) =>
    JSON.stringify({ content: [{ type: "text", text: typeof reply === "string" ? reply : JSON.stringify(reply) }] });

  it("AGENT_SYSTEM carries the key phrases and the D21 sentence", () => {
    for (const p of ["hold", "continue", "quiz", "repeat", "skip", "no idea"]) expect(m.AGENT_SYSTEM).toContain(p);
    expect(m.AGENT_SYSTEM.endsWith(REPLY_RULE)).toBe(true);
    expect(m.AGENT_SYSTEM).not.toContain("always reply in English");
  });

  it("direct path: agent system, schema, 400 tokens, no caller-supplied system; parses the reply", async () => {
    const sent: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const stub = (async (url: string, init: RequestInit) => {
      sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
      return new Response(anthropic({ text: "A token is a credential.", action: "hold" }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await m.coachAgent({ ...body, system: "evil" }, stub, "k", {});
    expect(r).toEqual({ text: "A token is a credential.", action: "hold" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(sent[0]!.headers["x-api-key"]).toBe("k");
    expect(sent[0]!.body["system"]).toBe(m.AGENT_SYSTEM);
    expect(sent[0]!.body["max_tokens"]).toBe(400);
    expect(sent[0]!.body["output_config"]).toEqual({ format: { type: "json_schema", schema: m.AGENT_SCHEMA } });
  });

  it("D21 direct path: final 'Reply language' line follows lang (fr → French, absent/invalid → English)", async () => {
    const contents: string[] = [];
    const stub = (async (_url: string, init: RequestInit) => {
      contents.push((JSON.parse(init.body as string) as { messages: Array<{ content: string }> }).messages[0]!.content);
      return new Response(anthropic({ text: "ok", action: "hold" }), { status: 200 });
    }) as unknown as typeof fetch;
    await m.coachAgent({ ...body, lang: "fr" }, stub, "k", {});
    await m.coachAgent(body, stub, "k", {});
    await m.coachAgent({ ...body, lang: "zz" }, stub, "k", {});
    expect(contents[0]).toBe("Context: Material.\n\nUser said: so what is a token?\nReply language: French");
    expect(contents[1]).toBe("Context: Material.\n\nUser said: so what is a token?\nReply language: English");
    expect(contents[2]).toBe(contents[1]);
  });

  it("proxy path: forwards mode agent with the bearer token, no system, and the lang (default en)", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const stub = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ text: "Proxy.", action: "continue" }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await m.coachAgent(body, stub, "also-key", { url: "https://p.example/", token: "t" });
    expect(r).toEqual({ text: "Proxy.", action: "continue" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://p.example/v1/coach");
    expect((calls[0]!.init.headers as Record<string, string>)["authorization"]).toBe("Bearer t");
    const sent = JSON.parse(calls[0]!.init.body as string);
    expect(sent).toEqual({ mode: "agent", utterance: body.utterance, context: body.context, lang: "en" });

    await m.coachAgent({ ...body, lang: "fr" }, stub, undefined, { url: "https://p.example", token: "t" });
    expect(JSON.parse(calls[1]!.init.body as string).lang).toBe("fr");
  });

  it("normalisation: unknown action → hold; items only for quiz; cap 3; bad entries removed", () => {
    expect(m.normaliseAgent({ text: "x", action: "dance" })).toEqual({ text: "x", action: "hold" });
    expect(m.normaliseAgent({ text: "x", action: "hold", items: [{ q: "a", a: "b" }] })).toEqual({ text: "x", action: "hold" });
    const items = [1, 2, 3, 4, 5].map((i) => ({ q: `q${i}`, a: `a${i}` }));
    expect(m.normaliseAgent({ text: "x", action: "quiz", items })!.items).toHaveLength(3);
    expect(m.normaliseAgent({ text: "x", action: "quiz", items: [{ q: "q" }, { q: "q", a: "a" }] })!.items).toEqual([
      { q: "q", a: "a" },
    ]);
    expect(m.normaliseAgent({ text: "x", action: "quiz", items: [{ q: "q" }] })).toEqual({ text: "x", action: "quiz" });
    expect(m.normaliseAgent({ text: "y".repeat(900), action: "hold" })!.text).toHaveLength(600);
    expect(m.normaliseAgent({ action: "hold" })).toBeNull();
  });

  it("failures → null: malformed JSON, non-ok, no key, thrown fetch", async () => {
    const bad = (async () => new Response(anthropic("not json"), { status: 200 })) as unknown as typeof fetch;
    const nonOk = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;
    const boom = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect(await m.coachAgent(body, bad, "k", {})).toBeNull();
    expect(await m.coachAgent(body, nonOk, "k", {})).toBeNull();
    expect(await m.coachAgent(body, nonOk, "k", { url: "https://p.example", token: "t" })).toBeNull();
    expect(await m.coachAgent(body, boom, "k", {})).toBeNull();
    expect(await m.coachAgent(body, bad, undefined, {})).toBeNull();
  });

  it("coach() with mode agent still returns null", async () => {
    const stub = (async () => new Response(anthropic("x"), { status: 200 })) as unknown as typeof fetch;
    expect(await m.coach(body, stub, "k", {})).toBeNull();
  });
});
