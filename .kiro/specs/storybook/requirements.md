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
