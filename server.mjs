// Stdlib-only dev server: static files + optional Claude-backed /api/coach.
// Usage: npm start   (set ANTHROPIC_API_KEY to enable LLM feedback; the key never reaches the browser)
//        alternatively set COACH_PROXY_URL + COACH_TOKEN to go through a proxy that holds the key
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const ALLOWED = ["apps/", "dist/", "node_modules/ts-fsrs/dist/", "node_modules/pdfjs-dist/build/"];
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".map": "application/json",
};
const MODEL = process.env.COACH_MODEL ?? "claude-haiku-5-5";

// D21: practice language. Anything other than "fr" is English.
const REPLY_LANG = { en: "English", fr: "French" };
const normLang = (v) => (v === "fr" ? "fr" : "en");
const REPLY_RULE =
  "Reply in the language named on the 'Reply language' line (English if there is none), even when the material is in another language; translate what you use from it, and write quiz items (q and a) in that language too.";

const SYSTEM = {
  feedback:
    `You are a concise interview coach. The user answered, out loud, the interview question given as context. Reply in at most two short spoken sentences: one strength, one concrete improvement. No lists, no markdown. ${REPLY_RULE}`,
  question:
    `You are a concise study coach. Answer the user's question using the study material and any earlier Learner/Coach turns given as context. You may explain any term that appears in those earlier turns. If the learner says they have no idea, explain the point directly instead of refusing or asking them to guess. At most two short spoken sentences. No markdown. ${REPLY_RULE}`,
};

// Agent mode (D7): the model picks what happens next. Same text as the Worker's AGENT_SYSTEM.
export const AGENT_SYSTEM =
  "You are a concise voice study coach in a hands-free lesson. The context holds the study material and any earlier Learner/Coach turns; the user message is what the learner just said. Return JSON {text, action, items}. text: what you say aloud, at most two short spoken sentences, no markdown; empty if there is nothing to say. action: hold = you answered or asked something and the learner may follow up; continue = the learner is done or acknowledged, resume the lesson; quiz = test the learner now; repeat = re-read the current segment; skip = move to the next segment. Explain any term from the material or from earlier turns directly; if the learner says they have no idea, explain instead of refusing. For quiz, items may hold 1 to 3 {q, a} drawn from the earlier turns or the material, with short spoken answers; omit items to quiz on the segment's own facts. Reply in the language named on the 'Reply language' line (English if there is none), even when the material is in another language; translate what you use from it, and write quiz items (q and a) in that language too.";

const AGENT_ACTIONS = ["hold", "continue", "quiz", "repeat", "skip"];

export const AGENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["text", "action"],
  properties: {
    text: { type: "string" },
    action: { type: "string", enum: AGENT_ACTIONS },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["q", "a"],
        properties: { q: { type: "string" }, a: { type: "string" } },
      },
    },
  },
};

/** Clamp a model/proxy reply to { text, action, items? }; null when it has no string text. */
export function normaliseAgent(out) {
  if (out == null || typeof out !== "object" || typeof out.text !== "string") return null;
  const action = AGENT_ACTIONS.includes(out.action) ? out.action : "hold";
  const reply = { text: out.text.slice(0, 600), action };
  if (action === "quiz" && Array.isArray(out.items)) {
    const items = out.items
      .filter((i) => i != null && typeof i.q === "string" && i.q.length > 0 && typeof i.a === "string" && i.a.length > 0)
      .slice(0, 3)
      .map((i) => ({ q: i.q.slice(0, 200), a: i.a.slice(0, 200) }));
    if (items.length > 0) reply.items = items;
  }
  return reply;
}

