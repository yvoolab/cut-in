// Front Worker for the public Cut In site: static assets + POST /api/coach.
// The upstream token (env.COACH_TOKEN) is only ever sent to COACH_UPSTREAM, never to the client.

const MAX_BODY_BYTES = 10_000;
const MODES = ["feedback", "question", "agent", "generate", "story"];
const UPSTREAM_TIMEOUT_MS = 10_000;
const GENERATE_TIMEOUT_MS = 40_000;
/** Utterance cap per mode; anything else gets the default. */
const UTTERANCE_CAPS = { generate: 120, story: 200 };
const DEFAULT_UTTERANCE_CAP = 2000;

const normLang = (v) => (v === "fr" ? "fr" : "en");
const empty = (status, headers) => new Response(null, { status, headers });

/** Parses and validates the request body like server.mjs; returns the upstream payload or null. */
async function readBody(request) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return null;
  let body;
  try {
    body = JSON.parse(raw || "{}");
  } catch {
    return null;
  }
  if (body == null || typeof body !== "object") return null;
  const { mode, utterance, context } = body;
  if (!MODES.includes(mode) || typeof utterance !== "string" || typeof context !== "string") return null;
  return { mode, utterance: utterance.slice(0, UTTERANCE_CAPS[mode] ?? DEFAULT_UTTERANCE_CAP), context: context.slice(0, 2000), lang: normLang(body.lang) };
}

async function handleCoach(request, env) {
  if (request.method !== "POST") return empty(405, { allow: "POST" });

  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.RL.limit({ key: ip });
  if (!success) return empty(429);

  const payload = await readBody(request);
  if (payload == null) return empty(400);

  try {
    const init = {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.COACH_TOKEN}` },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(payload.mode === "generate" ? GENERATE_TIMEOUT_MS : UPSTREAM_TIMEOUT_MS),
    };
    // A Worker cannot fetch another Worker's workers.dev URL on the same account: use the service binding when present.
    const base = String(env.COACH_UPSTREAM ?? "").replace(/\/+$/, "");
    const res = env.MLAT ? await env.MLAT.fetch("https://mlat-api/v1/coach", init) : await fetch(`${base}/v1/coach`, init);
    if (res.status !== 200) return empty(503);
    const text = await res.text();
    if (env.COACH_TOKEN && text.includes(env.COACH_TOKEN)) return empty(503);
    JSON.parse(text);
    return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
  } catch {
    return empty(503);
  }
}

export async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api/coach") return handleCoach(request, env);
  if (url.pathname === "/") return empty(302, { location: "/apps/coach/" });
  return env.ASSETS.fetch(request);
}

export default { fetch: handle };
