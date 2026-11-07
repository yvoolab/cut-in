---
inclusion: fileMatch
fileMatchPattern: ["apps/storybook/**", ".kiro/specs/storybook/**"]
---

# Storybook app steering

- Audience: children around 4–8, listening with a parent nearby. A story plays; the child says what should happen and the plot follows.
- Privacy is a feature, not a footnote: no audio is ever stored; what the child said lives only in memory for the current session; nothing the child says goes into localStorage, the review store, logs or any server. Only the story position (node id + segment index) is persisted, so the story can continue tomorrow.
- Fully offline: branching by keyword matching against the current scene's choices. No LLM, no network calls from app code.
- Parent mode gates story choice and reset behind a simple adult check.
- Stories are data (a small graph of scenes); the code never hard-codes a story.
- Gentle, short spoken responses. Never scold, never say "wrong".
- Pure logic (story graph, matching, content source, drill) in plain functions with unit tests; browser wiring thin in `main.ts`. No new npm dependencies.
