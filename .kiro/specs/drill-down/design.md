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
