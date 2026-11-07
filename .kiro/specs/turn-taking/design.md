# Turn-taking — Architecture Design

## Context

The skeleton orchestrator (`skeleton/src/skeleton.ts`) wires the VAD (`vad.ts`), ASR (`asr.ts`), and state machine together.  The turn-taking requirements address how those three components interact in real speech: barge-in (T1), sentence pauses that must not split an answer (T2), single recognition per turn (T3), and early recognition start for review questions (T4).

The fixes for T1–T3 are already built and tested.  T4 is not yet implemented.

---

## Components

### `skeleton/src/vad.ts` — energy-based VAD

`VAD` runs a `setInterval` every `frameIntervalMs` ms (default 30 ms).  Each tick it reads a `Uint8Array` from an `AnalyserNode`, computes RMS, and compares against `speechThreshold` (default 0.01).

**Hangover counter** is the key parameter for T2:

```
if (isLoud) {
  hangoverCount = hangoverFrames;   // reset on every loud frame
  if (!speechActive) { fire "speechstart"; speechActive = true; }
} else if (speechActive) {
  if (hangoverCount > 0) { hangoverCount--; }
  else                   { fire "speechend"; speechActive = false; }
}
```

`hangoverFrames: 30` means the VAD stays "on" for 30 × 30 ms = **900 ms** of continuous silence before firing `speechend`.  This covers natural sentence pauses (typically 400–600 ms) without splitting a two-sentence answer into two turns.

`setActive(false)` silently resets `speechActive` and `hangoverCount` without firing `speechend`.  This is used during DRILL and PAUSED so VAD events are suppressed.

`skeleton.ts` constructs the VAD with `hangoverFrames: 30` directly:

```ts
const vad = new VAD({
  audioContext: vadAudioContext,
  getUserMedia,
  eventTarget: bus,
  speechThreshold: 0.01,
  hangoverFrames: 30,    // 900 ms — covers natural sentence pauses
  frameIntervalMs: 30,
});
```

### `skeleton/src/asr.ts` — ASR wrapper

`ASR.transcribe()` starts a `SpeechRecognition` instance and resolves with the final transcript.  It does **not** restart on internal errors — one call, one answer.  `abort()` stops any in-flight recognition.

### `skeleton/src/skeleton.ts` — orchestrator

The event bus (`EventTarget`) carries `"speechstart"` and `"speechend"` from the VAD to the orchestrator.

**T1 — Barge-in:**

```ts
bus.addEventListener("speechstart", () => {
  if (state === "PLAY") {
    player.pause();           // stop TTS/audio immediately
  } else if (state === "DRILL") {
    cancelSpeech?.();         // stop the coach's reply TTS
    clearReviewTimer();       // cancel any review timeout
  } else { return; }
  send("speech_start");       // → LISTEN
  turn++;
  transcript = asr.transcribe().catch(() => "");  // start ASR now
});
```

`transcript` is a `Promise<string>` started at `speechstart`, not at `speechend`.  This gives ASR the most time possible to accumulate the user's words.

**T2 — Sentence pauses / T3 — One recognition per answer:**

```ts
bus.addEventListener("speechend", () => {
  if (state !== "LISTEN") return;
  send("speech_end");           // → DRILL
  void handleDrillTurn(turn);
});
```

`handleDrillTurn` awaits the already-running `transcript` promise:

```ts
async function handleDrillTurn(myTurn: number): Promise<void> {
  const utterance = ((await transcript) ?? "").trim();
  if (myTurn !== turn) return;   // stale-turn guard
  …
}
```

Because `transcript` is a single promise started at `speechstart` and not restarted during the hangover period, sentence pauses do not produce multiple recognitions (T3).  The `myTurn !== turn` guard discards any stale continuations from a previous turn (T3 second clause).

**T4 — Early recognition start (not yet built):**

T4 requires that when the skeleton transitions `PLAY → DRILL` via `review_due` (i.e. the coach is about to ask a review question), ASR is started immediately as the question finishes playing — without waiting for `speechstart`.  The design for this:

1. After `speak(due.question)` resolves (the question has been read aloud), if the state is still `DRILL` (no barge-in yet), start `transcript = asr.transcribe().catch(() => "")` immediately.
2. If a `speechstart` arrives while `transcript` is already running, do **not** start a new recognition (T3 still holds) — just increment `turn` and let the existing promise resolve.
3. `speechend` proceeds as today: awaits `transcript`, runs `handleDrillTurn`.

This avoids the 200–300 ms recognition start-up gap observed when a user answers a short question ("not found") before the browser has initialised recognition.

---

## Timing diagram

```
                        30 ms frames
                        ◄──────────────────────────────────────────►

BARGE-IN (T1):
  PLAY ──── speechstart ──────────────────────────────── speechend ──► DRILL → PLAY
              │ player.pause()                              │ handleDrillTurn
              │ ASR.transcribe() starts                     │ await transcript

SENTENCE PAUSE (T2, 30-frame hangover = 900 ms):
  LISTEN  ░░░░░░░░ [loud] ░░░░ [pause ≤ 900 ms] ░░░░ [loud] ░░░░░░░░ [silent > 900 ms] ──► speechend
          ASR keeps running throughout (T3)

EARLY START (T4, not built):
  PLAY ──── review_due ──► DRILL
                                │ speak(question) ──► resolved
                                │ ASR.transcribe() starts HERE  ← new
                                │ (200–300 ms before user speaks)
                                ▼
                         speechstart arrives: turn++, no new ASR
                         speechend: await transcript → handleDrillTurn
```

---

## State machine interaction

Relevant transitions (from `state-machine.ts`):

| From | Event | To |
|---|---|---|
| `PLAY` | `speech_start` | `LISTEN` |
| `LISTEN` | `speech_end` | `DRILL` |
| `DRILL` | `drill_done` | `PLAY` |
| `PLAY` | `review_due` | `DRILL` |

`speechstart` during `DRILL` (barge-in on a coach reply) goes directly `DRILL → LISTEN` via `speech_start` — the existing code already handles this.

---

## Testing strategy

**Unit — `skeleton/src/__tests__/vad.test.ts`** (already exists, T2 pinned):
- Loud×10, silent×20, loud×10, silent×40 → exactly one `speechstart`, one `speechend`.
- `speechend` does not fire before 30 silent frames have elapsed.
- `setActive(false)` mid-speech suppresses `speechend`.
- All-silent → no events.

**Integration — `skeleton/src/__tests__/integration.test.ts`** (already exists, T1/T3 covered):
- Full IDLE → PLAY → LISTEN → DRILL → PLAY cycle via synthetic `speechstart`/`speechend` events on the bus.
- Session saved after the drill turn.
- Review item upserted into `reviewStorage`.
- Pause / resume does not throw.
- Barge-in during a gated-speak resolves correctly; no chunk skipped.
- Review question asked, user answers, card rated; unanswered review times out.

**T4 (not yet built)** — when implemented, add a test: start a review turn, fire `chunk-ended` to trigger `afterChunkEnded`, wait for the question speak to resolve, assert that `transcript` is already non-null (ASR started) before any `speechstart` event.

**Browser verification (T5)** — run the real-Chrome test (`--use-file-for-fake-audio-capture` with a WAV containing two-sentence answers separated by a 600 ms pause): confirm one `LISTEN` state per answer, no `aborted` recognition errors in the console.  Accuracy itself is checked with a real voice and headphones (synthetic mic does not transcribe reliably in browser speech recognition).
