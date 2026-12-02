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

## C12 Study first, then test (interview packs)
Added 2026-11-20 (product owner, after the first real-voice phone test): "Tell me first how many questions there are, read each question and then its answer, and start the test when I am ready. Let me skip the reading and go straight to the test. In Radio mode, broadcast everything: questions and answers."

- A segment MAY carry an `answer`: the owner's complete model answer, word for word (no shortening, rewording or added sentences; any unavoidable assembly is listed to the owner). The built-in "Interview: AI engineer" pack carries one for each of its 14 questions, taken verbatim from the English sections of the owner's own study notes. (Amended 2026-11-20 14:44, product owner: "你把我的那个答案改了吗？你说每个答案缩成两三句吗？可是我要完整答案呀。")
- WHILE in `interview` mode AND Radio is off AND the pack has answers, THE SYSTEM SHALL run two phases:
  1. **Study.** Say how many questions there are and how to skip; then for each question read `Question N. <question>` followed by `Answer. <answer>`; then say the reading is over and wait 20 seconds for the learner to say "ready" (or tap the button). Without it THE SYSTEM SHALL read the material again from question 1 and keep doing so: the test never starts by itself. (Amended the same day, product owner: "the goal is to keep you company while you learn: get familiar with the material first, while doing other things, then test; do not start with the test.")
  2. **Test.** Read each question as `Question N. <question>` and wait for the answer (C8), then give feedback as today (C5 / C6).
- WHILE in the study phase, WHEN the learner says "test me", "start the test", "ready" or "skip" (short utterance), or taps the "Skip to test" button, THE SYSTEM SHALL stop the reading and start the test at question 1. Anything else the learner says during the study phase SHALL be handled as a question about the material, never graded as an interview answer.
- An interview pack without answers (for example questions pasted or uploaded by the learner) SHALL announce the number of questions and go straight to the test.
- WHILE Radio is on, THE SYSTEM SHALL loop over the whole material, each question followed by its answer when it has one, with no wait and no test (C8, D10).
- Progress SHALL remember the phase as well as the position, so tomorrow's session resumes in the same phase. A saved position from before this change resumes in the study phase.
- The page SHALL show a "Skip to test" button only while the study phase is running (labelled "Start test" once the reading is over), and the status line (C10) SHALL say "reading the questions and answers" during the study phase instead of "your turn".

## C13 One question at a time, three readings each (study phase)
Added 2026-11-20 (product owner): "Prepare one question at a time: ask question 1, say the model answer, ask it again, say the answer again, at least three times, and only then go on to the next question."

- WHILE in the study phase (C12), THE SYSTEM SHALL read each question followed by its answer three times in a row (`STUDY_REPEATS = 3`) before it moves on to the next question: Q1, A1, Q1, A1, Q1, A1, Q2, A2, ...
- The opening line SHALL say so: `I have N questions. I will read each question and its answer three times, then move on to the next one. Say "test me" or tap "Skip to test" when you want to start the test.`
- Everything else in C12 stays: the ready prompt after the last question, the loop back to question 1 when nobody says "ready", "Skip to test", captions (C9). A resumed session starts at the first reading of the question that was playing.
- Radio mode (C12) and the test phase are unchanged: each question is read once.

## C14 The learner sets how many times each question is read
Added 2026-11-20 (product owner): "Three times per question, or five: we should be able to set this by hand, so that someone who opens the page sees at a glance what they can do."

- The page SHALL show, next to the other options, a setting `Read each question and answer` with the choices 1, 2, 3 (default) and 5 times. It SHALL be visible only when the selected pack is an interview pack with answers, and the choice SHALL be remembered in the browser (`radio-coach:repeats`).
- THE SYSTEM SHALL use the chosen number in the study phase in place of the fixed three of C13, and the opening line SHALL name it: `... I will read each question and its answer once, then ...` for 1, `... 5 times, then ...` otherwise (digits).
- WHEN the learner changes the setting while a session is running, THE SYSTEM SHALL apply it without a restart: in the study phase the reading continues at the first reading of the question that was playing; the ready prompt and the test keep their place.
- Radio mode and the test phase are unchanged (each question once).

## C15 Study, then a self-test: question, hint, full answer, self-rating
Added 2026-11-25 (product owner, 05:55:49Z, on the proposal to add a "answer first, then a hint, then the full text" drill): 「二，因为这个面试他你要测试，你总要这个人他学他已经学过了，所以我就把那个一开始把那个答案全部都摆出来，就是让他去背是学习，然后才到了测试阶段，然后你说的那个就直接出题，然后测试你那个就是后半部分，我要求他这个教练把学习部分也包括进去」. The resulting two-phase shape, with the learner rating themselves on four buttons, was approved at 05:57:33Z: 「准」.

- The study phase SHALL stay as it is (C12, C13, C14): every answer is laid out first, to be learned. The test still starts only when the learner asks for it.
- WHILE in the test phase of an interview pack with answers AND Radio is off, THE SYSTEM SHALL run each question as a self-test:
  1. read `Question N. <question>` and wait for the learner to answer out loud (C8, 20 seconds);
  2. WHEN no answer came, or the learner says "hint", "I don't know" or "pass", read `Hint. Your answer starts with: <first words>` (at most the first 5 words of the answer, never more than half of a short one) and wait 20 seconds again;
  3. read `Answer. <answer>`: the owner's complete answer, word for word (C12), whether or not the learner answered;
  4. say `Now rate yourself.` and wait 20 seconds for a rating.
