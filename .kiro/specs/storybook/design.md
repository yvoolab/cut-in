# Storybook app — Architecture Design

## File layout

```
apps/storybook/
  index.html
  src/
    story.ts          Story / Scene / Choice types + validator
    stories.ts        sample story data (≥ 2 branch points, 2 endings)
    match.ts          keyword matcher with plural/-ing stems
    content.ts        StoryContentSource implements ContentSource
    drill.ts          StoryDrillHandler implements DrillHandler
    main.ts           browser entry: wires skeleton + UI events
    __tests__/
      story.test.ts
      match.test.ts
      content.test.ts
      drill.test.ts
```

Served by the repo-root `server.mjs` alongside `apps/coach/` (no new server needed).

## Data types

```ts
// story.ts
interface Choice  { label: string; keywords: string[]; next: string }
interface Scene   { lines: string[]; prompt?: string; choices?: Choice[]; end?: boolean }
interface Story   { id: string; title: string; start: string; scenes: Record<string, Scene> }

// content.ts snapshot (S4)
type StorySnapshot = { scene: string; line: number }

// shared state object passed by reference between source and drill handler
interface StoryState { story: Story; sceneId: string; lineIndex: number }
```

## Skeleton change — TextChunk.pauseMs (S7)

`skeleton/src/types.ts`: add optional field to `TextChunk`:

```ts
export interface TextChunk {
  text: string;
  pauseMs?: number;   // player waits this long after TTS ends before chunk counts as finished;
                      // a barge-in during the wait is treated identically to one during speech
}
```

No other skeleton files change. The player checks `chunk.pauseMs ?? 0` after the TTS promise resolves.

## story.ts — S1

`validateStory(s: Story): string[]` — returns an array of error strings (empty = valid):
- every `scene.choices[*].next` and `s.start` must key into `s.scenes`.

`stories.ts` exports `SAMPLE_STORIES: Story[]` (≥ 1 story). The story is validated at module load; a console error is thrown if invalid (dev guard, not user-facing).

## match.ts — S3

```ts
stem(w: string): string   // strips trailing -s / -es / -ing / -ed (one pass, min 3 chars remain)
matchChoice(words: string[], choices: Choice[]): Choice | null
```

`matchChoice` lowercases input words, stems them, then for each choice checks whether any stemmed keyword appears in the stemmed word list. Returns the first matching choice, or `null`.

## content.ts — S2, S4

`StoryContentSource implements ContentSource`

- Constructor: `(state: StoryState)`
- `next()`:
  1. Yield remaining `lines[lineIndex++]` for the current scene as `TextChunk { text }`.
  2. When lines are exhausted and scene has `choices`: yield `TextChunk { text: scene.prompt ?? "What happens next?", pauseMs: 4000 }` then yield a silent sentinel that advances to `choices[0].next` (default choice) — returns that next scene's first line.
  3. When scene has `end: true` after last line: return `null`.
- `snapshot()`: `{ scene: state.sceneId, line: state.lineIndex }` — **only the position, never any utterance text** (S5).
- `seek(pos: StorySnapshot)`: restores `state.sceneId` and `state.lineIndex`.
- `jump(sceneId: string)`: sets `state.sceneId = sceneId; state.lineIndex = 0` — called by the drill handler on a match.

## drill.ts — S3, S5

`StoryDrillHandler implements DrillHandler`

- Constructor: `(state: StoryState, source: StoryContentSource)`
- `handle(utterance)`:
  1. Utterance is used in memory only; **never written to storage, logs, or sent over the network**.
  2. If current scene has no choices: return gentle `{ responseText: "Keep listening!", reviewItems: [] }`.
  3. Run `matchChoice(words, scene.choices)`.
  4. On match: call `source.jump(choice.next)`; return `{ responseText: "Ooh, the ${choice.label}!", reviewItems: [] }`.
  5. If utterance contains "again": call `source.jump(state.sceneId)` (restart scene); return `{ responseText: "Let's try again!", reviewItems: [] }`.
  6. No match: return `{ responseText: "Hmm, tell me more!", reviewItems: [] }`.
  7. `reviewItems` is always empty — **no FSRS data is created for a child's voice** (S5).

## Privacy guarantees (S5)

| Guarantee | How it is enforced | Test proof |
|---|---|---|
| No audio stored | `handle()` receives the transcript string from the skeleton; the drill handler discards it after use | `drill.test.ts` asserts `reviewItems` is empty and inspects no side-effects |
| No utterance in storage | `snapshot()` returns only `{ scene, line }`; localStorage write path in `main.ts` calls only `source.snapshot()` | `content.test.ts` asserts snapshot shape has exactly two keys |
| No network calls | No `fetch` in any storybook module | `match.test.ts`, `drill.test.ts` run in Node without network; any accidental `fetch` would throw |
| FSRS store untouched | `reviewItems: []` always | `drill.test.ts` asserts the array is empty for every branch |

## Parent mode (S6)

`main.ts` keeps a boolean `parentUnlocked` (memory only, never persisted).
The story-picker `<select>` and "Start over" `<button>` are `hidden` in HTML.
A "Parent" `<button>` presents a multiplication challenge via `prompt()`; on correct answer `parentUnlocked = true` and the controls become visible.
On "Start" (play begins) `parentUnlocked` is reset to `false` and controls re-hidden.

## Testing strategy

Pure modules (`story`, `match`, `content`, `drill`) tested with vitest in Node — no browser APIs needed. `main.ts` is not unit-tested (thin wiring only). Tests live in `src/__tests__/`.

## Review notes (applied 2026-11-07)

Generated by Kiro from the requirements; adjusted on review before implementation:

- **Branch jump vs. replay**: after a barge-in the skeleton replays the interrupted chunk. After a jump that would replay a line from the *old* scene, so `DrillResult` gained `contentChanged?: boolean`; when set, the skeleton drops the interrupted chunk and continues from the content source's new position.
- **Order in `handle()`**: "again" is checked before choice matching; every branch that moves the story returns `contentChanged: true`.
- **Parent mode**: an inline multiplication question (input + button), not `prompt()` (blocking dialogs break the audio loop and automation).
- **Privacy proofs**: Node 24 has a global `fetch`, so "would throw" proves nothing. Instead: (1) an end-to-end test runs the real skeleton with the storybook adapter and a stub recogniser returning a marker word, then asserts no storage value contains it and the review store is empty; (2) a source scan asserts no storybook module references `fetch`, `XMLHttpRequest`, `WebSocket` or `sendBeacon`.
- **Snapshot**: `{ scene, line }` where `line` counts handed-out chunks in the scene (lines, then the prompt); `seek` steps back one so the interrupted line is heard again tomorrow.

