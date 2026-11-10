# Drill-down — Architecture Design

## Context

Today a revise-mode question is answered once and `finishTurn()` immediately resumes playback (`skeleton.ts` `handleDrillTurn`). The coach also sends only the segment text as `context`, and quizzes only from `afterChunkEnded`, one card per chunk end. The drill-down requirements (D1–D6) turn that into a loop: ask → answer → keep listening → ask about the answer → "test me".

Smallest change that meets D1–D6:

- Skeleton gets three generic, optional hooks. Apps that use none of them behave exactly as today.
- All thread, "test me" and context-packing logic lives in `apps/coach` (steering: app logic never leaks into `skeleton/`).
- `server.mjs` gets one prompt edit.
- No Worker change, no new dependency, no new state-machine state or event (DRILL already accepts `speech_start` and `drill_done`).

---

## Components

### `skeleton/src/types.ts` — three optional additions

```ts
interface DrillResult {
  …
  /** Keep listening for a follow-up after responseText instead of resuming. (D1) */
  holdForFollowUp?: boolean;
  /**
   * Quiz now: after responseText, ask these cards one per turn (upserted first),
   * then any other due cards, then resume. (D4)
   */
  quizNow?: ReviewItem[];
}

interface DrillHandler {
  handle(…): Promise<DrillResult>;
  /** Called once when playback resumes after a drill turn/thread/quiz. (D2) */
  onResume?(): void;
}
```

`SkeletonOptions` gains `followUpMs?: number` (default 6000), next to `reviewTimeoutMs`. `index.ts` already re-exports `DrillResult` / `DrillHandler`; nothing to add there.

### `skeleton/src/skeleton.ts` — one shared "answer window", one quiz queue

**Answer window.** `afterChunkEnded` already does: speak → `startEarlyTranscript()` → arm `reviewTimer` → on timeout abort ASR, clear `transcript`, act. Extract that tail into a helper and reuse it for D1:

```ts
function armAnswerWindow(myTurn: number, ms: number, onTimeout: () => void): void {
  startEarlyTranscript();                       // T-T5: recognition starts now
  reviewTimer = setTimeout(() => {
    if (myTurn !== turn || state !== "DRILL") return;
    asr.abort(); transcript = null; pendingReview = null;
    onTimeout();
  }, ms);
}
```

Barge-in inside the window needs no new code: the `speechstart` handler already does `cancelSpeech()` + `clearReviewTimer()` for DRILL, goes to LISTEN, and reuses the early `transcript` (T-T5).

**D1 hold.** In `handleDrillTurn`, after the response is spoken and the stale-turn guard passes:

```ts
if (holdForFollowUp && review == null) armAnswerWindow(myTurn, followUpMs, finishTurn);
else finishTurn();
```

State stays DRILL the whole time. "carry on" / "continue" / "next" needs no skeleton code: the app answers it without `holdForFollowUp`, so `finishTurn()` runs as today. An empty follow-up (ASR heard nothing) also ends in `finishTurn()` via the existing `utterance.length === 0` branch.

**D2 hook.** `finishTurn()` calls `adapter.drill.onResume?.()` when it actually resumes playback. This is the only way the app learns the thread ended, including by the 6 s timeout.

**D4 quiz.** A small queue replaces "one card per chunk end" only when `quizNow` is present:

```ts
let quiz: { queue: ReviewItem[]; asked: Set<string>; left: number } | null = null;   // left starts at 5
```

- On a result with `quizNow`: upsert the items, set `quiz = { queue: [...quizNow], asked: new Set(), left: 5 }`.
- `finishTurn()` first calls `nextQuizCard()`: shift the queue; if empty, take `reviewStore.nextDue()`; stop if `null`, if its id is already in `asked`, or if `left === 0`. If a card is found, call `askReview(card)` (below) and return, so state stays DRILL and playback stays paused. Otherwise clear `quiz`, call `onResume`, and run the existing `drill_done` + save + `player.resume()`.
- `askReview(card)` is the existing body of `afterChunkEnded` after `send("review_due")`: `++turn`, set `pendingReview`, speak the question, `armAnswerWindow(myTurn, reviewTimeoutMs, onTimeout)`. `afterChunkEnded` calls it too. On timeout, or on an empty answer, the quiz is cancelled (`quiz = null`) before `finishTurn()`, so a learner who walks away is not nagged through five questions. The timed-out card is still rated Again, as today.
- Answers are graded exactly as today: `adapter.drill.handle(utterance, { review })` → `grade`.

Why an explicit list and not "mark segment facts due": `nextDue()` returns the *earliest* due card, and cards just upserted are the *latest*, so older backlog cards would come first. Why include cards already rated: "test me" on a segment already quizzed should still ask it.

### `apps/coach/src/thread.ts` — new, pure

```ts
export interface Turn { learner: string; coach: string }
export function packContext(segmentText: string, turns: Turn[], max = 2000): string
```

Output: `segmentText`, then `\n\nLearner: …\nCoach: …` per turn, oldest first. While `length > max`, drop the oldest turn. If no turns are left and the segment text alone exceeds `max`, slice the segment text. The result is always ≤ `max`, so the later `.slice(0, 2000)` in `server.mjs` (which would cut the newest turns) never bites.

### `apps/coach/src/drill.ts` — thread, hold, "test me"

`CoachDrillHandler` gets `private thread: Turn[] = []` and `onResume() { this.thread = []; }`. In `handle`, revise mode, in this order:

