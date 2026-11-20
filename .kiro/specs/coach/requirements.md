# Coach app requirements

Built on `skeleton/` (see `.kiro/specs/skeleton/`). The app supplies a content source and a drill handler; everything else is the skeleton's.

## C1 Swappable packs
The app SHALL load coaching content from a pack: `{ id, title, mode: "revise" | "interview", segments: [{ text, facts?: [{ q, a }] }] }`.
The app SHALL ship at least two sample packs (one per mode) and SHALL let the user paste their own notes to build a `revise` pack.

## C2 Notes to pack
WHEN the user pastes notes THE SYSTEM SHALL split them into spoken segments (one or a few sentences each) and extract facts from lines shaped like `Term: definition`, `Term - definition` or `X is Y.` as `{ q: "What is X?", a: "Y" }`.

## C3 Ambient play
The content source SHALL yield each segment as a text chunk for TTS, track the current segment, and snapshot / seek by segment index so the session resumes next day at the same segment.

## C4 Revise drill
WHILE in `revise` mode, WHEN the user speaks during playback THE SYSTEM SHALL turn the current segment's facts into review cards and confirm in one short sentence; saying "repeat" SHALL repeat the current segment.
WHEN the user answers a due review card THE SYSTEM SHALL grade the answer against the expected one (keyword recall, case and punctuation insensitive): Easy if all key words present, Good if most, Again otherwise — and SHALL say the right answer when it was not Easy.

## C5 Interview drill
WHILE in `interview` mode, WHEN the user answers the current question THE SYSTEM SHALL give one or two sentences of feedback based on: answer length, presence of a concrete result (a number or outcome word), STAR structure cues, and filler-word count; and SHALL schedule the question as a review card so it comes back.

## C6 Optional LLM
WHEN `/api/coach` is available THE SYSTEM SHALL use it for interview feedback and free questions about the current segment; WHEN it is unavailable or fails THE SYSTEM SHALL use the offline rules from C4/C5 without telling the user anything broke.
The server SHALL read the API key from its environment only and SHALL never send it to the browser.

## C7 Browser demo
The app SHALL run as a static page served by a stdlib-only Node server (`server.mjs`), with pack picker, notes box, start / pause buttons, a live state label (PLAY / LISTEN / DRILL / PAUSED) and a transcript of the last turn.

## C8 Time to answer in interview mode
Added 2026-11-20 after the product owner's first real-voice test on a phone: the questions were read one after another with no time to answer.
WHILE in `interview` mode AND Radio is off, AFTER a question has been read THE SYSTEM SHALL wait up to 20 seconds for the learner to start answering before it reads the next question. Speaking (or Hold to talk) during that wait answers that question. In Radio mode the questions keep following each other without a wait, as today. `revise` mode is unchanged.

## C9 Captions for everything the coach says
Added 2026-11-20 (product owner: "without captions I cannot tell whether it is broken or I should keep waiting").
WHEN the coach starts speaking any line, including content segments, interview questions and the recap, THE SYSTEM SHALL show that line in the transcript (`onTranscript("coach", text)`), not only replies and review questions.

## C10 Status in plain words
The page SHALL show, next to the state label, one plain sentence that says what is happening and what the learner can do: the coach is speaking; it is the learner's turn to answer; it is listening; it is thinking; paused; press Start.

## C11 Voice choice
The page SHALL let the learner choose the voice among those the browser offers for the practice language, remember the choice per browser, and by default prefer a higher-quality voice when the browser lists one (names marked Premium, Enhanced, Natural, Siri or Google) over the basic system voice.
