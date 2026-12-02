# Storybook app — Implementation Tasks

Each task is small enough to complete and review in one sitting.
Requirement IDs refer to `.kiro/specs/storybook/requirements.md`.

---

## Setup

**S-T1** — Wire `apps/storybook/` into the root workspace: confirm root `vitest.config.ts` picks up `apps/storybook/src/**/__tests__`, root `tsconfig.json` typechecks it. No new npm dependencies.
_Req: S1_

---

## Skeleton patch

**S-T2** — Add `pauseMs?: number` to `TextChunk` in `skeleton/src/types.ts`. Update the skeleton player to wait `pauseMs ?? 0` ms after TTS resolves before the chunk counts as ended; a barge-in during the wait fires identically to a barge-in during speech.
_Req: S7_

---

## Story types & sample data

**S-T3** — Write `src/story.ts`: define `Choice`, `Scene`, `Story` interfaces and `validateStory(s: Story): string[]` (checks `start` and every `next` point at an existing scene key). Write `src/stories.ts`: export `SAMPLE_STORIES: Story[]` with at least one story, ≥ 2 branch points, 2 different endings; call `validateStory` at module load and `console.error` on violations.
_Req: S1_

---

## Keyword matcher

**S-T4** — Implement `src/match.ts`: `stem(w: string): string` (strips `-s/-es/-ing/-ed`, min 3 chars remain) and `matchChoice(words: string[], choices: Choice[]): Choice | null` (lowercase + stem both sides; return first choice with a keyword hit).
_Req: S3_

**S-T5** — Write `src/__tests__/match.test.ts`: stem strips each suffix correctly; exact keyword match; plural and `-ing` forms match; no match returns `null`; multiple choices returns the first hit.
_Req: S3_

---

## Content source

**S-T6** — Implement `src/content.ts`: `StoryContentSource` implementing `ContentSource`. Constructor takes `StoryState`. `next()` yields scene lines, then the prompt chunk with `pauseMs: 4000`, then defaults to `choices[0].next` (or returns `null` for `end` scenes). `snapshot()` returns `{ scene, line }` only. `seek()` restores state. `jump(sceneId)` resets to the given scene's first line.
_Req: S2, S4_

**S-T7** — Write `src/__tests__/content.test.ts`: lines yield in order; prompt chunk has correct `pauseMs`; default choice advances scene; `end` scene returns `null`; `snapshot()` has exactly the two keys `scene` and `line` (privacy assertion); `seek()` round-trips.
_Req: S2, S4, S5_

---

## Drill handler

**S-T8** — Implement `src/drill.ts`: `StoryDrillHandler` implementing `DrillHandler`. Branches: no choices → gentle response; keyword match → `source.jump` + excited line; "again" → restart scene; no match → gentle nudge. `reviewItems` is always `[]`.
_Req: S3, S5_

**S-T9** — Write `src/__tests__/drill.test.ts`: matching keyword jumps scene and returns non-empty `responseText`; "again" restarts; no match returns gentle response; `reviewItems` is empty on every branch (privacy assertion); handler makes no `fetch` call (network guard).
_Req: S3, S5_

---

## UI & parent mode

**S-T10** — Write `apps/storybook/index.html` and `src/main.ts`: story-picker `<select>` and "Start over" `<button>` hidden by default; "Parent" button issues a `an inline question` multiplication challenge and reveals controls on correct answer; `parentUnlocked` resets to `false` on play start. Wire `StoryContentSource` + `StoryDrillHandler` into `createSkeleton`; persist only `source.snapshot()` to `localStorage`; show state label and last `responseText`.
_Req: S4, S5, S6_

---

## Smoke test

**S-T11** — Write `src/__tests__/drill.integration.test.ts`: seed a two-scene story; verify the full loop — lines play, prompt fires, child speaks a keyword, scene jumps, "again" restarts, `reviewItems` stays empty throughout.
_Req: S1, S2, S3, S5_

---

## Improvise (parent opt-in)

**S-T12** — Write `src/reply.ts`: exported `cleanReply(raw: unknown): string` (plain text, at most 2 sentences, at most 240 characters, `""` when nothing usable).
_Req: S8_

**S-T13** — Extend `src/drill.ts`: `StoryDrillHandler(source, post?, improviseEnabled = () => false)` with an exported `FetchLike` type. After "again" and choice matching, when enabled, POST `{ mode: "story", utterance, context, lang: "en" }` to `/api/coach` (context = title + current scene lines + prompt, ≤ 2000 chars), 8 s timeout via `AbortController` + `setTimeout`, return `{ responseText: cleanReply(text) }` without `contentChanged`. Any failure falls back to the gentle line.
_Req: S8_

**S-T14** — Parent panel: add the `#improvise` checkbox, its note and the updated privacy paragraph to `apps/storybook/index.html`. In `src/main.ts` load/save only the boolean under `radio-coach:story-improvise` and pass `window.fetch.bind(window)` and `() => improviseBox.checked` to the handler.
_Req: S5, S8_

**S-T15** — Front Worker `deploy/src/index.js`: add mode `story`; cap its utterance at 200 characters.
_Req: S8_

**S-T16** — Tests. In `src/__tests__/storybook.test.ts`: off → no call; on + match → no call and jump; on + no match → one call (mode `story`, scene context), reply spoken, `contentChanged` not true; error, non-200, empty reply, timeout → gentle line; long reply trimmed; `cleanReply` rules; end-to-end run with improvisation on writes only `skeleton:session` and no utterance text. In `deploy/src/index.test.mjs`: `story` accepted, utterance cut to 200. All existing tests keep passing.
_Req: S5, S8_

**S-T17** — ✅ Done (with S9). Update the storybook steering line "no network calls from app code" to mention the S8 opt-in exception. Done in `.kiro/steering/storybook.md`: offline by default, network only when a parent turns on improvisation, utterance never stored, replies never a question, long stretches between questions.
_Req: S5, S8, S9_

---

## Story rhythm

**S-T18** — Rewrite the scene lines in `apps/storybook/src/stories.ts`: at least 5 lines per scene (endings too), warm and simple for ages 4 to 8, something happening in each stretch, nothing scary. Keep scene ids, prompts, choices, labels and keywords. Existing lines stay first in their scenes; new lines follow. In `meadow`, "Pip looked around. On one side was a dark, deep forest. On the other side was a sparkly river." stays last.
_Req: S9_

**S-T19** — Change `cleanReply` in `src/reply.ts`: drop every sentence ending with `?` before the 2-sentence and 240-character limits; return `""` when nothing is left.
_Req: S8, S9_

**S-T20** — Tests in `src/__tests__/storybook.test.ts`: every scene has ≥ 5 lines; no path from start to an ending asks more than 2 questions; meadow still starts with its two opening lines and ends with the "Pip looked around" line; `cleanReply` drops question sentences, returns `""` for question-only text, never returns text ending with `?`; a question-only reply falls back to the gentle line. Adjust the "stops after an ending" test to read the rest of the scene before expecting `null`. All other tests keep passing.
_Req: S9_