1. `review` present → `answerReview` (unchanged).
2. `REPEAT` (unchanged), `NEXT` ≤ 6 words (unchanged; no hold, so it ends the thread).
3. NEW `TEST_ME = /\b(test|quiz) me\b/i` and ≤ 6 words, revise mode only. Facts of the current segment mapped to `ReviewItem`s with the same ids as today (`${pack.id}:${i}:${k}`). If there are facts: `{ responseText: "Okay, quiz time.", quizNow: items }`. If none: `{ responseText: "Nothing to test on yet. Carrying on." }`. Only segment facts trigger a quiz, so "other due cards" are asked only after them (limitation, kept for minimalism).
4. Interview mode unchanged.
5. Revise question: `isQuestion = QUESTION.test(u) || this.thread.length > 0`. While a thread is open, anything that is not control speech is a question ("explain that", "I have no idea, just tell me"). If `isQuestion`: `askCoach(…, { mode: "question", utterance, context: packContext(seg.text, this.thread) })`. On an answer: push `{ learner: utterance, coach: answer }` and return `{ responseText: answer, holdForFollowUp: true }`.
6. Offline / LLM failure on a question: existing fallback result plus `holdForFollowUp: true` when `isQuestion` (D5). No turn is pushed since there is no useful coach text.

Thread lifetime: first question → `onResume()`. Barge-in during the follow-up replays nothing special; the thread just keeps growing, capped by `packContext`.

### `server.mjs` — prompt only (D3)

`SYSTEM.question` becomes: answer the learner's question using the study material and the earlier Learner/Coach turns in the context; may explain any term that appears there; if the learner says they have no idea, explain directly rather than refusing; at most two short spoken sentences; no markdown. `coach()` itself is unchanged; the request shape `{ mode, utterance, context }` is unchanged.

Limit to state plainly: the proxy path sends no system prompt (the Worker owns it), so with `COACH_PROXY_URL` set, D3 is only as good as the Worker's own prompt. Out of scope here by the "no Worker change" constraint; D1, D2, D4 work either way because they are in the client.

---

## Timing diagram

```
D1/D2 — follow-up window (6 s, state stays DRILL)

  PLAY ─ speechstart ─ LISTEN ─ speechend ─ DRILL
                                             │ handle("what's an API?")  → answer, hold
                                             │ speak(answer)
                                             │ armAnswerWindow(6 s): ASR starts NOW
                                             ├─ speechstart → LISTEN → speechend → DRILL
                                             │     handle("and a rate limit?") context = segment + turn 1
                                             │     speak(answer 2) → window again …
                                             ├─ "carry on" → handle → no hold → finishTurn → onResume (thread cleared) → PLAY
                                             └─ 6 s silence → abort ASR → finishTurn → onResume → PLAY

D4 — "test me" (state stays DRILL until the last answer)

  … DRILL: handle("test me") → { responseText, quizNow: [f0, f1] }
           speak("Okay, quiz time.") → finishTurn → nextQuizCard = f0
           askReview(f0): speak(q) → armAnswerWindow(8 s) → answer → graded → finishTurn → f1 → …
           queue empty → nextDue() (≤ 5 cards total) → null → onResume → PLAY
```

## State machine interaction

No change to `state-machine.ts`. Used transitions: `LISTEN→DRILL` (`speech_end`), `DRILL→LISTEN` (`speech_start`, barge-in on answer or question), `DRILL→PLAY` (`drill_done`, only when the loop ends). `review_due` (`PLAY→DRILL`) is still sent only by `afterChunkEnded`; "test me" is already in DRILL.

## Error and edge handling

- Barge-in while the answer or a quiz question is being spoken: `turn` changes, the stale guard skips arming the window; the existing LISTEN path takes over.
- Browser ends the early recognition on its own silence (~8 s) before the 6 s window closes: not possible with 6 s; for the 8 s quiz window the existing self-null (case a) applies.
- `handle()` throws: `responseText = ""`, no hold, `finishTurn()` as today.
- `dispose()` clears the timer and bumps `turn`; also sets `quiz = null`.

---

## Testing strategy

**Skeleton — `skeleton/src/__tests__/drill-down.test.ts`** (new; reuses the stub style of `early-asr.test.ts`, short `followUpMs` / `reviewTimeoutMs`):
- Result with `holdForFollowUp`: after `speak(answer)` no `drill_done`, state stays `DRILL`, `chunk` not resumed, recognition started before any `speechstart`.
- 6 s (shortened) silence → ASR aborted, `onResume` called once, playback resumes.
- Follow-up spoken in the window → handler called a second time; early recognition reused (one instance).
- Result without `holdForFollowUp` → identical to today (resume immediately, no recognition started, `onResume` still called once).
- `quizNow` with two items → both asked in order, graded with `{ review }`, then resume; `onResume` once; an unanswered question cancels the rest.

**App — `apps/coach/src/__tests__/coach.test.ts`** (extend) and **`thread.test.ts`** (new):
- `packContext`: includes the turns in order, drops oldest first, never exceeds 2000, still ≤ 2000 for an oversized segment.
- Handler: second question's `context` contains the first `Learner:` / `Coach:` turns (captured from the stub `fetch` body); `onResume()` clears them; question answer carries `holdForFollowUp`; offline question also carries it; "carry on" does not; "test me" returns `quizNow` with the segment facts and no LLM call; "test me" with no facts does not.

**Server — `apps/coach/src/__tests__/server.test.ts`** (extend): with a key and a stub fetch, the `question` system prompt allows earlier turns and "no idea", keeps the two-sentence limit; `feedback` prompt unchanged.

**Human check, once, headphones:** ask → follow up on a word in the answer → "test me" → answer both → lesson resumes; then ask and stay silent 6 s → lesson resumes.

---
---

# Part 2 — the model decides (D7) and session review (D8)

