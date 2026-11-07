# Turn-taking requirements

How the skeleton decides the user started and finished speaking, so the core loop (play -> user speaks -> drill -> progress saved) survives real speech. Found and checked with a real-Chrome test that feeds a WAV file as the microphone (`--use-file-for-fake-audio-capture`, audio muted).

## T1 Barge-in
WHEN the user starts speaking during PLAY THE SYSTEM SHALL pause playback and enter LISTEN within one VAD frame (30 ms), and SHALL start speech recognition at that moment.

## T2 Sentence pauses
A pause of up to 0.8 s inside an answer SHALL NOT end the turn. The VAD SHALL fire `speechend` only after 900 ms of continuous silence (30 frames x 30 ms).
Rationale: with the earlier 360 ms hangover the real-Chrome test showed a two-sentence answer split into three turns, each new turn aborting the previous recognition, so the first half of the answer was lost.

## T3 One recognition per answer
WHILE a turn's recognition is still running THE SYSTEM SHALL NOT abort it because of VAD noise inside the same answer.

## T4 Early start for review questions (open)
WHEN the coach has just asked a review question THE SYSTEM SHALL start recognition as soon as the question finishes, instead of waiting for `speechstart`, so the first words of a short answer ("not found") are not lost to recognition start-up latency (~200-300 ms observed).

## T5 Verification
Unit tests SHALL pin the VAD timing (T2). The browser test SHALL show one LISTEN per spoken answer and no `aborted` recognition errors. Recognition accuracy itself SHALL be checked once with a real voice and headphones, because browser speech recognition does not reliably transcribe a synthetic voice fed as a fake microphone.
