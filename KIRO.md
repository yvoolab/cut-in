# How we used Kiro

Everything Kiro touched lives in [`/.kiro`](.kiro). Engine: `kiro-cli` 3.1 (hooks need the v3 engine: `kiro-cli --v3 chat`).

## Spec-driven development

Each part of the project started as a spec. We wrote the requirements (EARS style); Kiro read them together with the steering and the existing code and generated the design and the task list; we reviewed the generated design before writing code and recorded what we changed at the bottom of each design.

| Spec | Requirements | Design + tasks | Review notes |
|---|---|---|---|
| [`skeleton`](.kiro/specs/skeleton) | hand-written, R1–R6 | Kiro | tasks T1–T14 implemented with Kiro |
| [`coach`](.kiro/specs/coach) | hand-written, C1–C7 | Kiro | swapped OpenAI for Claude, removed a `__repeat__` sentinel, moved to a root workspace |
| [`storybook`](.kiro/specs/storybook) | hand-written, S1–S7 | Kiro | caught a real gap: after a story branch the skeleton would replay a line from the *old* scene, which led to `DrillResult.contentChanged`; replaced a weak privacy "proof" with an end-to-end test |
| [`llm-proxy`](.kiro/specs/llm-proxy) | hand-written | Kiro | server-side proxy so the API key never ships to the browser |
| [`turn-taking`](.kiro/specs/turn-taking) | hand-written, T1–T5 | Kiro | 5 tasks T-T1–T-T5; two bugs found in real-browser testing (see below) |

There are 5 specs in total.

The reviews matter as much as the generation: two of the skeleton's real-browser bugs (the VAD switched off mid-utterance, speech recognition started after the user had finished talking) were invisible to the stub-based tests Kiro wrote first, and were fixed with regression tests.

## Steering

There are 3 steering files:

- [`product.md`](.kiro/steering/product.md) — always included: one skeleton / two apps, the core loop that must always work, headphones-first, kids' privacy.
- [`coach.md`](.kiro/steering/coach.md) — `inclusion: fileMatch`, loaded only when working inside the coach app.
- [`storybook.md`](.kiro/steering/storybook.md) — `inclusion: fileMatch`, loaded only when working inside the storybook app.

## Hooks

There are 4 hooks in 2 files:

[`test-and-typecheck.json`](.kiro/hooks/test-and-typecheck.json):

- `PostToolUse` on `fs_write` → runs the whole vitest suite (skeleton + both apps) every time the agent writes a file.
- `Stop` → strict `tsc` over everything when the agent finishes a turn.

[`guards.json`](.kiro/hooks/guards.json):

- `PreToolUse` on `fs_write` → scans every write for Anthropic API keys, PEM private keys, and `COACH_TOKEN` credentials; blocks (exit 2) if any pattern matches. Verified live: writing a fake `sk-ant-` key was blocked.
- `SessionStart` → injects branch name, working-tree status, and the tail of the last test log at the start of every session. Verified live: the agent quoted the injected "Branch: main" line back.

## Found in a real-browser test

Two bugs surfaced only under real browser conditions, not in the stub-based tests:

**VAD hangover too short (360 ms → 900 ms).** Natural two-sentence answers were being split into two turns because the VAD's silence hangover (360 ms) elapsed during the pause between sentences. Raising it to 900 ms (`hangoverFrames: 30`) fixed the split. Pinned by `vad.test.ts`.

**Early recognition start for review questions (T-T5).** After the question TTS finished, `speechstart` fired during the ASR startup delay and the first ~200–300 ms of a short answer were lost. Fixed by calling `asr.transcribe()` immediately after `speak(due.question)` resolves, so recognition is already running when the user opens their mouth. The `speechstart` handler reuses the running promise instead of spawning a new one. Edge cases (browser silence auto-end, review timeout, barge-in during PLAY) are each pinned by a test in `early-asr.test.ts`.