Requirements: `requirements.md` Part 2 (D7–D9). Part 1 above is the machinery and stays; Part 2 adds (a) a third Worker/server mode `agent` whose reply picks one of five actions that map onto the Part 1 machinery, and (b) a session review loop in the skeleton. Where Part 1 says "no Worker change", Part 2 supersedes it for exactly one new mode.

## P2.1 What is reused, what is new

| Need | Reused | New |
|---|---|---|
| hold / follow-up window (D1) | `holdForFollowUp` | — |
| quiz now (D4) | `quizNow` queue, 5-question cap | model-supplied items → `ReviewItem`s |
| skip | `contentChanged` (drops the interrupted chunk, `resume()` fetches the next segment) | — |
| repeat | seg text spoken | `contentChanged` so the interrupted chunk is not read a second time |
| continue | `finishTurn()` | — |
| thread memory (D2) | `packContext`, `onResume` | — |
| model call | `/api/coach` route, proxy path, 3 s timeout, offline fallback | `mode: "agent"`, `askAgent`, `parseAgentReply` |
| session review (D8) | answer window, `quizNow`-style queue, `followUpMs` | stats in `rate()`, `content-ended` event, three optional fields |

Skeleton changes for D7: none. Everything for D7 is in `apps/coach`, `server.mjs` and the Worker.

## P2.2 Wire contract (D7)

Request (unchanged shape): `{ mode: "agent", utterance, context }`, `context` = `packContext(seg.text, thread)` (≤ 2000 chars). The caller never sends a system prompt.

Response: `{ text: string, action: "hold"|"continue"|"quiz"|"repeat"|"skip", items?: { q: string, a: string }[] }`.

JSON schema used for structured output (Worker and `server.mjs` direct path, same object):

```
{ type: "object", additionalProperties: false, required: ["text", "action"],
  properties: {
    text:   { type: "string" },
    action: { type: "string", enum: ["hold","continue","quiz","repeat","skip"] },
    items:  { type: "array", items: { type: "object", additionalProperties: false,
              required: ["q","a"], properties: { q: {type:"string"}, a: {type:"string"} } } } } }
```

Structured-output schemas do not reliably enforce `maxItems`, so the cap is applied in code, not in the schema.

Server-side normalisation (Worker and `server.mjs`, same few lines in each, because they are separate repos): `text` → string sliced to 600; `action` not in the enum → `"hold"`; `items` kept only when `action === "quiz"`, entries with non-empty string `q` and `a` only, each sliced to 200, at most 3, omitted if none left. The client validates again (the network is untrusted).

`agent` system prompt (one constant, identical text in `worker.js` and `server.mjs`; tests in each repo assert its key phrases so drift is caught):

> You are a concise voice study coach in a hands-free lesson. The context holds the study material and any earlier Learner/Coach turns; the user message is what the learner just said. Return JSON {text, action, items}. text: what you say aloud, at most two short spoken sentences, no markdown; empty if there is nothing to say. action: hold = you answered or asked something and the learner may follow up; continue = the learner is done or acknowledged, resume the lesson; quiz = test the learner now; repeat = re-read the current segment; skip = move to the next segment. Explain any term from the material or from earlier turns directly; if the learner says they have no idea, explain instead of refusing. For quiz, items may hold 1 to 3 {q, a} drawn from the earlier turns or the material, with short spoken answers; omit items to quiz on the segment's own facts.

## P2.3 Worker — `../ai-side-hustle/products/wp-alt-plugin/worker/worker.js`

The real Worker lives in the `ai-side-hustle` repo at `products/wp-alt-plugin/worker/` (files `worker.js`, `worker.test.mjs`; run with `node --test worker.test.mjs` inside that directory). `.worker-ref/` in this repo is a read-only copy, refreshed after the change, never edited.

Changes, all inside the `/v1/coach` branch plus two new top-level constants:

- Add `AGENT_SYSTEM` (the prompt above) and `AGENT_SCHEMA` next to `COACH_SYSTEM`. `COACH_SYSTEM` is not touched, so `feedback` and `question` keep their exact system text.
- Validation: `const isAgent = mode === "agent"`; accept when `isAgent || Object.hasOwn(COACH_SYSTEM, mode)`; still 400 `bad_request` otherwise.
- Call: `isAgent ? claude(env, AGENT_SYSTEM, content, AGENT_SCHEMA, 400) : claude(env, COACH_SYSTEM[mode], content, existingSchema, 300)`. The `feedback`/`question` arguments (schema object, `content`, 300) are the current ones, byte for byte.
- Response: `isAgent ? json(normaliseAgent(out)) : json({ text: out.text })`. The spend write (`env.KV.put(spKey, …)`), auth, cap check and slicing run unchanged for both.
- `/v1/alt`, `generate`, `status`, `register`, `clip`, `REVIEW`, `SYSTEM`: no edits. The diff must show no hunk in those.

The existing happy-path test already asserts the feedback system text exactly. To make "byte-identical" a checked fact rather than a promise, the first Worker task adds golden tests that pass on the current code and keep passing afterwards: the full Anthropic request body (model, max_tokens, system array, thinking, output_config, messages) deep-equals a recorded literal for `feedback` and `question`, and the `/v1/alt` request/response for one image is likewise pinned.

Deployment order matters in proxy mode: the Worker must be deployed (human step, `wrangler deploy`) before the client sends `agent` through `COACH_PROXY_URL`. Until then the old Worker answers 400 and the client falls back to the offline path (P2.5), so nothing breaks, it is just not smart.

## P2.4 `server.mjs` — local server

