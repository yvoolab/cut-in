# How we used Kiro

Everything Kiro touched lives in [`/.kiro`](.kiro). Engine: `kiro-cli` 3.1 (hooks need the v3 engine: `kiro-cli --v3 chat`).

## Spec-driven development

Each part of the project started as a spec. We wrote the requirements (EARS style); Kiro read them together with the steering and the existing code and generated the design and the task list; we reviewed the generated design before writing code and recorded what we changed at the bottom of each design.

| Spec | Requirements | Design + tasks | Review notes |
|---|---|---|---|
| [`skeleton`](.kiro/specs/skeleton) | hand-written, R1–R6 | Kiro | tasks T1–T14 implemented with Kiro |
| [`coach`](.kiro/specs/coach) | hand-written, C1–C7 | Kiro | swapped OpenAI for Claude, removed a `__repeat__` sentinel, moved to a root workspace |
| [`storybook`](.kiro/specs/storybook) | hand-written, S1–S7 | Kiro | caught a real gap: after a story branch the skeleton would replay a line from the *old* scene, which led to `DrillResult.contentChanged`; replaced a weak privacy "proof" with an end-to-end test |

The reviews matter as much as the generation: two of the skeleton's real-browser bugs (the VAD switched off mid-utterance, speech recognition started after the user had finished talking) were invisible to the stub-based tests Kiro wrote first, and were fixed with regression tests.

## Steering

- [`product.md`](.kiro/steering/product.md) — always included: one skeleton / two apps, the core loop that must always work, headphones-first, kids' privacy.
- [`coach.md`](.kiro/steering/coach.md), [`storybook.md`](.kiro/steering/storybook.md) — `inclusion: fileMatch`, loaded only when working inside that app, so the kids' privacy rules never leak into the coach and vice versa.

## Hooks

[`test-and-typecheck.json`](.kiro/hooks/test-and-typecheck.json):

- `PostToolUse` on `fs_write` → runs the whole vitest suite (skeleton + both apps) every time the agent writes a file.
- `Stop` → strict `tsc` over everything when the agent finishes a turn.

Both were verified firing under `kiro-cli --v3` (output goes to `.kiro/hooks/last-*.log`, git-ignored).

## Property-based tests

The skeleton's barge-in state machine and its FSRS review store are tested with fast-check properties (illegal transitions always throw; review intervals never shrink on repeated "good"; due dates never land in the past).
