# Drill-down — Implementation Tasks

Each task is small enough to complete and review in one sitting.
Requirement IDs refer to `.kiro/specs/drill-down/requirements.md`.
After every task: `npm test` and the TypeScript build stay green.

---

## Skeleton: types and refactor (no behaviour change)

**DD-T1** — [x] In `skeleton/src/types.ts` add `DrillResult.holdForFollowUp?: boolean`, `DrillResult.quizNow?: ReviewItem[]` and `DrillHandler.onResume?(): void`. In `skeleton.ts` add the `followUpMs` option (default 6000). Nothing reads them yet. Create `skeleton/src/__tests__/drill-down.test.ts` with the shared stubs and the first test: an adapter that sets none of the new fields behaves as today (state returns to `PLAY` right after the answer is spoken, no recognition is started before `speechstart`).
_Req: D1, D6_
_Test: `skeleton/src/__tests__/drill-down.test.ts` ("unchanged without holdForFollowUp"); existing suites unchanged_

**DD-T2** — [x] Extract `armAnswerWindow(myTurn, ms, onTimeout)` and `askReview(card)` from `afterChunkEnded` in `skeleton.ts` (pure refactor; `afterChunkEnded` keeps `send("review_due")` and calls `askReview`).
_Req: D1, D4 (prerequisite)_
_Test: `skeleton/src/__tests__/early-asr.test.ts` and `integration.test.ts` pass unchanged_

---

## Skeleton: follow-up window

**DD-T3** — [x] In `handleDrillTurn`, after the spoken response and the stale-turn guard, call `armAnswerWindow(myTurn, followUpMs, finishTurn)` when `result.holdForFollowUp` is set and the turn was not a review answer; otherwise `finishTurn()` as before. Call `adapter.drill.onResume?.()` inside `finishTurn()` when playback resumes.
_Req: D1, D2_
_Test: `drill-down.test.ts` — (a) after the answer the state stays `DRILL` and recognition starts before any `speechstart`; (b) with a short `followUpMs`, silence aborts ASR, calls `onResume` once and resumes playback; (c) a follow-up spoken inside the window reaches the handler a second time using the single early recognition; (d) a handler result without hold ends the thread right away and `onResume` is called once_

---

## Skeleton: "test me" quiz

**DD-T4** — [x] Implement the quiz queue in `skeleton.ts`: on `quizNow`, upsert the items and set `quiz = { queue, asked, left: 5 }`; `finishTurn()` asks the next card via `askReview` (queue first, then `reviewStore.nextDue()`, stop on null / already asked / `left === 0`) and only resumes playback when none remain. An empty answer or a timeout sets `quiz = null` before finishing. `dispose()` clears `quiz`.
_Req: D4, D5_
_Test: `drill-down.test.ts` — (a) two `quizNow` items are asked in order, each answer is passed to the handler with `{ review }` and rated, playback resumes after the second, `onResume` once; (b) an unanswered first question rates it Again, cancels the second and resumes; (c) a previously due card is asked after the explicit list; (d) never more than 5 questions_

---

## Coach app: thread memory

**DD-T5** — [x] Add `apps/coach/src/thread.ts` with `Turn` and pure `packContext(segmentText, turns, max = 2000)`: segment text, then `Learner: … / Coach: …` per turn oldest first; drop the oldest turns until it fits; slice the segment text only when no turns remain.
_Req: D2_
_Test: `apps/coach/src/__tests__/thread.test.ts` — turns appear in order; oldest dropped first; length ≤ 2000 for many long turns; ≤ 2000 for an oversized segment with no turns; empty thread returns the segment text unchanged_

**DD-T6** — [x] In `apps/coach/src/drill.ts`: add `thread: Turn[]` and `onResume()` (clears it); in revise mode treat any non-control utterance as a question while a thread is open; send `packContext(seg.text, this.thread)` as `context`; push `{ learner, coach }` on an LLM answer and return `holdForFollowUp: true`; return `holdForFollowUp: true` also on the offline fallback for a question. `NEXT`/`REPEAT` results keep no hold. Interview mode unchanged.
_Req: D1, D2, D5_
_Test: `apps/coach/src/__tests__/coach.test.ts` — second question's captured fetch body has the first `Learner:`/`Coach:` turns in `context`; `onResume()` then a new question has none; answered question and offline question set `holdForFollowUp`; "carry on" does not and makes no LLM call; "I have no idea, just tell me" inside a thread goes to the LLM; interview results never set hold_

**DD-T7** — [x] In `apps/coach/src/drill.ts` add `TEST_ME` (≤ 6 words, revise mode, checked before `QUESTION`): with segment facts return `{ responseText: "Okay, quiz time.", quizNow: facts as ReviewItems with the existing ids }`; without facts return "Nothing to test on yet. Carrying on." with no `quizNow`.
_Req: D4, D5_
_Test: `coach.test.ts` — "test me" and "quiz me" return `quizNow` equal to the segment's facts without calling `fetch`; a segment without facts returns no `quizNow`; a long sentence containing "test me" is not swallowed (goes the normal path)_

