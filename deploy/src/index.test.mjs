// Run with: node --test deploy/src/index.test.mjs
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import worker, { handle } from "./index.js";
import { buildSite } from "../../scripts/build-site.mjs";

const TOKEN = "sekrit-token-123";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeEnv({ allow = true } = {}) {
  const calls = { rl: [], assets: [] };
  return {
    calls,
    env: {
      COACH_TOKEN: TOKEN,
      COACH_UPSTREAM: "https://upstream.example",
      ASSETS: { fetch: async (req) => (calls.assets.push(new URL(req.url).pathname), new Response("asset", { status: 200 })) },
      RL: { limit: async ({ key }) => (calls.rl.push(key), { success: allow }) },
    },
  };
}

function stubFetch(responder) {
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), init });
    return responder(url, init);
  };
  return seen;
}

const post = (body, headers = {}) =>
  new Request("https://site.example/api/coach", {
    method: "POST",
    headers: { "CF-Connecting-IP": "1.2.3.4", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const good = { mode: "feedback", utterance: "hi", context: "ctx", lang: "fr" };

test("GET / redirects to /apps/coach/", async () => {
  const { env } = makeEnv();
  const res = await handle(new Request("https://site.example/"), env);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/apps/coach/");
});

test("other paths go to ASSETS", async () => {
  const { env, calls } = makeEnv();
  const res = await worker.fetch(new Request("https://site.example/apps/storybook/"), env);
  assert.equal(await res.text(), "asset");
  assert.deepEqual(calls.assets, ["/apps/storybook/"]);
});

test("forwards body with lang and bearer token, passes 200 JSON through", async () => {
  const { env, calls } = makeEnv();
  const seen = stubFetch(() => new Response(JSON.stringify({ text: "well done" }), { status: 200 }));
  const res = await handle(post(good), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/json");
  assert.deepEqual(await res.json(), { text: "well done" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://upstream.example/v1/coach");
  assert.equal(seen[0].init.headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(JSON.parse(seen[0].init.body), good);
  assert.deepEqual(calls.rl, ["1.2.3.4"]);
});

test("uses the MLAT service binding when present, not global fetch", async () => {
  const { env } = makeEnv();
  const bound = [];
  env.MLAT = {
    fetch: async (url, init) => (bound.push({ url: String(url), init }), new Response(JSON.stringify({ text: "via binding" }), { status: 200 })),
  };
  const seen = stubFetch(() => new Response("{}", { status: 200 }));
  const res = await handle(post(good), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "via binding" });
  assert.equal(seen.length, 0);
  assert.equal(bound.length, 1);
  assert.equal(bound[0].url, "https://mlat-api/v1/coach");
  assert.equal(bound[0].init.headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(JSON.parse(bound[0].init.body), good);
});

test("unknown lang becomes en; agent mode accepted", async () => {
  const { env } = makeEnv();
  const seen = stubFetch(() => new Response("{}", { status: 200 }));
  await handle(post({ ...good, mode: "agent", lang: "de" }), env);
  assert.deepEqual(JSON.parse(seen[0].init.body), { ...good, mode: "agent", lang: "en" });
});

test("generate mode is accepted, topic cut to 120 chars, upstream JSON passed through", async () => {
  const { env } = makeEnv();
  const draft = { items: [{ q: "What is RAG?", a: "Retrieval augmented generation." }] };
  const seen = stubFetch(() => new Response(JSON.stringify(draft), { status: 200 }));
  const res = await handle(post({ mode: "generate", utterance: "x".repeat(300), context: "", lang: "en" }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), draft);
  assert.deepEqual(JSON.parse(seen[0].init.body), { mode: "generate", utterance: "x".repeat(120), context: "", lang: "en" });
});

test("story mode is accepted, utterance cut to 200 chars, reply passed through (S8)", async () => {
  const { env } = makeEnv();
  const seen = stubFetch(() => new Response(JSON.stringify({ text: "What a clever idea!" }), { status: 200 }));
  const res = await handle(post({ mode: "story", utterance: "y".repeat(500), context: "The Lost Lantern", lang: "en" }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { text: "What a clever idea!" });
  assert.equal(seen.length, 1);
  assert.deepEqual(JSON.parse(seen[0].init.body), { mode: "story", utterance: "y".repeat(200), context: "The Lost Lantern", lang: "en" });

  // Exactly 200 characters are kept whole; other modes keep their own caps.
  const at = stubFetch(() => new Response("{}", { status: 200 }));
  await handle(post({ mode: "story", utterance: "z".repeat(200), context: "", lang: "en" }), env);
  assert.equal(JSON.parse(at[0].init.body).utterance.length, 200);
  const fb = stubFetch(() => new Response("{}", { status: 200 }));
  await handle(post({ ...good, utterance: "y".repeat(500) }), env);
  assert.equal(JSON.parse(fb[0].init.body).utterance.length, 500);
});

test("rejects invalid bodies with 400 and no upstream call", async () => {
  const { env } = makeEnv();
  const seen = stubFetch(() => new Response("{}", { status: 200 }));
  const bad = [
    "not json",
    { ...good, mode: "nope" },
    { ...good, utterance: 5 },
    { ...good, context: null },
    { mode: "feedback" },
    { ...good, context: "x".repeat(10_001) },
  ];
  for (const b of bad) assert.equal((await handle(post(b), env)).status, 400, JSON.stringify(b).slice(0, 40));
  assert.equal(seen.length, 0);
});

test("wrong method on /api/coach is 405", async () => {
  const { env } = makeEnv();
  const res = await handle(new Request("https://site.example/api/coach"), env);
  assert.equal(res.status, 405);
});

test("over the rate limit returns 429 without calling upstream", async () => {
  const { env } = makeEnv({ allow: false });
  const seen = stubFetch(() => new Response("{}", { status: 200 }));
  assert.equal((await handle(post(good), env)).status, 429);
  assert.equal(seen.length, 0);
});

test("upstream errors, timeouts and bad JSON map to 503 with empty body", async () => {
  const { env } = makeEnv();
  for (const responder of [
    () => new Response("boom", { status: 500 }),
    () => new Response("{}", { status: 429 }),
    () => new Response("{}", { status: 204 }),
    () => new Response("<html>", { status: 200 }),
    () => {
      throw new Error("network down");
    },
  ]) {
    stubFetch(responder);
    const res = await handle(post(good), env);
    assert.equal(res.status, 503);
    assert.equal(await res.text(), "");
  }
});

test("never leaks the token in any response", async () => {
  const { env } = makeEnv();
  stubFetch(() => new Response(JSON.stringify({ text: `echo ${TOKEN}` }), { status: 200 }));
  const responses = [
    await handle(post(good), env),
    await handle(post("nope"), env),
    await handle(new Request("https://site.example/api/coach"), env),
  ];
  for (const r of responses) {
    assert.ok(!(await r.text()).includes(TOKEN));
    assert.ok(![...r.headers.values()].some((v) => v.includes(TOKEN)));
  }
});

test("build script copies allowed paths only", () => {
  const root = mkdtempSync(join(tmpdir(), "site-root-"));
  const out = join(root, "deploy", "public");
  const put = (rel, text = "x") => {
    const f = join(root, ...rel.split("/"));
    mkdirSync(join(f, ".."), { recursive: true });
    writeFileSync(f, text);
  };
  try {
    put("apps/coach/index.html", "<html>");
    put("apps/coach/src/main.ts");
    put("apps/coach/src/__tests__/a.test.ts");
    put("apps/coach/src/__tests__/helper.js");
    put("apps/coach/.env", "KEY=1");
    put("dist/apps/coach/src/main.js", "js");
    put("dist/apps/coach/src/main.js.map");
    put("dist/apps/coach/src/main.d.ts");
    put("node_modules/ts-fsrs/dist/index.mjs", "fsrs");
    put("node_modules/ts-fsrs/dist/index.mjs.map");
    put("node_modules/ts-fsrs/package.json");
    put("node_modules/pdfjs-dist/build/pdf.mjs", "pdf");
    put("node_modules/pdfjs-dist/web/viewer.html");
    put("node_modules/typescript/lib/tsc.js");
    put("server.mjs", "SECRET");
    put(".env", "ANTHROPIC_API_KEY=x");
    put("README.md");

    const copied = buildSite(root, out);
    assert.deepEqual(copied, ["apps", "dist", "node_modules/ts-fsrs/dist", "node_modules/pdfjs-dist/build"]);

    for (const f of [
      "apps/coach/index.html",
      "dist/apps/coach/src/main.js",
      "node_modules/ts-fsrs/dist/index.mjs",
      "node_modules/pdfjs-dist/build/pdf.mjs",
    ]) {
      assert.ok(existsSync(join(out, ...f.split("/"))), `missing ${f}`);
    }
    assert.equal(readFileSync(join(out, "apps", "coach", "index.html"), "utf8"), "<html>");
    for (const f of [
      "apps/coach/src/main.ts",
      "apps/coach/src/__tests__",
      "apps/coach/.env",
      "dist/apps/coach/src/main.js.map",
      "dist/apps/coach/src/main.d.ts",
      "node_modules/ts-fsrs/dist/index.mjs.map",
      "node_modules/ts-fsrs/package.json",
      "node_modules/pdfjs-dist/web",
      "node_modules/typescript",
      "server.mjs",
      ".env",
      "README.md",
    ]) {
      assert.ok(!existsSync(join(out, ...f.split("/"))), `should not copy ${f}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
