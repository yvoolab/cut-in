# Product steering

- One skeleton, two apps. App-specific logic never leaks into `skeleton/`; apps depend on skeleton, never on each other.
- Core loop that must always work end to end: play -> user speaks -> drill (quiz back) -> progress saved -> resume next day.
- Headphones-first. Do not depend on loudspeaker echo cancellation for the core loop.
- Browser app, no install. Speech in/out via browser APIs first; server only where an LLM call is needed.
- Kids app: never store audio; transcripts kept only in memory for the current session; parent mode gates settings.
- English UI and content for judges.
