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
