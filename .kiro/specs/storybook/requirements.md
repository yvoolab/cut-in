# Storybook app requirements

Built on `skeleton/` (see `.kiro/specs/skeleton/`). The app supplies a content source and a drill handler; everything else is the skeleton's.

## S1 Story graph
A story SHALL be data: `{ id, title, start, scenes: { [id]: { lines: string[], prompt?: string, choices?: [{ label, keywords: string[], next }], end?: boolean } } }`.
The app SHALL ship at least one sample story with at least two branch points and two different endings, and SHALL validate that every `next` and `start` points at an existing scene.

## S2 Ambient story
The content source SHALL read the current scene's lines one by one as text chunks.
WHEN a scene with choices has finished THE SYSTEM SHALL ask its prompt, wait a few seconds of silence (a text chunk with `pauseMs`), and IF nobody answered SHALL continue with the first choice.
WHEN an ending scene finishes THE SYSTEM SHALL stop.

## S3 Child changes the plot
WHEN the child speaks during a scene that has choices THE SYSTEM SHALL match the words against each choice's keywords (case-insensitive, simple plural / -ing stems) and, on a match, jump to that choice's scene and say one short excited line ("Ooh, the cave!").
WHEN nothing matches THE SYSTEM SHALL say a gentle line and keep going; saying "again" SHALL restart the current scene.

## S4 Resume
The content source SHALL snapshot and seek `{ scene, line }`, so the story continues tomorrow from the same scene.

## S5 Privacy
The drill handler SHALL NOT return review items. No utterance text SHALL be written to any storage. The app SHALL make no network calls of its own.

## S6 Parent mode
Story picker and "start over" SHALL be hidden until a parent passes a simple adult check (e.g. a multiplication question); parent mode SHALL lock again on Start.

## S7 Skeleton support
The skeleton's `TextChunk` SHALL accept an optional `pauseMs`: the player waits that long after speaking before the chunk counts as ended; a barge-in during the wait behaves like a barge-in during speech.

## S8 Improvise when the child says something unexpected (parent opt-in)
Added 2026-12-02 (Del): the child can cut in at any moment. A word that matches a choice still jumps to that branch offline (S3). Anything else can now get a short reply in the story's own voice, if a parent turned it on.

- The parent panel SHALL have a checkbox "Let the story answer in its own words" with the note "Uses an AI model: what your child says is sent to it and is not stored." Default off. Only this boolean MAY be kept, in localStorage key `radio-coach:story-improvise`.
- WHEN improvisation is on AND an utterance matches neither "again" nor a choice THE SYSTEM SHALL POST `{ mode: "story", utterance, context, lang: "en" }` to `/api/coach`, where `context` is the story title plus the current scene's lines and prompt (at most 2000 characters), speak the reply, and then continue the story from where it was interrupted (`contentChanged` not set).
- The reply SHALL be cleaned before it is spoken: plain text only, at most 2 sentences and at most 240 characters. An empty reply, a network error, a non-200 status or no answer within 8 s SHALL fall back to the existing gentle line.
- WHEN improvisation is off THE SYSTEM SHALL make no network call (S5 still holds in that case).
- Privacy: the utterance SHALL NOT be written to any storage, by the page or by the front Worker (it only forwards). No review items.
- Front Worker (`deploy/src/index.js`): accept mode `story`; cap its utterance at 200 characters; the 10 s upstream timeout applies.
- Upstream (outside this repo, written by Claude): mode `story` replies in at most two short, warm sentences that fit the story so far, for a child aged 4 to 8, then leads back to the story; nothing scary, violent or adult; never asks for personal information.
- Unit tests SHALL cover: off → `fetch` never called; on + a choice matched → no `fetch`, jump as before; on + no match → one `fetch` with mode `story` and the scene context, reply spoken, `contentChanged` not true; failure, non-200 and timeout → gentle line; long reply trimmed to 2 sentences and 240 characters; nothing written to storage (extend the S5 test); Worker accepts `story` and caps the utterance at 200. Existing tests keep passing.

S5 amendment: "The app SHALL make no network calls of its own" now reads "… unless a parent turned on S8 improvisation".
