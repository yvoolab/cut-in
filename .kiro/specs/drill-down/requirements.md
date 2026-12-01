# Drill-down requirements

The way people actually learn with a voice coach: ask, get an answer, ask about a word inside that answer, keep going until it is clear, then say "test me". Today the coach answers one question and immediately resumes the lesson, forgets the previous answer, and only quizzes at the end of a chunk. These requirements make the drill-down loop work hands-free.

Scope: skeleton turn handling + coach app (revise mode). Interview mode and the storybook keep their current behaviour. No change to the Cloudflare Worker contract (`{ mode, utterance, context }`, modes `feedback` | `question`).

## D1 Follow-up window
WHEN the coach has answered a learner question in revise mode THE SYSTEM SHALL stay in DRILL and keep listening for a follow-up instead of resuming playback. Recognition SHALL start as soon as the answer finishes (same early-start as turn-taking T4). IF the learner says nothing for 6 s, or says "carry on" / "continue" / "next", THE SYSTEM SHALL resume playback where it paused.
The skeleton exposes this generically: `DrillResult.holdForFollowUp?: boolean`. Apps that do not set it behave exactly as today.

## D2 Thread memory
WHILE a drill-down thread is open (from the first question until playback resumes) THE SYSTEM SHALL send the previous turns of that thread with each new question, so "what's a rate limit?" can refer to a term in the coach's own previous answer. The thread SHALL be packed into the existing `context` string: the segment text, then the last turns as `Learner: … / Coach: …`, oldest dropped first, total ≤ 2000 characters. The thread SHALL be cleared when playback resumes.

## D3 Answer beyond the material
The local `question` system prompt in `server.mjs` SHALL allow explaining terms that appear in the material or in the coach's earlier answers, still at most two short spoken sentences. "I have no idea, just tell me" SHALL be answered directly, not refused.

## D4 "Test me"
WHEN the learner says "test me" / "quiz me" (≤ 6 words) during a thread or during playback THE SYSTEM SHALL ask quiz questions now, without waiting for the chunk to end: first the current segment's facts, then any other due cards, one question per turn, graded as today. After the last question THE SYSTEM SHALL resume playback.

## D5 Offline
Without a key or proxy: D1 and D4 still work (D4 uses the segment facts); questions get the existing offline fallback.

## D6 Verification
Unit tests SHALL cover: hold after an answer and resume after 6 s silence; resume on "carry on"; thread turns present in `context` and capped at 2000 chars; thread cleared on resume; "test me" asks the segment facts immediately and resumes after the last one; apps without `holdForFollowUp` unchanged. Existing tests SHALL keep passing. Real-voice check of the full loop is done once by a human with headphones.

---

# Part 2 — the model decides (D7) and session review (D8)

Added 2026-11-09 after testing Valence's Nadia: a coach feels flexible because every free-form utterance is interpreted by the model, not matched against fixed phrases. D1–D6 stay as the machinery; D7 lets the model drive it. Contract change is allowed here: the Worker gains one mode.

## D7 Model-chosen action
WHEN the learner says something in revise mode that is not a short control phrase (REPEAT / NEXT / TEST_ME regexes, ≤ 6 words — these stay instant, no model call) THE SYSTEM SHALL send it to the model in a new mode `agent` with the packed thread context (D2), and the model SHALL return `{ say, action, items? }`:
- `say`: what the coach speaks, ≤ 2 short sentences (may be empty for `continue`).
- `action`: one of `hold` (answered; wait for a follow-up, D1), `continue` (resume playback), `quiz` (test now, D4), `repeat` (re-read the current segment), `skip` (move to the next segment).
- `items` (only with `quiz`): 1–3 `{ q, a }` drawn from the thread or the segment, so "test me on what we just talked about" quizzes the drilled-down terms. Without items, `quiz` uses the segment facts.
The client SHALL validate the reply (unknown action → `hold`; malformed → offline path). Server side, the Worker and the local `server.mjs` SHALL both accept `mode: "agent"` with the same request shape `{ mode, utterance, context }` and return `{ text, action, items? }` using a JSON schema; `feedback` and `question` responses are unchanged. The caller still never sends a system prompt.

