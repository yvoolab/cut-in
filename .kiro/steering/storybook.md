---
inclusion: fileMatch
fileMatchPattern: ["apps/storybook/**", ".kiro/specs/storybook/**"]
---

# Storybook app steering

- Audience: children around 4–8, listening with a parent nearby. A story plays; the child says what should happen and the plot follows.
- Privacy is a feature, not a footnote: no audio is ever stored; what the child said lives only in memory for the current session; nothing the child says goes into localStorage, the review store or logs. Only the story position (node id + segment index) and the parent's improvisation on/off boolean are persisted, so the story can continue tomorrow.
- Offline by default: branching by keyword matching against the current scene's choices. The only network path is the S8 improvisation call to `/api/coach`, and it exists only when a parent has turned improvisation on (default off). With it on, the child's words are sent to an AI model for that one reply; they are still never stored, by the page or by the Worker. App code makes no other network calls.
- Improvised replies are cleaned before they are spoken: plain text, at most 2 sentences and 240 characters, never a question (the story continues after the reply). On any failure, speak the gentle line.
- Story rhythm (S9): tell long stretches. Every scene, endings included, has at least 5 lines with something happening in them. Ask rarely: at most 2 questions on any path from start to an ending. Never scary.
- Parent mode gates story choice, reset and the improvisation switch behind a simple adult check.
- Stories are data (a small graph of scenes); the code never hard-codes a story.
- Gentle, short spoken responses. Never scold, never say "wrong".
- Pure logic (story graph, matching, content source, drill) in plain functions with unit tests; browser wiring thin in `main.ts`. No new npm dependencies.