- New `AGENT_SYSTEM`, `AGENT_SCHEMA`, `normaliseAgent`, and exported `coachAgent(body, fetchFn, key, proxy)` returning `{ text, action, items? } | null`. `SYSTEM`, `coach()` and its return type stay as they are, so the `feedback`/`question` requests and `server.test.ts` expectations are untouched (`coach()` still returns `null` for `agent`, because `SYSTEM` has no such key).
- Proxy path: same request as `coach()` with `mode: "agent"`, parse `{ text, action, items }`, `normaliseAgent`.
- Direct path: same request as `coach()` plus `output_config: { format: { type: "json_schema", schema: AGENT_SCHEMA } }` (same form the Worker uses), `max_tokens: 400`, `system: AGENT_SYSTEM`; parse the first text block as JSON; any failure → `null`.
- HTTP handler: `if (body.mode === "agent")` → `coachAgent(...)`; 200 with the JSON object, else 503 with an empty body (same as today). Other modes take the current line unchanged.

## P2.5 Client — `apps/coach/src/agent.ts` (new, pure + one fetch helper) and `drill.ts`

```ts
export type AgentAction = "hold" | "continue" | "quiz" | "repeat" | "skip";
export interface AgentReply { text: string; action: AgentAction; items?: { q: string; a: string }[] }
export function parseAgentReply(raw: unknown): AgentReply | null
export async function askAgent(fetchFn, body: { utterance: string; context: string }, timeoutMs = 3000): Promise<AgentReply | null>
```

`parseAgentReply`: not an object or `text` not a string → `null` (malformed → offline path); `text` trimmed; `action` missing or not one of the five → `"hold"`; `items` honoured only for `quiz`, entries need non-empty string `q`/`a`, max 3; empty result → omitted. A reply that only has `{ text }` (what Part 1 stubs and old servers return) therefore parses as `hold`, which keeps older tests meaningful. `askAgent` is `askCoach`'s sibling: same `/api/coach` POST, `mode: "agent"`, same timeout/abort/null-on-failure.

`CoachDrillHandler.handle` order in revise mode becomes:

1. `review` present → `answerReview` (unchanged).
2. Control phrases, instant, no model call, each ≤ 6 words: `REPEAT` (gains the ≤ 6 word limit D7 states; today it has none, so "can you repeat what an API is, more simply?" is currently swallowed), `NEXT`, `TEST_ME`, and the D8 end-session phrase (P2.7). Their results are unchanged.
3. Interview mode unchanged (its own `feedback` call).
4. Anything else in revise mode → `askAgent(fetchFn, { utterance, context: packContext(seg.text, thread) })`.
   - Reply `null` (no key, error, timeout, malformed): do not call `question` as a second network attempt; go straight to the existing offline tail (`isQuestion` with the existing QUESTION/thread rule, fact cards, `holdForFollowUp` on questions). D5 stays true.
   - Reply present: map by action (table below), and when `text` is non-empty push `{ learner: utterance, coach: text }` onto the thread so the next call and a later "test me on what we just talked about" see it.

| action | DrillResult | effect in skeleton |
|---|---|---|
| `hold` (empty `text` → treated as `continue`) | `{ responseText: text, holdForFollowUp: true }` | D1 window |
| `continue` | `{ responseText: text, reviewItems: segment facts as cards }` (same ids as today's statement path; none if the segment has no facts) | `finishTurn()` resumes; `text` may be `""` (skeleton skips speaking) |
| `quiz` | `{ responseText: text, quizNow }`, `quizNow` = model items, else segment facts; if neither exist, no `quizNow` | D4 queue; resumes after the last question |
| `repeat` | `{ responseText: [text, seg.text].filter(Boolean).join(" "), contentChanged: true }` | spoken, then the interrupted chunk is dropped so it is not read a third time, then the next segment |
| `skip` | `{ responseText: text, contentChanged: true }` | `dropCurrent()`; `resume()` plays the next segment |

Model-supplied quiz items become cards with a deterministic id `${pack.id}:ai:${slug(q)}` (`slug` = lowercase alphanumerics and dashes, ≤ 40 chars) so asking the same thing twice reuses one FSRS card instead of piling up duplicates. `quizNow` already upserts them (Part 1), which satisfies "become review cards".

Why `continue` carries the fact cards: in revise mode today a statement from the learner is what queues the segment's facts for later quizzing; routing all non-control speech to the model would silently stop creating cards, so `continue` (the model's "acknowledged") keeps that behaviour.

## P2.6 Skeleton — session statistics (D8)

Generic, opt-in, nothing for the storybook:

- `SkeletonOptions.sessionReview?: boolean` (default `false`). With `false`, none of the paths below run, so existing apps and tests are unchanged.
- Stats are kept in every case (cheap): `rate(card, grade)` now takes the card (all three call sites already have it) and records `asked++`; `grade >= 3` is right, otherwise the card goes into `missed: Map<id, ReviewItem>`; a later right answer to a missed card in the same session removes it from `missed`. So `missed` means "latest rating this session was wrong".
- New pure module `skeleton/src/session-review.ts`, exported from `index.ts`: `buildSessionReview({ asked, right, missed }): string`. Text: counts, up to 3 missed names, then "and N more". No questions yet → "You haven't answered any questions yet." The name of a card is its `question` cut to 8 words (cards have no separate label; see open decisions). The spoken prompt appended by the skeleton is `Keep going, or start a new session?`.

New optional types:

```ts
DrillResult.sessionAction?: "end" | "keep" | "new";   // end: review now; keep/new: answer to the prompt
DrillContext.sessionPrompt?: boolean;                 // set while the "keep going or new session" question is open
```

## P2.7 Skeleton — review flow, keep, new

Triggers (all require `sessionReview: true`):

