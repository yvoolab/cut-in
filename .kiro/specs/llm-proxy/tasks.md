# LLM proxy — Implementation Tasks

Each task is small enough to complete and review in one sitting.
Requirement IDs refer to `.kiro/specs/llm-proxy/requirements.md`.

---

## Local server — priority chain

**P-T1** — [x] Implement the two-tier priority chain in `server.mjs` `coach()`: when `COACH_PROXY_URL` and `COACH_TOKEN` are both set, POST to `${COACH_PROXY_URL}/v1/coach` with `Authorization: Bearer ${COACH_TOKEN}` and body `{ mode, utterance[≤2000], context[≤2000] }`; when only `ANTHROPIC_API_KEY` is set, call Anthropic directly; otherwise return `null`. The Anthropic key is read from `process.env` only and is never forwarded to the browser.
_Req: P1, P2_
_Test: `apps/coach/src/__tests__/server.test.ts`_

---

## Cloudflare Worker — auth

**P-T2** — [x] Add bearer-token auth to the `POST /v1/coach` route in the Worker: read `COACH_TOKEN` from Workers secrets; parse `Authorization: Bearer <token>`; reject missing, malformed, or wrong token with `401` without calling the model. Emit no CORS headers.
_Req: P3_
_Test: `ai-side-hustle/products/wp-alt-plugin/worker/worker.test.mjs` (17/17)_

---

## Cloudflare Worker — request validation

**P-T3** — [x] Validate the request body in `POST /v1/coach`: accept only `mode ∈ {"feedback","question"}`, `utterance` (string, truncate to 2 000 chars), `context` (string, truncate to 2 000 chars); reject wrong types or an unknown mode with `400`; any other field is ignored, so a caller-supplied `system` is never used. The Worker holds the system prompts.
_Req: P5_
_Test: `ai-side-hustle/products/wp-alt-plugin/worker/worker.test.mjs` (17/17)_

---

## Cloudflare Worker — spend cap

**P-T4** — [x] Implement the monthly spend counter in the Worker: read `spend:YYYY-MM` from KV; if `spend >= MONTHLY_CAP_USD` return `503 { "error": "service_paused" }`; after a successful model call add the metered token cost to the counter. Counter is shared with the Worker's other routes.
_Req: P4_
_Test: `ai-side-hustle/products/wp-alt-plugin/worker/worker.test.mjs` (17/17)_

---

## Cloudflare Worker — reply format

**P-T5** — [x] Wire the `POST /v1/coach` handler to call the Anthropic Messages API (`claude-haiku-5-5`, `max_tokens: 300`, via the Worker's existing `claude()` helper with a `{text}` JSON schema) using the Worker-held system prompts, and return `{ "text": "<plain text>" }`. Replies are at most two short sentences, plain text, suitable for TTS.
_Req: P5, P6_
_Test: `ai-side-hustle/products/wp-alt-plugin/worker/worker.test.mjs` (17/17)_

---

## Cloudflare Worker — live deploy

**P-T6** — [ ] Deploy the updated Worker (P-T2 through P-T5) to Cloudflare and set the new Worker secret `COACH_TOKEN` (the key secret `ANTHROPIC_KEY` and the `MONTHLY_CAP_USD` var already exist). Needs Del's go-ahead: the first live call spends real money. Smoke-test with `curl` from the local machine: correct token → `{ text }`, wrong token → `401`, bad mode → `400`.
_Req: P1, P2, P3, P4, P5, P6_

---

## Guard hook

**P-T7** — [x] `.kiro/hooks/guards.json` + `block-secrets.mjs`: a `PreToolUse` hook (matcher `fs_write`) whose `command` action scans stdin for `sk-ant-[A-Za-z0-9]`, `-----BEGIN .* PRIVATE KEY-----`, or `COACH_TOKEN=\S`; exits 2 with a short message to stderr if found, 0 otherwise. No new npm dependency.
_Req: P7_
_Test: `node .kiro/hooks/block-secrets.mjs --selftest`; verified live in `kiro-cli --v3` (a fake key write was blocked)_