---

## Server prompt

**DD-T8** — [x] Edit `SYSTEM.question` in `server.mjs` as in the design (earlier Learner/Coach turns and terms from them allowed; "no idea" answered directly; still at most two short spoken sentences; no markdown). Leave `coach()`, the request shape and the proxy path untouched.
_Req: D3_
_Test: `apps/coach/src/__tests__/server.test.ts` — with a key and a stub fetch, the Anthropic request's `system` for mode `question` mentions earlier turns and the "no idea" case and keeps "two short spoken sentences"; mode `feedback` system prompt is byte-identical to before; a 2000-char context is passed whole_

---

## Verification

**DD-T9** — [ ] Full run: `npm test` (all existing 70 tests plus the new ones pass) and the TypeScript build. Then the one-time human check with headphones (ask → follow-up on a word in the answer → "test me" → answer → lesson resumes; ask then stay silent for 6 s → lesson resumes). Record the result in the PR description; if the proxy is in use, note that D3 depends on the Worker's own prompt.
_Req: D5, D6_
_Test: `npm test`; manual headphones check_

---
---

# Part 2 — the model decides (D7) and session review (D8)

Design: `design.md` Part 2 (P2.1–P2.11). Requirement IDs D7–D9 refer to `requirements.md` Part 2.

**Two repos.** DD-T10 and DD-T11 edit the real Worker in the `ai-side-hustle` repo:
`../ai-side-hustle/products/wp-alt-plugin/worker/worker.js` and its tests `../ai-side-hustle/products/wp-alt-plugin/worker/worker.test.mjs` (paths relative to this repo's root; run `node --test worker.test.mjs` inside that directory). They are committed in that repo. `.worker-ref/` here is a read-only copy: never edit it; refresh it from the real files after DD-T11. Deploying the Worker (`wrangler deploy`) is a manual step done before using `COACH_PROXY_URL` with agent mode; until then the client falls back offline, nothing breaks.

**Order.** T10 → T11 → T12 (server) → T13 → T14 (client, uses stubs, independent of deployment). T15 → T16 → T17 → T18 (skeleton, D8) → T19 (coach side of D8) → T20 (verification). The D7 chain (T10–T14) and the D8 chain (T15–T18) are independent of each other; T19 needs T14 and T18.

After every task: in this repo `npm test` and the TypeScript build stay green; for T10/T11 `node --test worker.test.mjs` in the Worker directory stays green. No new npm dependencies.

---

## Worker (other repo)

**DD-T10** — [ ] Pin current behaviour first. In `../ai-side-hustle/products/wp-alt-plugin/worker/worker.test.mjs` add golden tests that pass against the **unchanged** `worker.js`: (a) `/v1/coach` mode `feedback` and mode `question` — the full captured Anthropic request body (`model`, `max_tokens` 300, `system` array text, `thinking`, `output_config` incl. the `{text}` schema, `messages`) deep-equals a literal recorded from the current code; (b) one `/v1/alt` call (`langs: ["en"]`, decorative false, no review pass) — captured request body and the JSON response deep-equal literals. No change to `worker.js`.
_Req: D7, D9_
_Test: `node --test worker.test.mjs` green before and after DD-T11 with these tests untouched_

**DD-T11** — [ ] Add `agent` mode to `/v1/coach` in `../ai-side-hustle/products/wp-alt-plugin/worker/worker.js` as in design P2.2/P2.3: new constants `AGENT_SYSTEM`, `AGENT_SCHEMA` and a small `normaliseAgent(out)`; validation accepts `mode === "agent" || Object.hasOwn(COACH_SYSTEM, mode)`; for `agent` call `claude(env, AGENT_SYSTEM, content, AGENT_SCHEMA, 400)` and return `normaliseAgent(out)` (`text` ≤ 600; unknown `action` → `"hold"`; `items` only for `quiz`, valid `{q,a}` strings ≤ 200, max 3, omitted when empty); the existing spend write runs for both paths. `COACH_SYSTEM`, the `feedback`/`question` call (schema, `content`, 300 tokens) and the `{ text }` response, and everything for `/v1/alt` (`generate`, `SYSTEM`, `REVIEW`, `clip`, `status`) stay byte-identical: the git diff has no hunk outside the new constants and the `/v1/coach` branch. Then copy the two files over `.worker-ref/` in this repo (reference only).
_Req: D7, D9_
_Test: `worker.test.mjs` — (a) agent happy path: Anthropic body uses the agent system text, `AGENT_SCHEMA`, `max_tokens` 400; response `{text, action, items}`; spend counter increased; (b) model returns unknown action → `hold`; (c) `items` with a non-`quiz` action are dropped, 5 items → 3, entries missing `a` removed; (d) no/wrong token → 401 and no model call; spend at cap → 503; mode `"nope"` still 400; (e) the DD-T10 golden tests pass unchanged; (f) prompt contains the key phrases ("hold", "continue", "quiz", "repeat", "skip", "no idea")_

---

## Local server

**DD-T12** — [x] In `server.mjs` add `AGENT_SYSTEM` (same text as the Worker), `AGENT_SCHEMA`, `normaliseAgent` (same rules as the Worker) and exported `coachAgent(body, fetchFn, key, proxy)` returning `{ text, action, items? } | null`: proxy path posts `{ mode: "agent", utterance, context }` (each ≤ 2000) to `${url}/v1/coach` with the bearer token; direct path posts to Anthropic with `system: AGENT_SYSTEM`, `max_tokens: 400`, `output_config: { format: { type: "json_schema", schema: AGENT_SCHEMA } }` and parses the first text block; any failure → `null`. In the HTTP handler, `mode === "agent"` → `coachAgent` → 200 with the JSON object, else 503 empty. `SYSTEM`, `coach()` and its other callers are not touched.
_Req: D7_
_Test: `apps/coach/src/__tests__/server.test.ts` — direct path request carries the agent system text, schema and 400 tokens, no caller-supplied system; proxy path forwards `mode: "agent"` with the bearer token; normalisation (unknown action, items only for quiz, cap 3); malformed JSON / non-ok / no key → `null`; `coach({ mode: "agent", … })` still returns `null`; the existing `feedback`/`question` assertions pass unchanged_

---

## Coach app: model-chosen action

**DD-T13** — [x] Add `apps/coach/src/agent.ts` with `AgentAction`, `AgentReply`, pure `parseAgentReply(raw)` and `askAgent(fetchFn, { utterance, context }, timeoutMs = 3000)` (POST `/api/coach` with `mode: "agent"`, abort on timeout, `null` on any failure). Rules: non-object or non-string `text` → `null`; missing/unknown `action` → `"hold"`; `items` only for `quiz`, entries need non-empty string `q` and `a`, max 3, omitted if none.
_Req: D7, D9_
_Test: `apps/coach/src/__tests__/agent.test.ts` — valid reply for each action; `{ text }` only → `hold`; unknown action → `hold`; `text` missing/non-string → `null`; items for non-quiz dropped; bad entries filtered; more than 3 → 3; `askAgent` returns `null` on non-ok, thrown fetch, abort at timeout, and when `fetchFn` is undefined_

**DD-T14** — [x] In `apps/coach/src/drill.ts`, revise mode: (1) give `REPEAT` the same ≤ 6-word limit as `NEXT`/`TEST_ME`; (2) after the control phrases, send every other utterance to `askAgent` with `context: packContext(seg.text, this.thread)`; (3) map the reply per design P2.5: `hold` → `holdForFollowUp` (empty text → treated as `continue`); `continue` → `reviewItems` = segment facts with the existing ids (none if no facts); `quiz` → `quizNow` = model items (id `${pack.id}:ai:${slug(q)}`, slug lowercase alphanumerics/dashes ≤ 40) else segment facts else none; `repeat` → `responseText = [text, seg.text].filter(Boolean).join(" ")` with `contentChanged: true`; `skip` → `contentChanged: true`; push `{ learner, coach: text }` on the thread when `text` is non-empty; (4) a `null` reply goes straight to the existing offline tail without calling `question` (one attempt only). Interview mode and review answers unchanged. Update the Part 1 tests in `coach.test.ts` that assert `mode: "question"` in the captured body to `"agent"` (their stub replies of `{ text }` parse as `hold`, so their other assertions hold).
_Req: D7, D5, D9_
_Test: `coach.test.ts` — one case per action asserting the exact `DrillResult` fields; control phrases (`carry on`, `repeat that`, `test me`) make zero `fetch` calls; a 9-word sentence containing "repeat" goes to the model; `null` reply → offline tail, `fetch` called once; second agent call's `context` contains the first turn; "test me on what we just talked about" → `quiz` with 2 model items yields `quizNow` ids stable across two calls with the same question; `quiz` without items uses facts; `quiz` with neither returns no `quizNow`; interview mode never calls agent_

---

## Skeleton: session statistics and review (D8)

**DD-T15** — [x] Types and pure pieces, no behaviour change. In `types.ts`: `DrillResult.sessionAction?: "end" | "keep" | "new"`, `DrillContext.sessionPrompt?: boolean`, and document on `ContentSource.seek` that `null` means "from the beginning". In `skeleton.ts`: `SkeletonOptions.sessionReview?: boolean` (default false, read nowhere yet); change `rate(id, grade)` to `rate(card, grade)` (its three call sites already hold the card) and keep `stats = { asked, right, missed: Map<id, ReviewItem> }` (right = grade ≥ 3; a later right answer removes the card from `missed`). New `skeleton/src/session-review.ts` with pure `buildSessionReview({ asked, right, missed })` (counts, ≤ 3 names each = first 8 words of the question, "and N more", zero-question text) exported from `index.ts`.
_Req: D8, D9_
_Test: `skeleton/src/__tests__/session-review.test.ts` — `buildSessionReview`: "5 asked, 3 right, 2 missed" text with both names; 5 missed → 3 names and "and 2 more"; nothing missed; zero asked; long question truncated to 8 words. Existing skeleton suites pass unchanged (`rate` refactor is internal)_

**DD-T16** — [x] Spoken trigger. In `handleDrillTurn`, when `sessionReview` is on and the result has `sessionAction === "end"`, call new `startSessionReview()`: `++turn`, set `pendingSessionPrompt`, speak `buildSessionReview(stats) + " Keep going, or start a new session?"`, stale guard (`myTurn !== turn || state !== "DRILL"`), then `armAnswerWindow(myTurn, followUpMs, keepGoing)` (`keepGoing` is a stub that just calls `finishTurn()` until DD-T18). With `sessionReview` off, `sessionAction` is ignored and the result is treated as an ordinary result.
_Req: D8_
_Test: `session-review.test.ts` — after a quiz with 3 right/2 wrong, a handler result `{ responseText: "", sessionAction: "end" }` speaks the review text then the prompt; state stays `DRILL`; recognition starts before any `speechstart`; with `sessionReview` off nothing extra is spoken and playback resumes as today_

**DD-T17** — [x] Pack end trigger. In `audio-player.ts` dispatch `new CustomEvent("content-ended")` on the shared event target where `_playNext` currently returns silently for a `null` chunk. In `skeleton.ts` add a `packEnded` flag and a listener: if `sessionReview` is on, `state === "PLAY"` and not `packEnded`, set it, `send("review_due")` and call `startSessionReview()`. Clear the flag on `dispose()`.
_Req: D8_
_Test: `session-review.test.ts` — a source with two chunks: after the second `chunk-ended` (no due card) the review is spoken once, state `DRILL`; with a due card the card is asked first and the review follows after it; a second `content-ended` is ignored; `sessionReview` off → no review; `audio-player` suite and `integration.test.ts` unchanged (the extra event has no listener)_

**DD-T18** — [x] Keep going, new session, silence. In `handleDrillTurn` read and clear `pendingSessionPrompt` and pass `{ sessionPrompt: true }` in the handler context; an empty utterance, the window timeout, `sessionAction: "keep"`, or any other result → `keepGoing()`; `sessionAction: "new"` → speak the response, then `newSession()`. `keepGoing()`: if `stats.missed` is non-empty set `quiz = { queue: [...missed.values()], asked: new Set(), left: 5 }`, then `finishTurn()` (existing code asks the queue, then resumes; when the pack has ended `resume()` finds nothing and the session stops in `PLAY`). `newSession()`: clear `stats`, `quiz`, `skippedQuizIds`, `packEnded`; `send("drill_done")`; `adapter.drill.onResume?.()`; `saveSession()`; `void player.seek(null)`. `reviewStore` is not cleared. `dispose()` clears stats/flags.
_Req: D8, D9_
_Test: `session-review.test.ts` — (a) "keep" with 2 missed: both asked in order, each rated, then (pack ended) no further chunk and no second review; (b) "keep" mid-pack (spoken end) resumes the lesson after the quiz; (c) "new": stats cleared, `onResume` once, content source `seek(null)` called and the first chunk plays again, FSRS cards still in the review store; (d) 6 s silence behaves as keep; (e) a barge-in answer "start over" reaches the handler with `{ sessionPrompt: true }`; (f) nothing missed + keep at pack end: no quiz, stops_

---

## Coach app: session phrases and wiring

**DD-T19** — [x] In `apps/coach/src/drill.ts` add, as control phrases checked before interview/revise branching and after `review`: `END_SESSION = /\b(end (the |this )?session|how did i do)\b/i`, ≤ 6 words → `{ responseText: "", sessionAction: "end" }`; and when `context.sessionPrompt` is set, before everything else: `/new session|start over|from the (start|beginning)/i` → `{ responseText: "Starting a new session.", sessionAction: "new" }`, otherwise `{ responseText: "Okay.", sessionAction: "keep" }`. Neither calls the model. In `apps/coach/src/main.ts` pass `sessionReview: true` to `createSkeleton` (read `main.ts` first; this is the only wiring change). Check that `CoachContentSource.seek(null)` restarts at segment 0 (it does today: non-number position → index 0) and that upserting an existing fact id does not reset its FSRS state.
_Req: D8, D9_
_Test: `coach.test.ts` — "end session", "how did I do" return `sessionAction: "end"` with zero `fetch` calls, in both modes; a 10-word sentence containing "end session" is not swallowed; with `sessionPrompt`: "keep going" → `keep`, "new session" and "start over" → `new`, "hmm" → `keep`, none calls `fetch`; `apps/coach/src/__tests__/` content test: `seek(null)` then `next()` returns segment 0; `review-store.test.ts` (or an added case): upserting a rated card id again keeps its due date/state_

---

## Verification

**DD-T20** — [ ] Full run in this repo: `npm test` (all existing tests plus Part 1 and Part 2 additions) and the TypeScript build. Full run in the Worker repo: `node --test worker.test.mjs` in `../ai-side-hustle/products/wp-alt-plugin/worker/`; confirm in that repo's `git diff` that no hunk touches `/v1/alt`, `generate`, `SYSTEM`, `REVIEW`, `COACH_SYSTEM` or the `feedback`/`question` call. Confirm `.worker-ref/` matches the committed Worker files. Then the one-time human check with headphones: ask a free-form question → follow up on a word → "test me on what we just talked about" → answer → "skip this part" → "end session" → hear the review → "keep going" → missed cards asked → run to the pack end → hear the review → "new session" → pack restarts. Also once with `COACH_PROXY_URL` unset and no key to confirm the offline path (D5). Record results in the PR description of each repo, and note that the Worker must be deployed before agent mode works through the proxy.
_Req: D9_
_Test: `npm test`; `node --test worker.test.mjs`; manual headphones check_

---
---

# Part 3 — Radio mode (D10, D11)

Design: `design.md` Part 3. Requirement IDs D10–D11 refer to `requirements.md` Part 3. No new dependencies.

**DD-T21** — [x] Skeleton. `SkeletonOptions.radio?: () => boolean` (read live). When true: `afterChunkEnded` never asks a due card; the `content-ended` listener seeks to `null` (loop) instead of starting the session review, but only if a chunk finished since the last loop (an empty source cannot spin); a spoken `sessionAction: "end"` is ignored. New `SkeletonController.sleep()`: from any active state bump the turn, clear timers/quiz/pending prompts, pause the player (cancels speech), abort ASR, dispose the VAD (releases the microphone) and force `PAUSED`; afterwards `resume()` is a no-op.
_Req: D10_
_Test: DD-T22_

**DD-T22** — [x] Skeleton tests in `skeleton/src/__tests__/radio.test.ts`: radio on → no review question with a due card, no session review, loop calls `seek(null)` and replays segment 0; radio off still asks the card; empty source does not loop; barge-in is answered and the interrupted chunk resumes with no review; `sleep()` → `PAUSED`, tracks stopped, later `speechstart`/`resume()` ignored; `sleep()` works while in `DRILL`.
_Req: D11_
_Test: `skeleton/src/__tests__/radio.test.ts`_

**DD-T23** — [x] Coach app pure helpers in `apps/coach/src/radio.ts`: `loadNotesFile(file)` (only `.txt`/`.md`, ≤ 200 KB, read error reported; no network) and `startSleepTimer(minutes, { setVolume, stop })` (after `minutes`, 10 volume steps over ~10 s down to 0, then `stop()` once and volume restored; 0 = off; returns cancel).
_Req: D10, D11_
_Test: `apps/coach/src/__tests__/radio.test.ts` — accepted/rejected types, 200 KB boundary, read failure; fake timers: nothing before the delay, ~half volume after 5 s of fade, `stop` once at the end, 0 minutes and cancel never stop_ (the file-type and size rules were superseded by DD-T26)

**DD-T24** — [x] Wiring. `apps/coach/index.html`: Radio checkbox ("listen on repeat, no quizzes"), sleep select (Off/15/30/60), file input under the notes box (shown with the notes pack). `main.ts`: Radio state remembered in `localStorage` (`radio-coach:radio`) and passed as `radio: () => radioBox.checked`; the speech volume used by `say`; the sleep timer started on Start (cancelled on restart) and calling `controller.sleep()`; file text fills the notes box, errors are shown in the log. Wording says "listen on repeat", never that people learn while asleep (README wording to be checked at the human pass).
_Req: D10_
_Test: TypeScript build; manual check_

**DD-T25** — [ ] Verification: `npm test` and the TypeScript build (not yet run when T21–T24 were written); then once with headphones: Radio on, let the pack loop, speak a question mid-loop, set a short sleep timer and hear the fade and stop. Check the README for any "learn while asleep" claim.
_Req: D11_
_Test: `npm test`; manual headphones check_

---
---

# Part 4 — Bring your own document (D12–D14)

Design: `design.md` Part 4 (P4.1–P4.3). Requirement IDs D12–D14 refer to `requirements.md` Part 4. No new dependency (`pdfjs-dist` is already installed and pinned). Order: T26 → T27 → T28 → T29 → T30.

**DD-T26** — [x] Formats and DOCX. New `apps/coach/src/docx.ts` (`docxToText`, `documentXmlToText`: zip central directory, native `DecompressionStream("deflate-raw")`, `<w:t>` runs, one line per `<w:p>`, entities decoded). In `radio.ts` replace the 200 KB rule: accept `.txt|.md|.pdf|.docx` ≤ 10 MB (`MAX_UPLOAD_BYTES`), `MAX_NOTES_CHARS = 50_000` with a `note` "first N characters used" when cut, plain errors for wrong type, too big, no text, encrypted PDF, unreadable file; `extractPdf` injectable.
_Req: D12_
_Test: `apps/coach/src/__tests__/upload.test.ts` (docx fixture, corrupt zip, truncation note, errors) and the updated `radio.test.ts` (types, 10 MB boundary)_

**DD-T27** — [x] PDF and wiring. New `apps/coach/src/pdf.ts` (dynamic `pdfjs-dist/build/pdf.min.mjs`, worker `/node_modules/pdfjs-dist/build/pdf.worker.min.mjs`, text items per page). `index.html`: import map entry `"pdfjs-dist/": "/node_modules/pdfjs-dist/"`, file input accepts the four types. `server.mjs`: add `node_modules/pdfjs-dist/build/` to the static allow-list. `main.ts`: show `note` from the loader in the log.
_Req: D12_
_Test: injected-PDF cases in `upload.test.ts`; the real PDF is checked by hand in the browser (DD-T30)_

**DD-T28** — [x] Use as. `parseQuestions(raw)` in `notes.ts` (lines ending in `?`, list markers stripped → interview pack). `index.html`: "Use as" select (Study notes / Interview questions) in the upload block; `main.ts` picks the parser, uses id prefix `questions-`, does not start with zero question lines and says so.
_Req: D13_
_Test: `upload.test.ts` — "Use as: interview questions" cases_

**DD-T29** — [x] "Test me" without facts. In `drill.ts`, when the segment has no facts, call `askAgent` with the segment as context; a `quiz` reply with items becomes `quizNow` (shared `aiCards`); otherwise the old "Nothing to test on yet. Carrying on." reply.
_Req: D13_
_Test: `upload.test.ts` — stub fetch returns quiz items → `quizNow` with `${pack.id}:ai:…` ids and a `mode: "agent"` request; undefined fetch, `{ text }` only, and 503 → old reply_

**DD-T30** — [ ] Verification: `npm test` and the TypeScript build (not yet run: T26–T29 were written in a session without shell access, so expect to fix small type or test slips on the first run, e.g. `DecompressionStream`/`Blob` typings in `docx.ts`). Then once in the browser with headphones: upload a real PDF and a real DOCX, check the notes box fills and long files show the note, "Use as: Interview questions" with a list of questions, and "test me" on a notes segment without definitions (needs a key or proxy).
_Req: D14_
_Test: `npm test`; manual browser check_

---
---

# Part 5 — Context it knows, notes it carries (D15–D18)

Design: `design.md` Part 5 (P5.1–P5.7). Requirement IDs D15–D18 refer to `requirements.md` Part 5. Coach app only: no server or Worker change, no new dependency; the one skeleton change is the product decision recorded under DD-T35 (design P5.4). Order: T31 → T32 → T33 → T34 → T35 → T36 → T37 → T38. The storybook is not touched.

**DD-T31** — [x] Pure note module. New `apps/coach/src/note.ts`: `SessionNote { asked: string[]; missed: string[] }`, `emptyNote()`, `addQuestion(note, utterance)` (verbatim, trimmed, cut to 80 chars, keeps the last 8), `addMissed(note, question)` (cut to 80, last 5, no duplicates), `removeMissed(note, question)`, `renderNote(note)` (`Earlier: you asked "…", "…". You missed: "…".`, ≤ 400 chars by dropping the oldest `asked` then oldest `missed` entry alternately, `""` when empty), `recapText(note)` (`Last time you asked about "<q>" and "<q>". You missed "<m>" and "<m>".` — the most recent ≤ 2 asked and ≤ 2 missed, empty clauses omitted, `null` for an empty note). No model call, no globals.
_Req: D15, D17_
_Test: `apps/coach/src/__tests__/note.test.ts` — caps 8/5/80 enforced and oldest dropped first; text stored verbatim (case and punctuation kept); render of both lists, only one list, and empty (`""`); render ≤ 400 with long items; `recapText` limits 2/2, omits empty clauses, `null` when empty; duplicate missed question stored once; `removeMissed` removes it_

**DD-T32** — [x] Save and load. In `note.ts` add `loadNote(storage, key = "note")` and `saveNote(storage, note, key = "note")` (JSON; missing, malformed or wrongly-shaped data → empty note, never throws; non-string and over-long entries are cleaned on load). In `CoachDrillHandler` add an optional `storage?: Storage` constructor parameter (after `fetchFn`): the note is loaded once in the constructor and saved after every change; without storage it lives in memory only, so existing tests are unchanged.
_Req: D15_
_Test: `note.test.ts` — save then load round-trips; malformed JSON and `{"asked":"x"}` → empty note; a stub `Storage` throwing on `setItem` does not break `saveNote`; `coach.test.ts` — a new handler constructed on the same in-memory `Storage` starts with the previous handler's note; the key is `note` under the storage passed in (the app passes the pack-namespaced one, so Reset clears it)_ (the handler cases live in `coach-note.test.ts`, next to the other Part 5 handler tests)

**DD-T33** — [x] Pinned block. In `apps/coach/src/thread.ts` add `packContextInfo(segmentText, turns, max = 2000, pinned = "")` returning `{ text, dropped }` and make `packContext(segmentText, turns, max = 2000, pinned = "")` a thin wrapper returning `.text`. Layout: segment text, then `\n\n` + pinned when non-empty, then the turns. Only turns are dropped (oldest first, counted in `dropped`); if the head alone exceeds `max`, slice the segment text and keep the pinned block whole; total always ≤ `max`. With `pinned = ""` the output is identical to today's.
_Req: D16_
_Test: `thread.test.ts` — pinned text appears right after the segment text and before the turns; pinned survives when many long turns force drops; `dropped` equals the number of turns removed and is 0 when all fit; total ≤ 2000 in every case including an oversized segment with a 400-char pinned block (pinned intact); no pinned argument → output equals the existing tests' expectations_

**DD-T34** — [x] Record and pin in the handler. In `apps/coach/src/drill.ts`: (1) in revise mode, an utterance that reaches the model or the offline question path (not a control phrase, review answer or session-prompt answer) and looks like a question (`QUESTION` or an open thread) is added to `asked`; (2) in `answerReview`, a resulting grade of 1 calls `addMissed(review.question)`, a grade ≥ 3 calls `removeMissed`; (3) every `packContext(...)` call (agent call, "test me" without facts, any other remaining call) passes `renderNote(this.note)` as `pinned`; save after each change (T32). Interview mode records nothing in `asked`. Control phrases, `NEXT`/`REPEAT`/`TEST_ME`/session phrases are unchanged.
_Req: D15, D16_
_Test: `coach.test.ts` — "what's rate limiting?" appears verbatim in the next agent call's `context` after the segment text; "carry on", "repeat that", "test me" are not recorded; a wrong quiz answer (grade 1) adds the card's question to `missed` and appears in the next `context`; a later right answer removes it; interview mode never adds to `asked`; offline questions are recorded too_ (cases live in `coach-note.test.ts`)

**DD-T35** — [x] Nudge. In `drill.ts` use `packContextInfo` for the agent call: when `dropped > 0` and the thread has not been nudged yet, append once `We've covered a lot. Say 'test me' to lock it in, or 'new session' and I'll carry the key points over.` to the spoken reply (the model's `text` part for `repeat`/`skip`; a `hold`/`continue`/`quiz` reply with empty text speaks only the nudge). The thread entry keeps the model text without the nudge. `nudged` is reset in `onResume()`. Also add the short control phrase `/new session|start over/i` (≤ 4 words, revise mode, outside the session prompt) returning `{ responseText: "Starting a new session.", sessionAction: "new" }` with no model call. **First read `skeleton.ts` `handleDrillTurn`** to check that `sessionAction: "new"` is acted on outside the prompt window; if it is not, return `sessionAction: "end"` for that phrase instead (existing review → "new session" path) and record the choice in design P5.4. Do not change the skeleton in this task.
_Req: D16_
_Test: `coach.test.ts` — with long stub replies the nudge appears in exactly one reply of a thread, only on the call where a turn first had to be dropped, not before and not again; the thread entry for that call does not contain it; `onResume()` then a new overflowing thread nudges once more; no nudge when nothing is dropped; no nudge offline (null agent reply); "new session" and "start over" return the control result with zero `fetch` calls, and a 10-word sentence containing "start over" is not swallowed_ (cases live in `coach-note.test.ts`)
_Outcome:_ the task as written found that `handleDrillTurn` acted on `new` only while the review prompt was open, so it first shipped the `end` fallback. **Superseded by a product decision (design P5.4):** `skeleton.ts` `handleDrillTurn` now sets `newSess = result.sessionAction === "new" && (sessionPrompt || review == null)` and checks `newSess` before `endSession`, so one "new session" starts a new session at once (also in Radio mode, no review spoken); the coach phrase returns `{ responseText: "Starting a new session.", sessionAction: "new" }` again. Skeleton test: `skeleton/src/__tests__/new-session.test.ts` ("new session" outside the prompt calls the new-session path once, no review spoken); the phrase case in `coach-note.test.ts` expects `new`.

**DD-T36** — [x] Recap segment. In `apps/coach/src/content.ts` add optional constructor parameters `recap?: () => string | null` and `isRadio?: () => boolean`. A virtual first chunk that does not count in `index`: `recapPending` starts `true` when `recap()` is non-empty; `next()` hands it out once and clears the flag, with an `inRecap` marker so `currentSegment()` is a fact-less pseudo segment while it plays; `snapshot()` and `currentIndex()` are unchanged (card ids and resume positions stay stable). `seek(number)` clears `recapPending`; `seek(null)` sets it again only if `isRadio?.() !== true` and `recap()` is non-empty (recap is spoken once in Radio mode, not on every loop; re-armed by "new session" with Radio off). Without the new parameters the class behaves exactly as today.
_Req: D17_
_Test: `apps/coach/src/__tests__/` content test — no recap when `recap` is absent or returns `null` (first `next()` is segment 0); with a recap the first `next()` is the recap text, the second is segment 0, and `snapshot()` after segment 0 equals the no-recap snapshot; `seek({segmentIndex: 2})` skips the recap; `seek(null)` with `isRadio` false replays it, with `isRadio` true does not; `currentSegment()` during the recap has no facts and does not return segment 0_ (cases live in `content-recap.test.ts`; `recap()` is read when the recap is about to be handed out, not in the constructor, so `main.ts` can build the source before the handler that the getter reads from)

**DD-T37** — [x] Wire it. In `apps/coach/src/main.ts` (read it first; thin wiring only): create the handler with the pack-namespaced `storage` already built there (`prefixed(...)`), build `recap` as `() => recapText(loadNote(storage))`-style getter that reads the **handler's current note** (expose `recapNote()` on the handler rather than re-reading storage, so "new session" recaps include what was just added), pass `recap` and `isRadio: () => radioBox.checked` to `CoachContentSource`. Before this task read `skeleton.ts` start-up to confirm whether `start()` calls `seek(snapshot)` or `next()` directly on a fresh pack, and make sure a fresh start with a saved note plays the recap first and a resume with a saved position does not. The Reset button needs no change (the note key is inside the namespaced storage); add a test or a comment saying so. No skeleton or storybook change.
_Req: D15, D17_
_Test: TypeScript build; `coach.test.ts`/content test — handler's `recapNote()` reflects a question added in the same session; a storage-backed handler followed by a content source built from it plays the recap first on a fresh start; clearing the namespaced storage empties the note for the next handler; manual check in DD-T38_
_Outcome:_ done (`drill.ts` `recapNote()`, `main.ts` wiring, comment on the Reset handler, tests in `content-recap.test.ts`). Checked in `skeleton.ts`: `start()` calls `content.seek(snapshot.position)` only when a session snapshot exists, otherwise `player.play` calls `next()` directly. So the recap plays on a start without a saved position and after "new session" (Radio off); a restart that restores a saved position resumes without it. The skeleton saves the position after every chunk (including the recap chunk), so in practice a pack that was played for even one chunk resumes silently; see the note under DD-T38.

**DD-T38** — [ ] Verification. `npm test` and the TypeScript build; storybook test asserting no new storage keys are written after a run (D18); confirm `git diff` shows no change under `apps/storybook/` apart from that test, and under `skeleton/` only the DD-T35 product decision (`skeleton.ts`, `new-session.test.ts`). Then the one-time human check with headphones: ask three things, miss a quiz card, close the tab, reopen the same pack, hear the recap sentence once before the first segment, ask "that thing from last time" and get an answer that uses it; in Radio mode confirm the recap is not repeated on the loop; run a long drill-down (6+ long answers) and hear the nudge exactly once, then say "new session" and hear the recap again with the previous points still pinned. Record results in the PR description.
_Req: D18_
_Test: `npm test`; manual headphones check_
_Automated part:_ [x] storybook test "storage keys after a run (D18)" in `apps/storybook/src/__tests__/storybook.test.ts` (only `skeleton:session` is ever written, holding state and the scene id + line; the review storage stays empty). Still open: the test runs, the `git diff` check and the human check. Heads-up for the human check: because a resume with a saved position skips the recap (DD-T37), "close the tab, reopen the same pack, hear the recap" will not happen once the first chunk has been played; the recap is heard after "new session" or after Reset-free fresh starts without a saved position.

## Part 6 — Real documents (D19–D20)

**DD-T39** — [x] Real-document fixes from the first real upload: DOCX soft breaks (`<w:br/>`, `<w:cr/>`, `<w:tab/>`); label lines mapped to the topic heading (English) or skipped (French, other labels); pronoun / long subjects skipped; full-width "？"; "Explain <topic>." questions for ≥ 3 numbered non-Chinese headings, merged in document order; per-text speech language (`lang.ts`). Code by Kiro; this entry appended by Claude because the Kiro append was refused in non-interactive mode.
_Req: D19, D20_
_Test: `apps/coach/src/__tests__/real-docs.test.ts`; real file re-checked by hand (not committed)_

## Part 7 — Practice language (D21–D22)

**DD-T40** — [x] Practice language English / Français: select remembered per browser; recognition `en-US` / `fr-FR`; `lang` sent to `/api/coach`; server and Worker add `Reply language:` and the D21 prompt sentence (AGENT_SYSTEM identical); French facts and "Expliquez". Code by Kiro; this entry appended by Claude (Kiro skipped the whole-file rewrite of this long file).
_Req: D21, D22_
_Test: `practice-lang.test.ts`, server and Worker tests; deployed Worker a50b2a71 answers French for `lang: "fr"`, English for none/en; muted e2e in both languages on the real file_

## Part 8 — Public URL (D23–D24)

**DD-T41** — [x] Public deployment: `scripts/build-site.mjs` → `deploy/public/` (41 files, no `.ts`/tests/maps); front Worker `radio-coach` (static assets, `/api/coach` proxy via service binding `MLAT`, token as Worker secret, 30 req/60 s per IP → 429, upstream failure → 503); mlat-api coach sub-cap `COACH_CAP_USD = 5`. Live: https://radio-coach.yvoolab.workers.dev. Code by Kiro; entry appended by Claude.
_Req: D23, D24_
_Test: `node --test deploy/src/index.test.mjs` (11); mlat-api `worker.test.mjs` (33); live curl (pages 200, `.ts` 404, GET 405, bad body 400, agent 200 EN/FR); muted e2e on the public URL with the real file_