1. Pack end: `AudioPlayer._playNext` dispatches a new `content-ended` event on the shared bus when `next()` returns `null` (today it returns silently). The skeleton listens; if `state === "PLAY"` and not already `packEnded`, set `packEnded = true`, `send("review_due")` (PLAY→DRILL, same as `afterChunkEnded`) and call `startSessionReview()`.
2. Spoken: the coach handler returns `{ responseText: "", sessionAction: "end" }` for "end session" / "how did I do" (≤ 6 words, either mode, as a control phrase before the model). `handleDrillTurn` sees `sessionAction === "end"` and calls `startSessionReview()` (state is already DRILL, player already paused by the barge-in).

`startSessionReview()`: `++turn`, `pendingSessionPrompt = true`, speak `buildSessionReview(stats) + " Keep going, or start a new session?"`, stale guard, then `armAnswerWindow(myTurn, followUpMs, keepGoing)`. Barge-in during the speech works as everywhere (speechstart in DRILL cancels speech and reuses the early transcript).

`handleDrillTurn` reads and clears `pendingSessionPrompt` like it does `pendingReview`, and passes `{ sessionPrompt: true }` in the context. Outcomes:

- result `sessionAction: "new"` → speak `responseText`, then `newSession()`.
- result `sessionAction: "keep"`, any other result, empty utterance, or window timeout → `keepGoing()`. (Unrecognised speech is treated like silence rather than re-prompting; one fewer loop.)

`keepGoing()`: `quiz = { queue: [...missed.values()], asked: new Set(), left: 5 }` when `missed` is non-empty, then `finishTurn()`. `finishTurn()` already asks the queue and resumes at the end; `packEnded` makes the `content-ended` handler ignore the repeat event when `resume()` finds the pack exhausted, so after the quiz the session simply stops (state PLAY, silence), as D8 specifies. If the pack had not ended (spoken "end session" mid-pack), it resumes the lesson after the quiz.

`newSession()`: clear `stats`, `quiz`, `skippedQuizIds`, `packEnded`; `send("drill_done")`; `adapter.drill.onResume?.()` (thread cleared); `saveSession()`; `void player.seek(null)`. `AudioPlayer.seek` already stops, asks `ContentSource.seek(position)` and plays. Contract made explicit in `types.ts`: `seek(null)` means "from the beginning". `CoachContentSource.seek` already does that for any non-number position (index 0), so the coach needs no code for it. FSRS cards are not touched (`reviewStore` is not cleared).

`dispose()` also clears the new flags and stats.

Coach handler side: with `context.sessionPrompt`, before anything else, `/new session|start over|from the (start|beginning)/` → `{ responseText: "Starting a new session.", sessionAction: "new" }`; otherwise `{ responseText: "Okay.", sessionAction: "keep" }`. `main.ts` passes `sessionReview: true` (the only wiring change in the browser code).

## P2.8 Timing sketch

```
D7 — model drives the loop
  DRILL: handle("so does that mean… ?") → agent {text, action:"hold"}      → speak → 6 s window (D1)
         handle("test me on what we just talked about") → agent {action:"quiz", items:[…2]}
              → quizNow → cards upserted → ask, grade, ask, grade → resume
         handle("ok got it") → agent {text:"", action:"continue"} → facts queued as cards → resume
         handle("skip this one") → agent {action:"skip"} → contentChanged → next segment
  "carry on" / "repeat that" / "test me" → control phrase, no network

D8 — end of pack
  PLAY ─ last chunk-ended ─ afterChunkEnded (due card? ask it first, as today) ─ resume() ─ next()==null
       ─ content-ended ─ review_due ─ DRILL: speak "You answered 5, 3 right. Missed: …. Keep going, or start a new session?"
       ├─ "keep going" / silence 6 s → quiz missed (≤5) → pack ended → stop in PLAY
       └─ "new session" → stats cleared, thread cleared, seek(null) → first segment plays (cards kept)
```

## P2.9 Error and edge handling

- Agent call fails, times out, 503, 400 from an old Worker, or malformed JSON → `null` → existing offline tail. No double network attempt.
- Unknown action → `hold`; hold with empty `text` → `continue` (nothing to wait on).
- Model returns `quiz` with items while the segment has facts: items win; no mixing, keeps the quiz about what was discussed.
- Spoken "end session" during a quiz question is graded as that question's answer (review turns bypass control phrases). Accepted limitation.
- `content-ended` also fires for an empty source at start; with `sessionReview` on that produces the "no questions yet" review once. Accepted (an empty pack is a content bug).
- Stale turns: every new async continuation uses the existing `myTurn !== turn` guard.
- Spend: the Worker records spend for `agent` through the same write as the other modes, so the monthly cap still applies.

## P2.10 Testing strategy (maps to D9)

- Worker (`../ai-side-hustle/products/wp-alt-plugin/worker/worker.test.mjs`, `node --test`): golden request bodies for `feedback`, `question`, and a `/v1/alt` image call (written first against the current code); `agent` happy path (system text, schema, 400 tokens, `{text, action, items}` out, spend increased); unknown action → `hold`; `items` dropped unless `quiz`, capped at 3; bad mode still 400; no/wrong token still 401 with no model call; cap still 503.
- `server.test.ts`: `coachAgent` proxy and direct requests; `coach()` for `agent` still `null`; existing `feedback`/`question` assertions unchanged.
- `agent.test.ts` (new): `parseAgentReply` table (valid, only `{text}`, unknown action, non-string text, bad items, >3 items, items with non-quiz).
- `coach.test.ts`: each action → expected `DrillResult`; control phrases make zero `fetch` calls; REPEAT/NEXT/TEST_ME/end-session only ≤ 6 words; agent `null` → offline tail with exactly one failed attempt; thread carries agent turns; quiz item ids stable. Existing Part 1 tests that assert `mode: "question"` in the captured body are updated to `"agent"` (an expected edit, listed in the task).
- Skeleton `session-review.test.ts` (new): stats from `rate()`; `buildSessionReview` counts, ≤ 3 names, "and N more", zero-question text; `content-ended` → spoken review + prompt; "keep" quizzes missed then stops at pack end; "new" resets position and stats, keeps cards, clears thread via `onResume`; silence = keep; `sessionReview` off → no review, existing suites unchanged.
- Human check once with headphones: free-form question, "test me on what we just talked about", "skip", "end session", "new session".