## D8 Session review
A session runs from Start until the pack's last segment ends, or until the learner says "end session" / "how did I do". THE SYSTEM SHALL then speak a short review: how many questions were asked, how many right, and the missed ones by name (≤ 3 named, "and N more"). It SHALL then ask "Keep going, or start a new session?":
- "keep going" / "continue": quiz the missed cards of this session now (D4 queue), then resume (if the pack has ended, stop after the quiz).
- "new session" / "start over": clear the session statistics and the thread, restart the pack from its first segment; FSRS cards are kept.
- silence for the follow-up window: same as "keep going".
Session statistics are counted in the skeleton from `rate()` calls (generic, so the storybook can ignore them); the review text is built locally, no model call needed.

## D9 Verification
Unit tests SHALL cover: each D7 action mapped to the right skeleton behaviour; control phrases make no model call; malformed or unknown model replies fall back safely; quiz items from the model become review cards; Worker `agent` mode validated and schema-checked, `feedback`/`question` byte-identical, spend still recorded; D8 review text (counts, ≤ 3 names), "keep going", "new session" (position reset, cards kept), and silence. Existing tests keep passing.

---

# Part 3 — Radio mode (D10)

Added 2026-11-09 (product owner): what makes Radio Coach different from turn-based AI coaches is that it keeps playing when you don't talk to it. Upload your own material, let it loop like a podcast for repetition, or fall asleep to it. The coach is still one sentence away.

## D10 Radio mode
- A "Radio" toggle on the coach page (default off, remembered per browser). WHEN on THE SYSTEM SHALL NOT ask review questions at chunk end and SHALL NOT run the D8 session review; at the end of the pack it SHALL start again from the first segment (loop), indefinitely.
- Barge-in still works in Radio mode: speaking pauses, the coach answers (D7, including "test me"), then Radio resumes.
- A sleep timer: off / 15 / 30 / 60 min. When it expires THE SYSTEM SHALL fade the speech volume out over ~10 s and stop (PAUSED), and stop listening to the microphone.
- Upload: next to the notes box, a file input accepting `.txt` and `.md` (≤ 200 KB) that fills the notes box with the file's text; everything else about notes stays as today. No server upload — the file never leaves the browser.
- Wording in the UI and README SHALL NOT claim that people learn while asleep; it is "listen on repeat" and "fall asleep to it".

## D11 Verification
Unit tests: Radio on → no review prompt at chunk end and no session review at pack end; pack loops to segment 0; barge-in answered then playback resumes; sleep timer stops playback and the VAD at expiry; file input rejects other types and > 200 KB and fills the notes box. Existing tests keep passing.

---

# Part 4 — Bring your own document (D12)

Added 2026-11-09 (product owner): learners upload the document they need to practise — course notes, a manual, a list of interview questions — in the formats they actually have.

## D12 Upload formats
- The file input (D10) SHALL accept `.txt`, `.md`, `.pdf` and `.docx`, ≤ 10 MB. Text extraction SHALL happen in the browser only; the file never leaves the device.
- PDF: via `pdfjs-dist` 6.4.299 (already installed, pinned; Mozilla, Apache-2.0, no install scripts). Load it with a dynamic `import()` only when a PDF is chosen, through the page's import map (`/node_modules/pdfjs-dist/build/pdf.min.mjs`, worker `pdf.worker.min.mjs`); add `node_modules/pdfjs-dist/build/` to the server's static allow-list.
- DOCX: no new dependency. Read the zip with the browser's native `DecompressionStream("deflate-raw")`, take `word/document.xml`, extract the text of `<w:t>` runs, one line per `<w:p>` paragraph (via `DOMParser`). Keep it in a small pure module with a test using a tiny zip fixture built in the test.
- Extracted text longer than the notes limit SHALL be cut at the limit with a visible note "first N characters used".
- Errors (scanned PDF with no text, encrypted file, corrupt zip) SHALL show a plain message, never a stack trace.