- The page SHALL show four buttons from the moment the answer is read until the question is rated: `All correct`, `Almost`, `With the hint`, `Missed`. The tapped button is the rating of the question, and the session moves on to the next question at once. A question nobody rates is not rated at all.
- The rating SHALL be the only thing that reaches the review schedule (FSRS): `All correct` = Easy, `Almost` = Good, `With the hint` = Hard, `Missed` = Again. One button per FSRS rating; the top two follow the grades the rule-based grading already gives (all key words = Easy, most = Good), the bottom two are the product owner's ("靠提示" = Hard, "未出" = Again).
- What the learner says during a self-test question SHALL be answered with the usual feedback (C5 / C6) as a reference only: it SHALL NOT create a review card and SHALL NOT be graded. After the answer has been read, speech is a question about the material; "next" moves on.
- WHILE such a pack is running, THE SYSTEM SHALL NOT ask review cards by itself (no review question between two chunks, no quiz on missed cards after the session review). Self-rated cards have their own ids (`<pack>:self:q<n>`), so cards graded by the rules before this change never mix in.
- WHEN the last question of the test has been handled, THE SYSTEM SHALL ask once more the questions whose self-rated card is due within 20 minutes (in practice: every rated question that was not `All correct`), earliest first, after the line `N questions to go over again.`; then the session review (D8) counts the ratings: `All correct` and `Almost` are right, the other two are missed.
- A pack without answers, Radio mode and `revise` packs are unchanged.

## C16 No material? The coach drafts the questions and the answers
Added 2026-11-28 (product owner, on a note about a revision app that builds quizzes from an imported course: "our interview questions were generated by the model; there is no textbook to put in", then: "add it now, I will test tomorrow"). The owner's own 14-question pack was born this way: a model drafted it, she corrected it, then she learned it.

- **Answers in pasted or uploaded questions.** WHEN "Use as" is `Interview questions`, a line that starts with `A:`, `Answer:`, `R:` or `Réponse:` (any case, optional space before the colon) directly after a question SHALL be that question's answer; the lines that follow, up to the next question or numbered heading, continue the answer (joined with one space). A question with an answer gets the study phase, the readings setting and the self-test (C12 to C15) exactly like the built-in pack. Text without such lines SHALL behave as before.
- **Drafting.** WHILE the "My notes" option is selected, the page SHALL show a field `No material? Type a job title or a topic` (at most 80 characters) and a button `Draft questions and answers`. WHEN the learner taps it with at least 2 characters typed, THE SYSTEM SHALL ask the coach service (`POST /api/coach`, mode `generate`, the topic as `utterance`, empty `context`, the practice language) and wait up to 45 seconds, with the button disabled and the caption `Drafting questions and answers. This can take half a minute.`
  - On success (at least one question) the notes box SHALL be filled with the draft, numbered, each question followed by its `A:` line, a blank line between questions; "Use as" SHALL switch to `Interview questions`; and the caption SHALL say `Drafted N questions for "<topic>". An AI model wrote them: read and correct them above, then tap Start.`
  - The draft SHALL NOT overwrite the learner's own text: when the notes box holds text that is not itself an untouched earlier draft, THE SYSTEM SHALL change nothing and say `Your notes box is not empty. Clear it first if you want a draft.`
  - On any failure (network, time-out, service paused, no question returned) the caption SHALL say `Could not draft questions right now. Paste your own, or try again in a moment.` and nothing else changes.
- **The draft is the learner's material from then on.** The learner may edit it freely before Start; what is read and tested is the text in the box, word for word (C12).
- **Remembered.** The notes box and the "Use as" choice SHALL be remembered in the browser (`radio-coach:notes`, `radio-coach:useas`; text over 50 000 characters is not stored), so a drafted or pasted pack and its progress are still there tomorrow.
- **Service.** The front Worker SHALL accept mode `generate` (topic cut to 120 characters, upstream time-out 40 seconds instead of 10) and pass the upstream JSON `{ items: [{ q, a }] }` through. The upstream keeps its own monthly budget for drafts, apart from the spoken feedback. The per-IP rate limit (D23) applies unchanged. The stdlib dev server (`server.mjs`) does not draft: there the button reports the failure caption.

## C17 The product is called Cut In
Added 2026-11-30 (product owner: "the title has to change: this is not a radio, it is more like a content player you can interact with"; she picked the name Cut In). Tagline: "the content player you can interrupt".

- Everything a visitor can read SHALL say `Cut In`: the coach page title and heading are `Cut In Coach`, the storybook page title and heading are `Cut In Storybook`, the dev server's start line says `Cut In`, the README title is `Cut In`.
- The coach page SHALL show the tagline `The content player you can interrupt.` directly under its heading.
- Storage keys keep their `radio-coach:` prefix, so packs, notes, settings and review progress saved before the rename are still there. Package names and folder names are not renamed.
- The `Radio` switch keeps its name: it is one mode of the player (the pack loops, nothing is asked). Superseded by C18.

## C18 The Radio switch is called "Listen only"
Added 2026-11-30 (product owner asked whether "Radio" was ambiguous now that the product is no longer a radio; she approved the new label with one word: "改").

- The switch on the coach page SHALL read `Listen only: loop the pack, no questions`.
- The hint paragraph SHALL say `In Listen only mode` where it said `In Radio mode`; the rest of that sentence is unchanged.
- Nothing else is renamed: the checkbox id `radio`, the `radio.ts` module, code identifiers, comments, storage keys and test names stay as they are, so saved settings still apply.

## C19 The interview pack is the default
Added 2026-12-02 (product owner): "选那个材料的时候……你现在默认的是那个扣的，我要你把那个默认改成那个面试的材料".

- WHEN no valid `?pack=` is given and no valid pack is stored in the browser, the pack menu SHALL select "Interview: AI engineer" (`ai-engineer`). A stored choice or `?pack=` still wins, as before.
- The order of the menu stays as it is. Unit test: with empty storage and no query the selected pack is `ai-engineer`; a stored `http-status` (or whatever id the HTTP pack has) still wins.