## P2.11 Open decisions and things not verified

- Missed-card "name": cards only have `question`/`answer`, so the review speaks the first 8 words of the question. A proper short label would need a `label` on pack facts; not done to stay minimal. Say so if you want it.
- I read `worker.js`, `types.ts`, `skeleton.ts`, `audio-player.ts`, `content.ts`, `drill.ts`, `thread.ts`, `server.mjs`; I did not read `main.ts`, `review-store.ts`, `packs.ts`, or the existing tests. Tasks name the places to check: `main.ts` option wiring, and that `reviewStore.upsert` on an existing id does not reset its FSRS state (the fact-card path already relies on this today).
- The Worker prompt for `question` is still the old text (D3 in the Worker is out of scope); `agent` carries the D3 behaviour on its own.

---
---

# Part 3 — Radio mode (D10, D11)

Requirements: `requirements.md` Part 3. Smallest change: one skeleton option, one controller method, a small pure module and thin wiring. No state-machine change, no new dependency, no server change.

## P3.1 Skeleton (`skeleton/src/skeleton.ts`, `types.ts`)

- `SkeletonOptions.radio?: () => boolean`, read live so the checkbox can change mid-session.
- `afterChunkEnded`: in Radio mode the due-card lookup is skipped, so the next chunk simply follows.
- `content-ended` listener: in Radio mode `player.seek(null)` (loop from segment 0; `null` already means "from the beginning"). A `chunksPlayed` counter, reset at each loop and bumped on `chunk-ended`, stops an empty source from looping in a tight async loop. The D8 branch (`sessionReview`, `packEnded`) is only reached when Radio is off. A spoken `sessionAction: "end"` is ignored in Radio mode.
- Barge-in, D7 answers and "test me" are untouched: they go through `handleDrillTurn`/`finishTurn`, which resume the interrupted chunk, so Radio continues afterwards. A "test me" quiz may ask due cards after the explicit list (D4); that is the learner's request, not an interruption.
- `SkeletonController.sleep()`: the state machine only allows `PLAY → PAUSED`, but the timer can fire in LISTEN or DRILL. `sleep()` bumps `turn` (stale continuations bail out), clears the answer timer, quiz and pending prompts, pauses the player (which also cancels speech), aborts ASR, disposes the VAD (releases the microphone) and sets `PAUSED` directly. A `slept` flag makes `resume()` a no-op because the microphone is gone; the app starts a new session with Start.

## P3.2 Coach app

- `apps/coach/src/radio.ts` (pure): `loadNotesFile(file)` and `startSleepTimer(minutes, { setVolume, stop })`. The fade is 10 steps over 10 s (`setInterval`), then `stop()` once, then volume back to 1 for the next start.
- Volume: `SpeechSynthesisUtterance.volume` cannot change mid-utterance, but Radio speech is short segments, so applying the current volume per utterance in `say()` gives an audible fade in practice. Not verified with real voices; it is part of the human check.
- `main.ts`/`index.html`: Radio checkbox (persisted under `radio-coach:radio`, which `prefixed(...).clear()` never matches), sleep select, file input (inside the notes area, shown with the notes pack). The file is read with `File.text()`; nothing is uploaded.

## P3.3 Testing (D11)

`skeleton/src/__tests__/radio.test.ts` and `apps/coach/src/__tests__/radio.test.ts` as listed in DD-T22/DD-T23. The tests were written without being run in this session (no shell access); DD-T25 is the first real run.

---
---

# Part 4 — Bring your own document (D12–D14)

Requirements: `requirements.md` Part 4. Everything is in `apps/coach` plus one line in `server.mjs` and the import map; no skeleton change, no new dependency (`pdfjs-dist` 6.4.299 is already installed and pinned).

## P4.1 Extraction (D12)

- `loadNotesFile(file, extractPdf?)` in `radio.ts` replaces the 200 KB `.txt`/`.md` check: extension in `txt|md|pdf|docx`, size ≤ 10 MB (`MAX_UPLOAD_BYTES`), then by type: text via `file.text()`, DOCX via `docxToText(await file.arrayBuffer())`, PDF via `extractPdf(...)` (default: dynamic `import("./pdf.js")`, so pdf.js is fetched only when a PDF is chosen; the parameter lets tests inject a stub). Result: `{ ok: true, text, note? }` or `{ ok: false, error }`.
- Notes limit: `MAX_NOTES_CHARS = 50_000`. Longer text is cut and `note` says "first 50000 characters used"; `main.ts` shows it in the log.
- Errors are plain sentences: wrong type, over 10 MB, no text (scanned PDF / empty file), `PasswordException` → "password protected", anything else (corrupt zip, pdf.js failure) → "Could not read that file." No stack traces reach the UI.
- `docx.ts` (pure, no DOM): finds `word/document.xml` through the zip central directory (end-of-central-directory scan, stored or deflate entries), inflates with the native `DecompressionStream("deflate-raw")`, then takes the text of `<w:t>` runs, one line per `</w:p>`, entities decoded. Deviation from the requirement text: paragraphs are split with a regex instead of `DOMParser`, because `DOMParser` does not exist in the Node test environment and the structure needed (runs inside paragraphs) is flat; no behaviour difference for the text we need. CRC is not verified.
- `pdf.ts`: loads `pdfjs-dist/build/pdf.min.mjs` through the page's import map (`"pdfjs-dist/": "/node_modules/pdfjs-dist/"`), sets `workerSrc` to `/node_modules/pdfjs-dist/build/pdf.worker.min.mjs`, concatenates `getTextContent()` items page by page (newline on `hasEOL`), stops after 200 000 characters. `server.mjs` allows `node_modules/pdfjs-dist/build/`. Not testable in Node; checked by hand once.

