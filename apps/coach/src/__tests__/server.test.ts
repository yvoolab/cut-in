import { describe, it, expect } from "vitest";

type ServerModule = {
  resolvePath(p: string): string | null;
  coach(body: unknown, fetchFn: typeof fetch, key: string | undefined): Promise<string | null>;
};
const SERVER: string = "../../../../server.mjs";
const m = (await import(SERVER)) as ServerModule;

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
    expect(await m.coach(body, stub, undefined)).toBeNull();
    expect(await m.coach({ ...body, mode: "toString" }, stub, "k")).toBeNull();
    expect(await m.coach(body, stub, "k")).toBe("Nice.");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0]!.headers["x-api-key"]).toBe("k");
  });
});