/** Returns the coach's reply, or null (no key/proxy, bad input, upstream failure). */
export async function coach(
  body,
  fetchFn = fetch,
  key = process.env.ANTHROPIC_API_KEY,
  proxy = { url: process.env.COACH_PROXY_URL, token: process.env.COACH_TOKEN },
) {
  const { mode, utterance, context } = body ?? {};
  if (!Object.hasOwn(SYSTEM, mode) || typeof utterance !== "string" || typeof context !== "string") return null;
  const lang = normLang(body.lang);

  if (proxy?.url && proxy?.token) {
    const base = proxy.url.replace(/\/+$/, "");
    const res = await fetchFn(`${base}/v1/coach`, {
      method: "POST",
      headers: { "content-type": "application/json", "authorization": `Bearer ${proxy.token}` },
      body: JSON.stringify({ mode, utterance: utterance.slice(0, 2000), context: context.slice(0, 2000), lang }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.text === "string" ? data.text : null;
  }

  if (!key) return null;

  const res = await fetchFn("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 150,
      system: SYSTEM[mode],
      messages: [
        {
          role: "user",
          content: `Context: ${context.slice(0, 2000)}\n\nUser said: ${utterance.slice(0, 2000)}\nReply language: ${REPLY_LANG[lang]}`,
        },
      ],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.content?.find((c) => c.type === "text")?.text ?? null;
}

/** Agent mode: returns { text, action, items? } or null on any failure (caller falls back offline). */
export async function coachAgent(
  body,
  fetchFn = fetch,
  key = process.env.ANTHROPIC_API_KEY,
  proxy = { url: process.env.COACH_PROXY_URL, token: process.env.COACH_TOKEN },
) {
  try {
    const { utterance, context } = body ?? {};
    if (typeof utterance !== "string" || typeof context !== "string") return null;
    const u = utterance.slice(0, 2000);
    const c = context.slice(0, 2000);
    const lang = normLang(body.lang);

    if (proxy?.url && proxy?.token) {
      const base = proxy.url.replace(/\/+$/, "");
      const res = await fetchFn(`${base}/v1/coach`, {
        method: "POST",
        headers: { "content-type": "application/json", "authorization": `Bearer ${proxy.token}` },
        body: JSON.stringify({ mode: "agent", utterance: u, context: c, lang }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      return normaliseAgent(await res.json());
    }

    if (!key) return null;

    const res = await fetchFn("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 400,
        system: AGENT_SYSTEM,
        output_config: { format: { type: "json_schema", schema: AGENT_SCHEMA } },
        messages: [{ role: "user", content: `Context: ${c}\n\nUser said: ${u}\nReply language: ${REPLY_LANG[lang]}` }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const raw = data.content?.find((b) => b.type === "text")?.text;
    if (typeof raw !== "string") return null;
    return normaliseAgent(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Maps a URL path to a repo-relative file, or null if not servable. */
export function resolvePath(pathname) {
  let rel = posix.normalize(decodeURIComponent(pathname)).replace(/^\/+/, "");
  if (rel === "apps/coach" || rel === "apps/storybook") rel += "/";
  if (rel.endsWith("/")) rel += "index.html";
  if (rel.split("/").includes("..") || rel.includes("\\") || !ALLOWED.some((p) => rel.startsWith(p))) return null;
  return rel;
}

export const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "POST" && url.pathname === "/api/coach") {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 10_000) break;
      }
      const body = JSON.parse(raw || "{}");
      if (body?.mode === "agent") {
        const reply = await coachAgent(body).catch(() => null);
        res.writeHead(reply ? 200 : 503, { "content-type": "application/json" }).end(reply ? JSON.stringify(reply) : "");
        return;
      }
      const text = await coach(body).catch(() => null);
      res.writeHead(text ? 200 : 503, { "content-type": "application/json" }).end(text ? JSON.stringify({ text }) : "");
      return;
    }
    if (url.pathname === "/") {
      res.writeHead(302, { location: "/apps/coach/" }).end();
      return;
    }
    const rel = resolvePath(url.pathname);
    if (rel == null) {
      res.writeHead(404).end();
      return;
    }
    const file = await readFile(join(ROOT, rel));
    res.writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream" }).end(file);
  } catch {
    res.writeHead(404).end();
  }
});

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  server.listen(PORT, "127.0.0.1", () => {
    const llm = (process.env.COACH_PROXY_URL && process.env.COACH_TOKEN) ? "proxy" : process.env.ANTHROPIC_API_KEY ? "on" : "off (offline rules)";
    console.log(`Radio Coach on http://localhost:${PORT}  LLM: ${llm}`);
  });
}