## P4.2 Use as (D13)

- `parseQuestions(raw)` in `notes.ts`: each line ending in `?` (leading `1.`, `1)`, `-`, `*`, `•` stripped) is one segment of an interview-mode pack with id prefix `questions-`. `main.ts` picks `parseQuestions` or `parseNotes` from a "Use as" select; a pack with no segments does not start (a message says no question lines were found).
- "Test me" with no facts: `drill.ts` calls `askAgent` with the segment as context; only a `quiz` reply with items becomes `quizNow` (ids via the existing `aiCards`, `${pack.id}:ai:${slug(q)}`). Offline, failed or non-quiz reply → the old "Nothing to test on yet" text. One attempt, no thread entry.

## P4.3 Testing (D14)

`apps/coach/src/__tests__/upload.test.ts` (new): a zip builder in the test (stored + `deflateRawSync` entries) feeds `docxToText` (paragraphs → lines, entities, stored entry, corrupt zip, missing document.xml); `loadNotesFile` for docx, injected PDF stub, empty PDF, encrypted PDF, truncation note; `parseQuestions`; "test me" without facts with a stub fetch and offline. `radio.test.ts` is updated for the new type and size rules. These tests were written without running them (no shell access in this session); DD-T30 is the first real run.

---
---

# Part 5 — Context it knows, notes it carries (D15–D18)

Requirements: `requirements.md` Part 5. Coach app only: no skeleton change, no server or Worker change, no new dependency, no model call to build the note. The storybook is untouched, so it gains no storage keys (D18).

## P5.1 Modules

- `apps/coach/src/note.ts` (new, pure): `SessionNote`, `emptyNote()`, `addQuestion(note, utterance)`, `addMissed(note, question)`, `renderNote(note)`, `recapText(note)`, `loadNote(storage, key)`, `saveNote(storage, key, note)`. Storage is passed in; the module touches no globals.
- `apps/coach/src/thread.ts`: `packContext` gains an optional 4th parameter `pinned`; a new `packContextInfo(...)` returns `{ text, dropped }` and `packContext` becomes its thin wrapper (same signature and result for existing callers and tests).
- `apps/coach/src/drill.ts`: holds the note, records into it, passes it as `pinned`, appends the nudge.
- `apps/coach/src/content.ts`: optional recap segment (P5.5).
- `apps/coach/src/main.ts`: passes the pack's namespaced `storage` to the handler and the recap getter to the content source (thin wiring only).

## P5.2 Data shape of the session note

```ts
interface SessionNote {
  asked: string[];    // learner's own questions, verbatim, each ≤ 80 chars, last 8, oldest first
  missed: string[];   // review-card question text when graded 1, ≤ 80 chars, last 5, de-duplicated
}
```

Stored as JSON under the key `note` in the pack's `prefixed("radio-coach:<packId>")` storage, i.e. `radio-coach:<packId>:note`. That is the same namespace the Reset button already clears, so "cleared with the pack storage" needs no new code. `loadNote` treats anything missing or malformed as an empty note (never throws). The note never leaves the browser and no audio is stored.

Rendering (`renderNote`, ≤ 400 chars, `""` when both lists are empty): `Earlier: you asked "q1", "q2". You missed: "m1".` Parts for an empty list are omitted. If over 400 chars, drop the oldest `asked` entry, then the oldest `missed` entry, alternately, until it fits; quotes inside items are not escaped (spoken/LLM context only).

## P5.3 Where it is recorded, saved, loaded

- Handler constructor gains an optional `storage?: Storage`; it loads the note once in the constructor and calls `saveNote` after every change (an in-memory-only handler when none is given, so existing tests are unchanged).
- Asked: in revise mode, only utterances that go to the model or the offline question path (not control phrases, not review answers, not session-prompt answers) and that look like a question (`QUESTION` regex or open thread). Stored verbatim, cut to 80 chars, last 8. Interview mode records nothing in `asked` (the questions are the pack).
- Missed: in `answerReview`, when the resulting grade is 1, add `review.question` (cut to 80, last 5). A later grade ≥ 3 on the same question removes it from `missed`, mirroring the skeleton's session stats.
- Reload: a new handler on the same storage starts with the saved note (D18 test).

## P5.4 Pinned block in `packContext`, and the nudge

`packContextInfo(segmentText, turns, max = 2000, pinned = "")`: head = `segmentText` + (pinned non-empty ? `"\n\n" + pinned` : ""); turns follow as today. Only turns are dropped, oldest first; `dropped` is the number dropped. If the head alone exceeds `max` (cannot happen with a pinned block ≤ 400 and a normal segment, but oversized segments exist), the segment text is sliced so the pinned block stays intact, and the result is ≤ `max`. `packContext(seg, turns, max, pinned)` returns `.text`.

All three `packContext` call sites in `drill.ts` (agent call, "test me" without facts, the legacy question path if still present) pass `renderNote(this.note)`.

