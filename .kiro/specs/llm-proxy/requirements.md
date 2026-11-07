# LLM proxy requirements

Optional LLM feedback for the coach app (see coach C6) without the Anthropic key ever living on the user's machine, in the browser, or in this repo.

## P1 Key custody
The Anthropic key SHALL live only as a secret of the proxy (a Cloudflare Worker). It SHALL never be sent to the browser, written to the repo, or logged.

## P2 Server path order
WHEN `COACH_PROXY_URL` and `COACH_TOKEN` are both set THE local server SHALL send `/api/coach` requests to `${COACH_PROXY_URL}/v1/coach` with `authorization: Bearer ${COACH_TOKEN}`.
ELSE WHEN `ANTHROPIC_API_KEY` is set THE local server SHALL call the Anthropic Messages API directly.
ELSE THE local server SHALL answer 503 and the page SHALL stay on offline rules without telling the user anything broke.

## P3 Proxy auth
The proxy SHALL reject a missing or wrong bearer token, or an unset `COACH_TOKEN`, with 401 and SHALL NOT call the model. The route is server-to-server only: no CORS headers.

## P4 Spend cap
The proxy SHALL share one monthly spend counter with its other routes and SHALL answer 503 `service_paused` once spend reaches `MONTHLY_CAP_USD`. Every call SHALL add its metered cost to that counter.

## P5 Not a general-purpose proxy
The proxy SHALL hold the system prompts itself and accept only `mode` in {`feedback`, `question`} plus `utterance` and `context` strings (each cut to 2000 characters); anything else is 400. Clients cannot send their own system prompt.

## P6 Short spoken replies
Replies SHALL be at most two short sentences, plain text, suitable for TTS.

## P7 Guard in the workflow
A Kiro PreToolUse hook SHALL block any agent file write that contains an Anthropic key, a PEM private key or a `COACH_TOKEN=` value.
