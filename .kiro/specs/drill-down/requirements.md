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