## D13 Practise any document
- A "Use as" choice next to the upload: **Study notes** (today's notes behaviour) or **Interview questions** (each line ending with "?" becomes one question, played and answered in interview mode).
- In study notes, WHEN the learner says "test me" on a segment that has no extracted facts AND the model is available THE SYSTEM SHALL ask the model (`agent` mode, D7) for quiz items from the segment text instead of saying "Nothing to test on yet".

## D14 Verification
Unit tests: docx extraction from a fixture (paragraphs → lines, entities decoded); rejection of other types and > 10 MB; truncation note; "Use as: Interview questions" builds an interview pack from "?" lines; "test me" without facts calls the agent when a fetch is available and keeps the old reply offline. PDF extraction is checked once by hand in the browser with a real PDF.

---

# Part 5 — Context it knows, notes it carries (D15)

Added 2026-11-10 (product owner): turn-based voice coaches tend to lose quality as a conversation grows, cannot tell when that is happening, and start every session from zero. Radio Coach keeps its context bounded by design (D2, 2000 chars) — this part makes the limit visible to the learner and carries the key points into the next session. Coach app only; the storybook stores nothing the child says and is untouched.

## D15 Session note
- The coach app SHALL keep a **session note** per pack: the learner's own questions in this session (verbatim, each ≤ 80 chars, last 8) and the questions they got wrong (the review card's question text when graded 1, last 5). No model call builds or edits it: words are stored as said, so a wrong summary is impossible.
- The note SHALL be saved to the pack's existing namespaced storage after every change (so closing the tab loses nothing) and cleared with the rest of that pack's storage. It never leaves the browser.
- Rendered note ≤ 400 chars, e.g. `Earlier: you asked "What's rate limiting?", "What's 429?". You missed: "What does 403 mean?".`

## D16 Pinned context and the "we've covered a lot" nudge
- `packContext` SHALL take the rendered note as a pinned block placed right after the segment text. Pinned text is never dropped; only thread turns are dropped (oldest first). Total still ≤ 2000 chars.
- WHEN a drill-down thread first has to drop a turn to fit THE SYSTEM SHALL append once per thread to the coach's reply: "We've covered a lot. Say 'test me' to lock it in, or 'new session' and I'll carry the key points over."
- "new session" (D8): the current note is kept and carried (it is the point); the thread is cleared as today.

## D17 Next session opens with the note
- WHEN a pack starts (page load or "new session") and a saved note exists THE SYSTEM SHALL speak one recap sentence before the first segment, built locally from the note: "Last time you asked about … You missed …" (≤ 2 asked, ≤ 2 missed named). Simplest route preferred: a recap segment prepended to the pack (no facts), no skeleton change.
- The previous note is pinned into context for the whole new session (D16), so "that thing from last time" can be resolved. New questions append to it under the same caps.
- Radio mode (D10): the recap is spoken once, not on every loop.

## D18 Verification
Unit tests: note keeps verbatim questions and missed cards under the caps and ≤ 400 chars; saved after each change and reloaded by a new handler on the same storage; cleared with the pack storage; pinned block survives when turns are dropped; nudge appended exactly once per thread and only after a drop; recap segment present only when a note exists and spoken once in Radio mode; storybook storage gains no new keys. Existing tests keep passing.

---

# Part 6 — Real documents (D19), from the first real upload

Added 2026-11-10 after uploading the product owner's own interview-prep file (a trilingual Chinese / English / French glossary exported from a chat assistant, 18 k chars). Found: 2 paragraphs only, 370 soft line breaks; result was 2 lines, 11 nonsense quiz questions ("What is It?", "What is If the main problem?") and 0 interview questions.

