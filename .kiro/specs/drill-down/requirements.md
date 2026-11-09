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