Nudge detection: the handler keeps `nudged = false` per thread. When the agent/question call builds its context and `dropped > 0` while `!nudged`, set `nudged = true` and append the fixed sentence to the spoken reply: `We've covered a lot. Say 'test me' to lock it in, or 'new session' and I'll carry the key points over.` The thread entry stores the coach text without the nudge (so it is not fed back to the model). It is appended only to a reply that has text and to results that speak (`hold`, `continue`, `quiz`; for `repeat`/`skip` it is appended to the model's `text` part only). `nudged` resets in `onResume()` together with the thread. Offline there is no context packing, so no nudge.

Note on "new session" outside the review prompt: today `NEW_SESSION` is only matched when `sessionPrompt` is set (P2.7). The nudge invites the learner to say it unprompted, so the handler gets a short control phrase (`/new session|start over/i`, ≤ 4 words, revise mode).

Decision recorded (DD-T35): I read `skeleton.ts` `handleDrillTurn`. It sets `newSess = sessionPrompt && result.sessionAction === "new"`, so `sessionAction: "new"` is acted on only while the review prompt is open; outside it the result would be ignored. The short control phrase therefore returns `{ responseText: "", sessionAction: "end" }`: the skeleton speaks the session review and the "keep going, or start a new session?" prompt (with `sessionReview` on and Radio off), and the learner's next "new session" is then handled by the prompt branch as `sessionAction: "new"`. With `sessionReview` off, or in Radio mode, `end` is ignored and the lesson just resumes. The skeleton is not changed. The note is kept either way: `newSession()` never touches app storage and `onResume()` clears only the thread.

The nudge text says "new session"; the real flow is thus two utterances (say it, hear the review, say it again). A one-step flow would need the skeleton to accept `sessionAction: "new"` outside the prompt; not done here by the "no skeleton change" constraint.

## P5.5 Recap segment (D17)

`CoachContentSource` gets an optional `recap?: () => string | null` and `isRadio?: () => boolean`, both supplied by `main.ts`. Prepending a real segment to `pack.segments` would shift every card id (`${pack.id}:${i}:${k}`) and the saved `segmentIndex`, so the recap is instead a virtual first chunk that does not count in `index`:

- `recapPending` starts `true` when a non-empty recap exists; `next()` returns `{ text: recap }` once and clears the flag, with an `inRecap` flag so `currentSegment()` is a fact-less pseudo segment while it plays (so "repeat" or "test me" during the recap do not index into segment 0).
- `seek(position)`: a numeric position (resume) clears `recapPending`; `null` (new session, Radio loop) sets it again only when `isRadio?.() !== true` and a recap exists, so Radio plays it once at the start and never on later loops.
- `snapshot()` and `currentIndex()` are unchanged, so resume and card ids are stable.
- Wording (`recapText(note)`, local, no model): `Last time you asked about "<q1>" and "<q2>". You missed "<m1>" and "<m2>".` — ≤ 2 asked (the most recent), ≤ 2 missed; clauses for empty lists omitted; `null` when the note is empty.
- Start-up: whether `createSkeleton.start()` seeks with a saved position or just calls `next()` is not verified; the task reads `skeleton.ts` start-up before wiring. Either way the first `next()` returns the recap when pending and no numeric seek happened.

The saved note from the previous session is part of `this.note` from the start, so it is pinned into context for the whole new session (D16/D17) and new questions append under the same caps.

## P5.6 Radio spoken-once rule

Radio loops through `player.seek(null)`. With `isRadio()` true, `seek(null)` does not re-arm the recap, so the recap is spoken once at start. "New session" with Radio off re-arms it, using the current note, because that is the point of carrying it over. Nothing in the skeleton changes.

## P5.7 Testing (D18)

- `note.test.ts` (new): caps (8/5/80), verbatim storage, render ≤ 400 with long items, empty note renders `""`, `recapText` limits (2/2) and `null` when empty, `loadNote` on malformed JSON.
- `thread.test.ts` (extend): pinned block present and never dropped when turns are dropped; total ≤ 2000; `dropped` count; without `pinned` the output equals today's.
- `coach.test.ts` (extend): question recorded; missed (grade 1) recorded and removed after a right answer; saved after each change and reloaded by a new handler on the same storage; Reset (`prefixed(...).clear()`-style) removes it; nudge appended once per thread, only after a drop, absent offline, and thread entry without the nudge; `onResume()` re-arms it; "new session" control phrase.
- `content` tests (extend): no recap when no note; recap first, card ids and `snapshot()` unchanged; numeric `seek` skips it; `seek(null)` re-arms with Radio off and not with Radio on.
- Storybook: its test asserts no new keys appear in storage after a run (it is not touched).
- Human check once: ask three things, miss a quiz card, close the tab, reopen, hear the recap and ask "that thing from last time".

---
---

# Part 6 design

- `docx.ts`: one token regex per paragraph (`<w:t>` text, `<w:br/>`/`<w:cr/>` → newline, bare `<w:tab/>` → space); each resulting line is trimmed and kept, so soft breaks become lines.
- `notes.ts`: `headingOf` tracks the topic across blocks; label lines (Definition, Role, Purpose, One-line memory, Summary, …) build questions from the topic or yield nothing; "X is Y" ignores pronoun/conjunction or >4-word subjects.
- `parseQuestionsWithNote` accepts `?` and `？`; with none and numbered headings it returns "Explain <topic>." questions plus a note, shown by `main.ts` through `line('coach', …)` after Start clears the log.
- `lang.ts` `pickSpeechLang` (pure): Han → zh-CN, accent + common French words → fr-FR, else en-US; `say()` sets `u.lang` per text, recognition stays English.
- Tests in `real-docs.test.ts` use small fixtures modelled on the real file; the private file is never committed.
