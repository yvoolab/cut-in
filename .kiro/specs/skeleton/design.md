# Skeleton — Architecture Design

## Modules

| Module | Responsibility |
|---|---|
| `audio-player` | Streams content chunks via Web Audio API; exposes play/pause/seek. |
| `vad` | Voice-activity detection via a native energy-based RMS/hangover algorithm using the Web Audio API `AnalyserNode`; emits `speechstart` / `speechend` on an `EventTarget`. Headphones-first: no echo-cancellation dependency. |
| `asr` | Wraps Web Speech API (or a server endpoint fallback) to turn a speech chunk into a transcript string. |
| `state-machine` | Pure finite-state machine (no I/O); owns all valid transitions; serialisable. |
| `session-store` | Persists and restores state-machine snapshot + playback position to `localStorage`. |
| `review-store` | FSRS scheduling: stores cards, computes due dates, returns next due item. |
| `skeleton` | Orchestrator. Wires the above modules together; exposes the `AppAdapter` surface to apps. Accepts an `eventBus?: EventTarget` option so tests can inject synthetic VAD events. |
| `types` | Shared TypeScript interfaces only; no runtime code. |

Apps live outside `skeleton/`. They depend on `skeleton`, never on each other.

## State machine (R3)

States and legal transitions:

| From | Event | To | Guard |
|---|---|---|---|
| IDLE | `load` | PLAY | content source provided |
| PLAY | `speech_start` | LISTEN | — |
| PLAY | `pause_requested` | PAUSED | — |
| LISTEN | `speech_end` | DRILL | utterance non-empty |
| LISTEN | `silence_timeout` | PLAY | no utterance received |
| DRILL | `drill_done` | PLAY | — |
| DRILL | `speech_start` | LISTEN | — |
| PAUSED | `resume` | PLAY | — |
| ANY | `reset` | IDLE | — |

All other (state, event) pairs are rejected and throw `IllegalTransitionError`.

## AppAdapter — interfaces an app must implement (R6)

```ts
// skeleton/types.ts  (interfaces only, no implementation)

interface ContentSource {
  /** Return the next audio chunk URL or AudioBuffer; null when exhausted. */
  next(): Promise<AudioChunk | null>;
  /** Restore to a previously saved position opaque token. */
  seek(position: unknown): Promise<void>;
  snapshot(): unknown; // opaque, JSON-serialisable
}

interface DrillHandler {
  /**
   * Called with the user's utterance when the machine enters DRILL.
   * Returns the spoken response and any review items to upsert.
   */
  handle(utterance: string): Promise<DrillResult>;
}

interface DrillResult {
  responseText: string;       // skeleton speaks this via TTS
  reviewItems?: ReviewItem[]; // upserted into the review store
}

interface ReviewItem {
  id: string;
  question: string;
  answer: string;
}

interface AppAdapter {
  content: ContentSource;
  drill: DrillHandler;
}
```

The `skeleton` factory accepts an `AppAdapter` and returns a `SkeletonController` with `start()`, `pause()`, `resume()`, and `dispose()`.

## VAD — energy-based RMS with hangover (R2)

No external library. Uses the Web Audio API `AnalyserNode` polled at `frameIntervalMs` (default 30 ms):

1. Feed `getByteTimeDomainData()` into RMS: `√(Σ((sample−128)/128)² / N)`.
2. If `rms ≥ speechThreshold` (default 0.01) → frame is loud; reset hangover counter and emit `speechstart` if not already active.
3. While in speech but `rms < threshold`: decrement hangover counter (default 12 frames ≈ 360 ms).
4. When hangover reaches 0 → emit `speechend`.

Headphones-first: no loudspeaker echo to cancel, so a simple amplitude threshold is sufficient. The mic stream is never stored — it flows only through the `AnalyserNode` and is never routed to the audio destination.

## FSRS review store (R5)

- Wraps the [`ts-fsrs`](https://github.com/open-spaced-repetition/ts-fsrs) library (MIT, ~4 kB gzip).
- One `Card` per `ReviewItem.id`, stored as JSON in `localStorage` under `skeleton:fsrs:cards`.
- API surface:

| Method | Behaviour |
|---|---|
| `upsert(item)` | Create card if new; no-op if card already exists for that id. |
| `nextDue(): Card \| null` | Return the card with the earliest due date that is ≤ now. |
| `rate(id, rating)` | Apply FSRS rating (Again/Hard/Good/Easy); persist updated card. |

Due items are offered as drill prompts before new content (PLAY → DRILL via `review_due` event, not shown above for brevity but handled in `skeleton` orchestrator).

## Property-based tests (R3, R5)

Using **fast-check**:

**R3 — illegal transitions never silently succeed**
- Arbitrary: pick a random state and a random event not in the legal table.
- Property: `transition(state, event)` always throws `IllegalTransitionError`.

**R3 — legal transition sequences reach expected state**
- Arbitrary: generate a random valid walk through the transition table.
- Property: final state matches the deterministic result of applying each event in order.

**R5 — intervals non-decreasing on successive "good" ratings**
- Arbitrary: a new card + sequence of 3–10 consecutive `Good` ratings.
- Property: each `scheduledDays` value ≥ the previous one.

**R5 — due date never in the past after a review**
- Arbitrary: a card in any state + a random rating.
- Property: `card.due >= Date.now()` immediately after `rate()`.