## D19 Fixes
- **Soft breaks**: DOCX extraction SHALL turn `<w:br/>` and `<w:cr/>` into a line break and `<w:tab/>` into a space.
- **Label lines**: a "Label: text" line whose label is a generic field name (Definition, Role, Purpose, One-line memory, Summary, Model answer, Example, Note — case-insensitive) SHALL NOT become "What is Definition?". Track the current topic heading (a line like `1. RAG` / `2) Fine-tuning`, ≤ 60 chars). With a heading: Definition → "What is <topic>?"; Role / Purpose → "What is <topic> for?"; One-line memory / Summary → "Sum up <topic> in one line."; other labels → no fact. Without a heading → no fact.
- **Bad subjects**: "X is Y" facts SHALL be skipped when X starts with a pronoun or conjunction (it, its, this, that, these, those, they, there, if, when, while, because, so) or has more than 4 words.
- **Interview questions**: lines ending with the full-width "？" also count. IF no line ends with a question mark AND the text has numbered topic headings THE SYSTEM SHALL build one question per heading, "Explain <topic>." and show a one-line note saying so.
- **Amended after the re-check (same day)**: French field labels (Définition, Rôle, Mémoire en une phrase, Réponse modèle, Question additionnelle) also produce no fact (the learner answers in English). In interview mode, WHEN the text has 3 or more numbered topic headings THE SYSTEM SHALL always add "Explain <topic>." for each (not only as a fallback), merged with the question lines in document order; headings containing Chinese characters are not topics (they are usually procedure lists).
- **Speech language**: the browser voice SHALL pick its language per spoken text: Chinese characters → `zh-CN`; clear French (accented letters such as é è à ç plus common French words) → `fr-FR`; otherwise `en-US`. Speech recognition stays English.

## D20 Verification
Unit tests for each fix with small fixtures modelled on the real file (numbered headings, "中文 / English / Français" sub-blocks, soft breaks, label lines, pronoun subjects, full-width question marks, the heading fallback, the language picker). The real file is NOT committed (private); it is re-checked by hand after the fix.
- **Reply language (found in the muted end-to-end run, same day)**: while a French segment was playing, English questions got French answers and French quiz items, so English answers were graded wrong. The `agent` and local `question` prompts SHALL add: "Always reply in the language of the learner's latest message, even when the material is in another language; quiz items (q and a) too." The Worker's AGENT_SYSTEM SHALL stay byte-identical to `server.mjs`. Re-check after deploy: the model still answered in French (2/2 direct Worker calls). Since speech recognition is English-only, the sentence SHALL instead read: "The learner speaks English (speech recognition is English-only): always reply in English, even when the material is in another language; translate what you use from it, and write quiz items (q and a) in English too." Also: a review answer that already ends in punctuation SHALL NOT get a second full stop ("…réponse..").
- **Agent timeout (same run)**: "test me" on a segment without facts was aborted by the client after 3 s (the model writes quiz items, so it is slower), and the learner heard "Nothing to test on yet". The client timeout for `agent` calls SHALL be 6 s.
- **"How did I do" during a quiz (same run)**: said while a quiz question was open, it was graded as a wrong answer and counted. "end session" / "how did I do" (≤ 6 words) SHALL be recognised before review grading: the open question is not rated, the quiz ends, and the D8 review is spoken.

---

# Part 7 — Practice language (D21)

Added 2026-11-10 (product owner): "English first; French just in case; Chinese only helps me understand." Chinese parts of the material keep playing; Chinese is not a practice language.

