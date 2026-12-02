# Coach app — Implementation Tasks

Each task is small enough to complete and review in one sitting.
Requirement IDs refer to `.kiro/specs/coach/requirements.md`.

---

## Setup

**C-T1** — Wire `apps/coach/` into the root workspace: root `vitest.config.ts` picks up `apps/*/src/**/__tests__`, root `tsconfig.json` typechecks it, `tsconfig.build.json` emits `dist/`. No new npm dependencies.
_Req: C1_

---

## Data types & sample packs

**C-T2** — Write `src/packs.ts`: define the `Pack`, `Segment`, `Fact` TypeScript interfaces and export `SAMPLE_PACKS: Pack[]` — one `revise` pack (e.g. HTTP status codes) and one `interview` pack (e.g. five behavioural questions). Pure data, no runtime logic.
_Req: C1_

---

## Notes parser

**C-T3** — Implement `src/notes.ts`: `parseNotes(raw: string): Pack`. Split raw text into segments on blank lines / sentence boundaries. Extract facts matching `Term: def`, `Term - def`, `X is Y.` patterns as `{ q: "What is X?", a: def }`. Return a `revise` pack.
_Req: C2_

**C-T4** — Write `src/__tests__/notes.test.ts`: test segment splitting on blank lines, fact extraction for each of the three patterns, and a plain-paragraph segment that yields no facts.
_Req: C2_

---

## Grading

**C-T5** — Implement `src/grade.ts`: `gradeAnswer(userAnswer: string, expected: string): 1 | 2 | 3 | 4`. Tokenise to lowercase, strip punctuation, collect key words (≥ 4 chars, not stop words). Return 4 (Easy) if ≥ 90 % matched, 3 (Good) if ≥ 50 %, 1 (Again) otherwise.
_Req: C4_

**C-T6** — Write `src/__tests__/grade.test.ts`: exact match → Easy; partial match → Good; no match → Again; case / punctuation insensitivity.
_Req: C4_

---

## Feedback

**C-T7** — Implement `src/feedback.ts`: `buildFeedback(utterance: string, question: string): string`. Apply the rule cascade from the design: short answer, concrete result, STAR cues, filler ratio, default. One sentence out.
_Req: C5_

**C-T8** — Write `src/__tests__/feedback.test.ts`: one test per rule branch; assert output is a single sentence (no full stop beyond the first).
_Req: C5_

---

## Content source

**C-T9** — Implement `src/content.ts`: `CoachContentSource` implementing `ContentSource`. Constructor takes a `Pack`. `next()` returns `TextChunk` for each segment in order, then `null`. `snapshot()` / `seek()` persist and restore `{ segmentIndex }`. Expose `currentSegment(): Segment | null`.
_Req: C3_

---

## Drill handler

**C-T10** — Implement `src/drill.ts`: `CoachDrillHandler` implementing `DrillHandler`. Handles `context.review` grading (calls `gradeAnswer`), `repeat` utterance (returns `responseText: "__repeat__"`), `revise` mode fact card creation, and `interview` mode feedback (calls `/api/coach` with 3 s timeout, falls back to `buildFeedback` silently).
_Req: C4, C5, C6_

**C-T11** — Write `src/__tests__/drill.test.ts`: stub `fetch`. Test each branch: review answer Easy, review answer Again (response includes correct answer), repeat, revise-mode card creation, interview-mode online path, interview-mode offline fallback.
_Req: C4, C5, C6_

---

## Server

**C-T12** — Write `server.mjs`: stdlib-only Node HTTP server. Serves static files from `apps/coach/` (mime types for html/js/css). Handles `POST /api/coach`: reads `ANTHROPIC_API_KEY` from `process.env`, forwards `{ mode, utterance, context }` to the Claude Messages API, returns `{ text }`. Returns HTTP 503 (no body) when the key is absent or the upstream call fails.
_Req: C6, C7_

---

## UI

**C-T13** — Write `apps/coach/index.html` and wire `src/main.ts`: pack `<select>` (options from `SAMPLE_PACKS` + "Paste notes"), notes `<textarea>` (visible when "Paste notes" selected), Start / Pause `<button>`, state `<span>` (PLAY / LISTEN / DRILL / PAUSED), transcript `<div>`. `main.ts` constructs `CoachContentSource` + `CoachDrillHandler`, calls `createSkeleton`, updates UI on state changes, intercepts `__repeat__` from drill to call `source.seek`.
_Req: C7_

---

## Smoke test

**C-T14** — Write `src/__tests__/drill.integration.test.ts`: use a stub `CoachContentSource` seeded with two segments and stub `fetch`. Run: `handle` with no context (revise) → assert `ReviewItem[]` returned; `handle` with `context.review` → assert grade and response text; confirm `currentSegment` advances after `seek`.
_Req: C3, C4, C5_

---

## Naming

- [x] **C-T15** — Rename the Radio switch label in `apps/coach/index.html` to `Listen only: loop the pack, no questions` and say `In Listen only mode` in the hint paragraph. Checkbox id `radio`, `radio.ts`, identifiers, storage keys and tests stay as they are.
_Req: C18_

---

## Default pack

- [x] **C-T16** — Add `src/choosepack.ts` exporting `DEFAULT_PACK_ID = "ai-engineer"` and the pure `choosePack(queryValue, storedValue, optionIds)`: valid query, then valid stored value, then the default (first option if the default is absent). `main.ts` calls it for the initial pack selection; a valid `?pack=` is still stored. Test in `src/__tests__/choosepack.test.ts`: empty storage and no query gives `ai-engineer`; a stored `http-status` wins; a valid query wins; invalid values fall back. The menu order is unchanged.
_Req: C19_
