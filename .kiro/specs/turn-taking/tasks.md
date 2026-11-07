# Turn-taking — Implementation Tasks

Each task is small enough to complete and review in one sitting.
Requirement IDs refer to `.kiro/specs/turn-taking/requirements.md`.

---

## VAD hangover

**T-T1** — [x] Set `hangoverFrames: 30` (900 ms) in `skeleton.ts` when constructing `VAD`, replacing the earlier 360 ms value that caused two-sentence answers to split into multiple turns.
_Req: T2_
_Test: `skeleton/src/__tests__/vad.test.ts`_

---

## VAD unit tests

**T-T2** — [x] Write `skeleton/src/__tests__/vad.test.ts`: pin the hangover timing with fake-timer tests. Scenarios: loud×10 / silent×20 / loud×10 / silent×40 → exactly one `speechstart` and one `speechend`; `speechend` does not fire before `hangoverFrames` silent frames elapse; `setActive(false)` mid-speech suppresses `speechend`; all-silent input fires no events.
_Req: T2, T5_
_Test: `skeleton/src/__tests__/vad.test.ts`_

---

## Barge-in and single recognition

**T-T3** — [x] Implement barge-in in `skeleton.ts`: on `speechstart`, call `player.pause()` (if `PLAY`) or `cancelSpeech()` + `clearReviewTimer()` (if `DRILL`), transition to `LISTEN`, increment `turn`, and start `asr.transcribe()` immediately. On `speechend`, transition to `DRILL` and call `handleDrillTurn(turn)`, which awaits the already-running transcript promise. Use the stale-turn guard (`myTurn !== turn`) to discard concurrent continuations.
_Req: T1, T3_
_Test: `skeleton/src/__tests__/integration.test.ts`_

---

## Integration smoke test

**T-T4** — [x] Write `skeleton/src/__tests__/integration.test.ts`: full IDLE → PLAY → LISTEN → DRILL → PLAY cycle using synthetic `speechstart`/`speechend` on the injected event bus, stubbed browser APIs (AudioContext, getUserMedia, SpeechRecognition, speak). Assert: drill handler called with the stub transcript; TTS spoken the response; session saved with `state: "PLAY"`; review item upserted. Additional scenarios: pause/resume; barge-in with gated-speak (no chunk skipped); review question asked and answered; unanswered review times out; `contentChanged` drops the interrupted chunk; `pauseMs` waits before the next chunk; answer given before the question finishes still counted.
_Req: T1, T2, T3, T5_
_Test: `skeleton/src/__tests__/integration.test.ts`_

---

## Early recognition start for review questions

**T-T5** — [x] Modify `afterChunkEnded` in `skeleton.ts`: after `speak(due.question)` resolves and the state is still `DRILL`, call `startEarlyTranscript()` which starts `asr.transcribe()` and self-nulls the promise if it resolves to `""` (browser ~8 s silence auto-end, case a). In the `speechstart` handler, when `transcript` is already non-null (early start is running), skip the `asr.transcribe()` call and only increment `turn`. In the review timeout (case b), call `asr.abort()` and clear `transcript` before rating Again. Case (c) barge-in during PLAY is unchanged.
_Req: T4, T5_
_Test: `skeleton/src/__tests__/early-asr.test.ts`_
