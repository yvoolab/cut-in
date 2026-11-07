---
inclusion: fileMatch
fileMatchPattern: ["apps/coach/**", ".kiro/specs/coach/**"]
---

# Coach app steering

- Audience: working adults who learn while doing chores — exam revision, job-interview rehearsal, talk rehearsal. The coaching content is swappable: a "pack" is plain data, the code never hard-codes a subject.
- One app, several modes over the same skeleton: `revise` (material is read aloud, facts become review cards, you get quizzed back) and `interview` (questions are read aloud, you answer out loud, you get feedback and the question returns later).
- Works fully offline by default (rule-based grading and feedback). An LLM is optional and only reached through the app's own server endpoint `/api/coach`; the browser never holds an API key. If the endpoint fails, fall back to offline silently.
- Feedback is short enough to be spoken (one or two sentences). Never lecture.
- Pure logic (pack parsing, fact extraction, grading, feedback) lives in plain functions with unit tests; browser wiring stays thin in `main.ts`.
- No new npm dependencies.