## D21 Practice language
- A "Practice language" select on the coach page: **English** (default) / **Français**, remembered per browser.
- It SHALL set the speech recognition language (`en-US` / `fr-FR`, via the skeleton's existing `lang` option).
- Requests to `/api/coach` SHALL carry an optional `lang: "en" | "fr"` (absent = `"en"`). The local `server.mjs` and the Worker SHALL add a final line `Reply language: English|French` to the user content, and the agent, question and feedback prompts SHALL say: "Reply in the language named on the 'Reply language' line (English if there is none), even when the material is in another language; translate what you use from it, and write quiz items (q and a) in that language too." (replacing the English-only sentence of D19). AGENT_SYSTEM stays byte-identical between Worker and `server.mjs`; requests without `lang` behave as English.
- Quiz facts from uploaded notes follow the practice language: English mode as today (English labels, French labels skipped); French mode uses the French labels with "Qu'est-ce que <topic> ?" / "À quoi sert <topic> ?" / "Résumez <topic> en une phrase." and skips the English labels. Interview topic questions: "Explain <topic>." / "Expliquez <topic>."
- Fixed short coach phrases ("Okay, quiz time.", "Correct.", the session review, the nudge, the recap) stay English for now (French is the fallback language; a later pass may translate them).

## D22 Verification
Unit tests: select default and persistence; recognition `lang` passed; `lang` sent in requests and absent = English; Worker and server add the "Reply language" line and keep AGENT_SYSTEM identical; French fact mapping and English-label skip; "Expliquez". Existing tests keep passing. A direct Worker call with French chosen and an English-language segment SHALL answer in French (checked by hand after deploy).

---

# Part 8 — Public URL (D23)

Added 2026-11-11 (product owner approved): the submission needs a working URL judges can open, and a phone needs a public HTTPS address for the microphone. Today the app only runs on `127.0.0.1:8787`.

## D23 Public deployment
- A new Cloudflare Worker `radio-coach` (folder `deploy/`, its own `wrangler.toml`, `workers_dev = true`) SHALL serve the built site as static assets and handle `POST /api/coach`. `GET /` redirects to `/apps/coach/`; `/apps/storybook/` is served too.
- Site build: a script `scripts/build-site.mjs` (node stdlib only) SHALL copy exactly what `server.mjs` allows today (`apps/` HTML and assets the pages load, `dist/`, `node_modules/ts-fsrs/dist/`, `node_modules/pdfjs-dist/build/`) into `deploy/public/` at the same paths, skipping `.ts` sources, tests and `.map` files. `deploy/public/` is git-ignored.
- `/api/coach` SHALL forward `{ mode, utterance, context, lang }` to `https://mlat-api.yvoolab.workers.dev/v1/coach` with `Authorization: Bearer <COACH_TOKEN>` (Worker secret, never in the assets or the response), same validation as `server.mjs` (body ≤ 10 000 bytes, known modes, strings), 503 on any upstream failure so the page falls back to its offline rules.
- Per-IP rate limit on `/api/coach`: 30 requests per 60 s via the Workers rate-limiting binding; over the limit → 429 (the page treats it like 503: offline fallback).
- The mlat-api Worker SHALL keep a coach-only monthly sub-cap: spend of `/v1/coach` also counted under `coachspend:YYYY-MM`; at `COACH_CAP_USD` (default 5) `/v1/coach` returns 503 while `/v1/alt` keeps working under the shared `MONTHLY_CAP_USD`.
- No change to the app's code paths beyond what is needed (the page already calls the relative `/api/coach`).

## D24 Verification
Unit tests: build script copies the allowed paths only (no `.ts`, no tests, no secrets); front Worker validates bodies, forwards `lang`, never echoes the token, maps upstream errors to 503, returns 429 over the limit; mlat-api sub-cap blocks `/v1/coach` at the cap and leaves `/v1/alt` alone. After deploy, by hand: the page loads over HTTPS, `/api/coach` answers, a wrong method/body is rejected, and the coach works on a phone (real-voice run with the product owner).
- **Upstream call (found at first deploy, 2026-11-11)**: a Worker cannot fetch another Worker's `workers.dev` URL on the same account (every `/api/coach` call returned 503 in 0.1 s). The front Worker SHALL call mlat-api through a service binding `MLAT` (`[[services]] binding = "MLAT", service = "mlat-api"`), falling back to `COACH_UPSTREAM` only when the binding is absent (local tests).

## D25 Fixes found in a real-voice run on the public site
Added 2026-11-30. A full session was driven with synthesized learner speech through the real speech recognizer (status-codes pack). Two things were wrong at the end of the pack.

- **Review sentence.** In the session review (D8) the name of a missed card SHALL lose trailing `?`, `!`, `.`, `:` and spaces before it is listed, so the review never reads `Missed: What does status 403 mean?. Keep going, …` but `Missed: What does status 403 mean. Keep going, …`.
- **The end of the pack is said out loud.** WHEN the pack has ended AND the session review has been answered with "keep going" (or its answer window ran out, D8) AND nothing is left to quiz or to play, THE SYSTEM SHALL say once `That is the end of this pack. Say "new session" or tap Start to hear it again.` with its caption (C9), and then stay silent. Before this fix the session just stopped and the page kept showing `Your turn: answer out loud…`.
  - WHILE the session is in that ended state, the status line (C10) SHALL read `End of the pack. Say "new session" or tap Start to hear it again.`
  - WHILE the session is in that ended state, tapping Start SHALL begin a new session exactly like saying "new session" (D8: content from the beginning, review cards kept). Saying "new session" SHALL keep working as before (DD-T35).
  - Radio mode (the pack loops) is unchanged. The line is said at most once per session; a new session clears it.

## D26 Verification
- Unit tests: the review sentence with a missed question that ends in `?`; the end-of-pack line is spoken once after "keep going" with nothing missed, and once after the missed cards have been quizzed; not spoken in Radio mode; "new session" and Start both restart from the beginning afterwards.
- `npm test` and both type checks stay green.

## D27 A question that starts with "wait", "okay" or "so" is still a question
Added 2026-11-30. In a real-voice run the learner cut in with "Wait. What is the difference between 401 and 403?"; the recognizer returns no punctuation, so the utterance arrived as `wait what is the difference between 401 and 403`. It was answered, but it was not recorded as a question in the session note (D15), so the next session could not say "Last time you asked about …". People often start a question with a filler word.

- WHEN the learner's utterance (trimmed, case-insensitive) starts with one or more of the filler words `wait`, `ok`, `okay`, `so`, `um`, `uh`, `hey`, `sorry`, `hmm`, `and`, `but` (each optionally followed by `,` or `.`), THE SYSTEM SHALL judge whether it is a question by the rest of the utterance, with the same rule as today (ends with `?`, or starts with what / why / how / when / where / who / which / can / could / is / are / does / do, or a follow-up thread is open).
- The text recorded in the note stays the learner's full utterance as recognized (filler words included), as today.
- Only the question test changes. Intent matching ("test me", "repeat", "new session", …) is unchanged.
- Verification: unit tests for `wait what is the difference between 401 and 403`, `okay so why is that`, `Wait. What does 429 mean`, all recorded as asked; `wait` alone and `okay test me` are not recorded as asked. `npm test` and both type checks stay green.

## D28 The recap leaves out the filler word the question started with
Added 2026-12-01. After D27 the note keeps `wait what is the difference between 401 and 403`, and the next session opens with: Last time you asked about "wait what is the difference between 401 and 403". The "wait" was how the learner cut in, not part of the question, and hearing it read back sounds wrong.

- WHEN THE SYSTEM builds the spoken recap (C15/D15 `recapText`), each asked item SHALL be read without its leading filler words: the same list as D27 (`wait`, `ok`, `okay`, `so`, `um`, `uh`, `hey`, `sorry`, `hmm`, `and`, `but`, each optionally followed by `,` or `.`), matched case-insensitively at the start only.
- IF nothing is left after removing them, THE SYSTEM SHALL drop that item from the recap.
- The note itself is unchanged: it still stores the full utterance (D27). Missed items are unchanged. The two-item limit and the sentence shape of the recap are unchanged.
- One definition of the filler list, shared by D27 and D28 (no second copy of the pattern).
- Verification: unit tests: asked `["wait what is the difference between 401 and 403"]` gives `Last time you asked about "what is the difference between 401 and 403".`; asked `["okay so why"]` gives `"why"`; asked `["wait"]` with no missed gives null; a recap with missed items still says `You missed …`. `npm test` and both type checks stay green.

## D29 The recap also plays when yesterday's session resumes where it stopped
Added 2026-12-01. D15 says the recap plays "when a pack starts (page load or "new session") and a saved note exists". In a real two-day run the first day stopped in the middle of the pack, so the next day Start resumed at the saved segment, and `CoachContentSource.seek` skips the recap on resume ("Resume: no recap, no intro"). The learner never heard "Last time you asked about …", which is the case the recap was made for.

- WHEN `seek` is given a saved position (resume) and the recap getter returns a non-empty text, THE SYSTEM SHALL hand out the recap chunk once, before the resumed segment, then continue exactly where it would have resumed without it.
- Only the recap is added on resume; the intro is still skipped. A loop in Radio mode (`seek(null)` with Radio on) still does not replay the recap (D15). Resuming with no note (or a note whose recap is empty) behaves as today.
- The recap chunk on resume is the same pseudo segment as at the start (no facts, not counted as a segment, not quizzed).
- Verification: unit tests in the content source tests: resume at a saved position with a note → first chunk is the recap text, next chunk is the resumed segment; resume without a note → first chunk is the resumed segment (as today); Radio loop still has no recap. `npm test` and both type checks stay green.
