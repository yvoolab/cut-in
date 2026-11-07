# Radio Coach

An ambient audio skeleton: it **plays** your chosen material like a radio while you cook or clean, and the moment you **speak** it switches into an interactive drill — it quizzes you back, role-plays, and schedules reviews on a forgetting curve, remembering your progress across days. Content is swappable.

Kiroween 2026 · Skeleton Crew. One skeleton, two apps:

| Dir | What |
|---|---|
| `skeleton/` | Shared core: ambient audio stream · barge-in state machine (play ↔ listen ↔ drill) · resumable session · FSRS review store |
| `apps/coach/` | Adult coach: interview rehearsal, exam revision from your own notes (swappable packs) |
| `apps/storybook/` | Kids interactive storybook: a story plays; the child speaks and the plot changes |

Built with Kiro: specs in `.kiro/specs/`, steering per app in `.kiro/steering/`, hooks in `.kiro/hooks/`.

## Run it

```sh
npm install --ignore-scripts
npm test          # vitest: skeleton + apps
npm start         # builds to dist/ and serves http://localhost:8787
```

Works offline by default (rule-based grading and feedback). Set `ANTHROPIC_API_KEY` before `npm start` to let the server's `/api/coach` give LLM feedback; the key stays on the server.

## Audio setup

Headphones first: audio goes to the ears, the mic hears only you, so no echo problem. Loudspeaker mode (browser `echoCancellation`) is an experiment, documented separately.

## Privacy (kids app)

- No real children's voices or data are used in the demo.
- Speech is transcribed and discarded; no audio is stored.
- Parent mode gates settings and content choice.

## License

MIT
