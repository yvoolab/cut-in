# LLM proxy — Architecture Design

## Context

The coach app's drill handler calls `/api/coach` (handled by `server.mjs`'s `coach()` function) whenever it needs LLM feedback or an answer to a free question.  That function already implements the two-tier priority chain:

1. **Proxy path** — when `COACH_PROXY_URL` and `COACH_TOKEN` are both set, `coach()` POSTs to `${COACH_PROXY_URL}/v1/coach` with `Authorization: Bearer ${COACH_TOKEN}`.  The proxy holds the Anthropic key; the local server never sees it.
2. **Direct path** — when `ANTHROPIC_API_KEY` is set (and the proxy is not configured), `coach()` calls `https://api.anthropic.com/v1/messages` directly.
3. **Offline** — when neither is set, `coach()` returns `null`; the drill handler silently falls back to rule-based grading/feedback.

The proxy is a **Cloudflare Worker** that already exists at `../ai-side-hustle/products/wp-alt-plugin/worker/worker.js` and exposes a `POST /v1/coach` route.  This spec covers the contract between `server.mjs` and the Worker, the Worker's auth and spend-cap behaviour, and the guard hook that prevents secrets from leaking into the repo.

---

## Data flow

```
browser
  │  POST /api/coach  { mode, utterance, context }
  ▼
server.mjs  coach()
  │
  ├─ COACH_PROXY_URL + COACH_TOKEN set?
  │     │  POST /v1/coach  Authorization: Bearer <COACH_TOKEN>
  │     ▼                  { mode, utterance[≤2000], context[≤2000] }
  │   Cloudflare Worker
  │     │  reads ANTHROPIC_KEY from Worker secret
  │     │  checks bearer token against COACH_TOKEN Worker secret
  │     │  checks spend counter ≤ MONTHLY_CAP_USD
  │     │  POST https://api.anthropic.com/v1/messages
  │     ▼
  │   { text: "…" }  (≤ 2 short sentences, plain text)
  │
  └─ ANTHROPIC_API_KEY set (no proxy)?
        │  POST https://api.anthropic.com/v1/messages  directly
        ▼
      { text: "…" }

  null on any failure → browser stays on offline rules, no user-visible error
```

---

## `server.mjs` — `coach()` function (P1, P2)

Already implemented.  The relevant logic:

```js
// Priority 1: proxy
if (proxy?.url && proxy?.token) {
  const res = await fetchFn(`${base}/v1/coach`, {
    method: "POST",
    headers: { "content-type": "application/json",
                "authorization": `Bearer ${proxy.token}` },
    body: JSON.stringify({ mode, utterance: utterance.slice(0, 2000),
                           context: context.slice(0, 2000) }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  return typeof data.text === "string" ? data.text : null;
}
// Priority 2: direct key
if (!key) return null;
// … call Anthropic directly
```

`server.mjs` reads `COACH_PROXY_URL` and `COACH_TOKEN` from `process.env` only; neither value is reachable from the browser.

---

## Cloudflare Worker — `POST /v1/coach` route (P3, P4, P5, P6)

Lives in the existing Worker at `../ai-side-hustle/products/wp-alt-plugin/worker/worker.js`.

### Request validation (P5)

Accept only:

| field | type | constraint |
|---|---|---|
| `mode` | string | must be `"feedback"` or `"question"` |
| `utterance` | string | truncated to 2 000 chars |
| `context` | string | truncated to 2 000 chars |

Any extra fields, missing required fields, or an unknown `mode` → `400 Bad Request`.  The Worker never accepts a `system` prompt from the caller.

### Auth (P3)

The Worker reads `COACH_TOKEN` from its own secrets store.  On every request:

1. Parse `Authorization: Bearer <token>` header.
2. Compare with the stored `COACH_TOKEN` using a constant-time comparison.
3. If absent, malformed, or wrong → `401 Unauthorized`, do not call the model.

No CORS headers are emitted — the route is server-to-server only.

### Spend cap (P4)

The Worker maintains a shared monthly spend counter in **Workers KV** (or Durable Objects, depending on the existing Worker's infrastructure) under the key `spend:YYYY-MM`.

On every successful model call:

1. Read current spend from KV.
2. If `spend >= MONTHLY_CAP_USD` → return `503 { "error": "service_paused" }` without calling the model.
3. Call the model.
4. Add the metered cost of the call (input + output tokens × per-token price) to the counter atomically.

The cap is shared across all routes in the same Worker (P4: "shares one monthly spend counter with its other routes").

### System prompts (P5, P6)

The Worker holds both system prompts — identical to the ones already in `server.mjs`:

```js
const SYSTEM = {
  feedback: "You are a concise interview coach. The user answered, out loud, the interview question given as context. Reply in at most two short spoken sentences: one strength, one concrete improvement. No lists, no markdown.",
  question:  "You are a concise study coach. Answer the user's question using the study material given as context. At most two short spoken sentences. No markdown.",
};
```

`max_tokens: 300` through the Worker's `claude()` helper (JSON schema `{text}`).  Response body: `{ "text": "<plain text>" }`.

---

## Guard hook — `.kiro/hooks/guards.json` + `block-secrets.mjs` (P7)

A `PreToolUse` hook on `fs_write` that scans the content being written for patterns that indicate a secret:

| pattern | rationale |
|---|---|
| `sk-ant-[A-Za-z0-9]` | Anthropic API key prefix |
| `-----BEGIN .* PRIVATE KEY-----` | PEM private key |
| `COACH_TOKEN=\S` | literal assignment (`.env`-style) |

If a match is found the hook exits with code 2 (block), writing a short explanation to stderr.  The hook is a shell command (`grep` or `node -e`) and does **not** require a new npm dependency.

---

## Environment variables summary

| Variable | Where it lives | Purpose |
|---|---|---|
| `COACH_PROXY_URL` | local `.env` / shell | URL of the Cloudflare Worker |
| `COACH_TOKEN` | local `.env` / shell | Bearer token sent to the Worker |
| `ANTHROPIC_API_KEY` | local `.env` / shell | Direct-path key (no proxy) |
| `COACH_TOKEN` (Worker secret) | Cloudflare dashboard | Expected bearer token in the Worker |
| `ANTHROPIC_KEY` (Worker secret) | `wrangler secret put` | Anthropic key held only by the Worker |
| `MONTHLY_CAP_USD` (Worker var, wrangler.toml) | repo | Spend ceiling |

---

## Testing strategy

- **`server.test.ts`** (already exists) covers every branch of `coach()`: no key → null; key only → direct Anthropic call; proxy set → calls proxy URL with correct headers and no `system` field; proxy non-ok → null; url without token → falls back to key.
- **Worker unit tests** (to be added in the Worker repo) cover: missing token → 401; wrong token → 401; bad mode → 400; extra fields → 400; spend at cap → 503; successful call → `{ text }`.
- **The hook** is tested by attempting to write a file containing a fake key pattern and asserting the write is blocked.

## Review notes (applied 2026-11-07)

Generated by Kiro from the requirements; no adjustments needed before implementation — `server.mjs` and its tests are already done.
