# Skeleton — Implementation Tasks

Each task is small enough to complete and review in one sitting.
Requirement IDs refer to `.kiro/specs/skeleton/requirements.md`.

---

## Setup

**T1** ✅ — Initialise the `skeleton/` package: `package.json` with `"type": "module"`, TypeScript `tsconfig.json` (strict, `moduleResolution: bundler`), Vitest config, and `fast-check` + `ts-fsrs` as dependencies.
_Req: all_

---

## Types (R3, R5, R6)

**T2** ✅ — Write `skeleton/src/types.ts`: `AppState` union, `SkeletonEvent` union, `ContentSource`, `DrillHandler`, `DrillResult`, `ReviewItem`, `AppAdapter`, `SkeletonController` interfaces. No implementation.
_Req: R3, R5, R6_

---

## State machine (R3)

**T3** ✅ — Implement `skeleton/src/state-machine.ts`: transition table as a plain `Map<AppState, Map<SkeletonEvent, AppState>>`, `transition()` function, `IllegalTransitionError` class. Pure — no I/O.
_Req: R3_

**T4** ✅ — Write property-based tests in `skeleton/src/__tests__/state-machine.test.ts`:
- illegal (state, event) pairs always throw.
- valid random walks reach the expected state.
_Req: R3_

---

## Audio player (R1)

**T5** ✅ — Implement `skeleton/src/audio-player.ts`: accepts a `ContentSource`; exposes `play()`, `pause()`, `seek(position)`. Uses the Web Audio API (`AudioContext`). Fires a `'chunk-ended'` event when a chunk finishes so the orchestrator can load the next one.
_Req: R1_

---

## VAD (R2)

**T6** ✅ — Implement `skeleton/src/vad.ts`: native energy-based VAD using the Web Audio API `AnalyserNode` (RMS threshold with hangover); emits `speechstart` and `speechend` as `CustomEvent` on a provided `EventTarget`. Stays silent when the state machine is not in PLAY. No external library — headphones-first makes a simple amplitude threshold sufficient.
_Req: R2_

---

## ASR (R2)

**T7** ✅ — Implement `skeleton/src/asr.ts`: accepts audio frames from VAD; returns a `Promise<string>` transcript. Primary path: Web Speech API. Fallback path: POST to `/api/asr` (app-supplied base URL). Transcript is held in memory only — never written to storage.
_Req: R2, R6 (kids privacy)_

---

## Review store (R5)

**T8** ✅ — Implement `skeleton/src/review-store.ts`: `upsert(item)`, `nextDue()`, `rate(id, rating)` backed by `localStorage` key `skeleton:fsrs:cards`. Use `ts-fsrs` for scheduling.
_Req: R5_

**T9** ✅ — Write property-based tests in `skeleton/src/__tests__/review-store.test.ts`:
- successive Good ratings produce non-decreasing `scheduledDays`.
- `card.due >= Date.now()` immediately after every `rate()` call.
_Req: R5_

---

## Session store (R4)

**T10** ✅ — Implement `skeleton/src/session-store.ts`: `save(snapshot)` and `restore(): Snapshot | null` using `localStorage` key `skeleton:session`. `Snapshot` = `{ state: AppState; position: unknown }`.
_Req: R4_

---

## Orchestrator (R1–R6)

**T11** ✅ — Implement `skeleton/src/skeleton.ts`: the `createSkeleton(adapter: AppAdapter): SkeletonController` factory. Wire audio-player, VAD, ASR, state-machine, session-store, review-store. On `speechend`: run ASR → `DrillHandler.handle()` → upsert review items → speak response via `SpeechSynthesisUtterance` → transition to PLAY.
_Req: R1, R2, R3, R4, R5, R6_

**T12** ✅ — Add the `review_due` path in the orchestrator: after each chunk ends, call `reviewStore.nextDue()`; if a card is due, pause content and start a drill turn with that card's question instead of waiting for barge-in.
_Req: R5_

---

## Integration smoke test

**T13** ✅ — Write `skeleton/src/__tests__/integration.test.ts` using a stub `AppAdapter` (no real audio): run the full IDLE → PLAY → LISTEN → DRILL → PLAY cycle; assert session is saved after the drill turn and can be restored.
_Req: R1, R2, R3, R4, R6_

---

## Export

**T14** ✅ — Write `skeleton/src/index.ts` re-exporting `createSkeleton`, `AppAdapter`, `SkeletonController`, and all public types. Confirm the package builds without errors (`tsc --noEmit`).
_Req: R6_
