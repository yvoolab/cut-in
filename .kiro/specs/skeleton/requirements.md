# Skeleton requirements

## R1 Ambient play
WHEN content is loaded and no one is speaking THE SYSTEM SHALL play it continuously as audio, chunk by chunk.

## R2 Barge-in
WHEN the user starts speaking during playback THE SYSTEM SHALL pause playback within 500 ms and enter LISTEN.
WHEN the user stops speaking THE SYSTEM SHALL pass the utterance to the active app's drill handler and enter DRILL.
WHEN a drill turn ends with no follow-up speech for N seconds THE SYSTEM SHALL resume playback from the paused position.

## R3 State machine
The skeleton SHALL expose states IDLE, PLAY, LISTEN, DRILL, PAUSED and reject illegal transitions. (Property-based tested.)

## R4 Resumable session
WHEN the app is reopened THE SYSTEM SHALL restore content position and drill history from local storage.

## R5 Review store
The skeleton SHALL schedule review items with FSRS; due items are offered as drill prompts before new content. (Property-based tested: intervals non-decreasing on successive "good" ratings; due dates never in the past after a review.)

## R6 Pluggable content and drill
An app provides: a content source, a drill handler (utterance -> response + review items), and steering. The skeleton knows nothing else about the app.
