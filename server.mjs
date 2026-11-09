// Stdlib-only dev server: static files + optional Claude-backed /api/coach.
// Usage: npm start   (set ANTHROPIC_API_KEY to enable LLM feedback; the key never reaches the browser)
//        alternatively set COACH_PROXY_URL + COACH_TOKEN to go through a proxy that holds the key
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const PORT = Number(process.env.PORT ?? 8787);
const ALLOWED = ["apps/", "dist/", "node_modules/ts-fsrs/dist/"];
const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".map": "application/json",
};
const MODEL = process.env.COACH_MODEL ?? "claude-haiku-5-5";

const SYSTEM = {
  feedback:
    "You are a concise interview coach. The user answered, out loud, the interview question given as context. Reply in at most two short spoken sentences: one strength, one concrete improvement. No lists, no markdown.",
  question:
    "You are a concise study coach. Answer the user's question using the study material and any earlier Learner/Coach turns given as context. You may explain any term that appears in those earlier turns. If the learner says they have no idea, explain the point directly instead of refusing or asking them to guess. At most two short spoken sentences. No markdown.",
};

/** Returns the coach's reply, or null (no key/proxy, bad input, upstream failure). */
export async function coach(
  body,
  fetchFn = fetch,
  key = process.env.ANTHROPIC_API_KEY,
  proxy = { url: process.env.COACH_PROXY_URL, token: process.env.COACH_TOKEN },
) {
  const { mode, utterance, context } = body ?? {};
  if (!Object.hasOwn(SYSTEM, mode) || typeof utterance !== "string" || typeof context !== "string") return null;

  if (proxy?.url && proxy?.token) {
    const base = proxy.url.replace(/\/+$/, "");
    const res = await fetchFn(`${base}/v1/coach`, {
      method: "POST",
      headers: { "content-type": "application/json", "authorization": `Bearer ${proxy.token}` },
      body: JSON.stringify({ mode, utterance: utterance.slice(0, 2000), context: context.slice(0, 2000) }),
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
      messages: [{ role: "user", content: `Context: ${context.slice(0, 2000)}\n\nUser said: ${utterance.slice(0, 2000)}` }],
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.content?.find((c) => c.type === "text")?.text ?? null;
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
      const text = await coach(JSON.parse(raw || "{}")).catch(() => null);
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
