/** Browser entry (C7): wires the coach adapter into the skeleton. */
import {
  createSkeleton,
  ReviewStore,
  type AppState,
  type IAudioContext,
  type IVADAudioContext,
  type ISpeechRecognition,
  type SkeletonController,
} from "../../../skeleton/src/index.js";
import { SAMPLE_PACKS, type Pack } from "./packs.js";
import { choosePack } from "./choosepack.js";
import { parseNotes, parseQuestionsWithNote, type PracticeLang } from "./notes.js";
import { CoachContentSource, type CoachPhase } from "./content.js";
import { CoachDrillHandler } from "./drill.js";
import { dueSelfSegs, isSelfKey, selfCardId, SELF_LABEL, SELF_RATING } from "./selftest.js";
import { loadNotesFile, startSleepTimer } from "./radio.js";
import { pickSpeechLang } from "./lang.js";
import { draftQuestions, draftToNotes } from "./draft.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const packSel = $<HTMLSelectElement>("pack");
const notes = $<HTMLTextAreaElement>("notes");
const upload = $("upload");
const fileIn = $<HTMLInputElement>("file");
const useAs = $<HTMLSelectElement>("useas");
const topicIn = $<HTMLInputElement>("topic");
const draftBtn = $<HTMLButtonElement>("draft");
const radioBox = $<HTMLInputElement>("radio");
const langSel = $<HTMLSelectElement>("lang");
const voiceSel = $<HTMLSelectElement>("voice");
const repeatsRow = $("repeatsRow");
const repeatsSelect = $<HTMLSelectElement>("repeats");
const sleepSel = $<HTMLSelectElement>("sleep");
const startBtn = $<HTMLButtonElement>("start");
const pauseBtn = $<HTMLButtonElement>("pause");
const talkBtn = $<HTMLButtonElement>("talk");
const skipBtn = $<HTMLButtonElement>("skip");
const rateRow = $("rate");
const resetBtn = $<HTMLButtonElement>("reset");
const enableBtn = $<HTMLButtonElement>("enable");
const stateEl = $("state");
const statusEl = $("status");
const log = $("log");
const diag = $("diag");

// Diagnostics line, shown only with ?debug=1, so a screenshot shows what the phone did.
const BUILD = "2026-11-26a";
const debug = new URLSearchParams(location.search).get("debug") === "1";
let speechStatus = "idle";
let unlockStatus = "idle";
let micStatus = "idle";
let retries = 0;
function renderDiag(): void {
  if (!debug) return;
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const available = w.SpeechRecognition != null || w.webkitSpeechRecognition != null;
  diag.textContent = `build ${BUILD} · unlock: ${unlockStatus} · speech: ${speechStatus} · mic: ${micStatus} · synth: speaking=${speechSynthesis.speaking} pending=${speechSynthesis.pending} voices=${speechSynthesis.getVoices().length} · retries: ${retries} · recognition: ${available ? "available" : "missing"}`;
}
if (debug) {
  diag.hidden = false;
  renderDiag();
  setInterval(renderDiag, 1000);
}

pauseBtn.disabled = true;

const RADIO_KEY = "radio-coach:radio";
radioBox.checked = localStorage.getItem(RADIO_KEY) === "1";
radioBox.addEventListener("change", () => localStorage.setItem(RADIO_KEY, radioBox.checked ? "1" : "0"));

// D21: practice language, English by default, remembered per browser.
const LANG_KEY = "radio-coach:lang";
langSel.value = localStorage.getItem(LANG_KEY) === "fr" ? "fr" : "en";
const practiceLang = (): PracticeLang => (langSel.value === "fr" ? "fr" : "en");

// C14: readings per question in the study phase, remembered per browser.
const REPEATS_KEY = "radio-coach:repeats";
try {
  const storedRepeats = localStorage.getItem(REPEATS_KEY);
  if (storedRepeats != null && Array.from(repeatsSelect.options).some((o) => o.value === storedRepeats)) {
    repeatsSelect.value = storedRepeats;
  }
} catch {
  // storage unavailable: keep the default
}
repeatsSelect.addEventListener("change", () => {
  try {
    localStorage.setItem(REPEATS_KEY, repeatsSelect.value);
  } catch {
    // storage unavailable: the choice still applies to this page
  }
});

// C16: the notes box and "Use as" are remembered per browser (text over 50 000 characters is not stored).
const NOTES_KEY = "radio-coach:notes";
const USEAS_KEY = "radio-coach:useas";
const DRAFT_KEY = "radio-coach:draft";
const MAX_STORED_NOTES = 50000;
try {
  const storedNotes = localStorage.getItem(NOTES_KEY);
  if (storedNotes != null) notes.value = storedNotes;
  const storedUseAs = localStorage.getItem(USEAS_KEY);
  if (storedUseAs === "notes" || storedUseAs === "questions") useAs.value = storedUseAs;
} catch {
  // storage unavailable: start empty
}
function saveNotes(): void {
  try {
    if (notes.value.length > MAX_STORED_NOTES) localStorage.removeItem(NOTES_KEY);
    else localStorage.setItem(NOTES_KEY, notes.value);
  } catch {
    // storage unavailable: the text still works on this page
  }
}
function saveUseAs(): void {
  try {
    localStorage.setItem(USEAS_KEY, useAs.value);
  } catch {
    // storage unavailable
  }
}
/** The last text the coach drafted into the notes box; the box may be redrafted while it still holds it. */
let lastDraft = "";
try {
  lastDraft = localStorage.getItem(DRAFT_KEY) ?? "";
} catch {
  // storage unavailable
}

// C11: voice choice, remembered per practice language.
const voiceKey = (lang: PracticeLang): string => `radio-coach:voice:${lang}`;
const QUALITY_VOICE = /premium|enhanced|natural|siri|google/i;

function listedVoices(): SpeechSynthesisVoice[] {
  const prefix = practiceLang();
  return speechSynthesis
    .getVoices()
    .filter((v) => v.lang.toLowerCase().startsWith(prefix))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function fillVoices(): void {
  const lang = practiceLang();
  const list = listedVoices();
  voiceSel.replaceChildren(new Option("Automatic", ""));
  for (const v of list) voiceSel.add(new Option(`${v.name} (${v.lang})`, v.voiceURI));
  const saved = localStorage.getItem(voiceKey(lang)) ?? "";
  voiceSel.value = list.some((v) => v.voiceURI === saved) ? saved : "";
}

/** The chosen voice, or the Automatic pick; null means the browser default. */
function chosenVoice(): SpeechSynthesisVoice | null {
  const list = listedVoices();
  if (voiceSel.value !== "") {
    const v = list.find((x) => x.voiceURI === voiceSel.value);
    if (v != null) return v;
  }
  const good = list.filter((v) => QUALITY_VOICE.test(v.name));
  if (good.length === 0) return null;
  const want = practiceLang() === "fr" ? "fr-fr" : "en-us";
  return good.find((v) => v.lang.replace("_", "-").toLowerCase() === want) ?? good[0] ?? null;
}

/** Sets the voice only when the text is in the practice language; other languages keep lang only. */
function applyVoice(u: SpeechSynthesisUtterance, text: string): void {
  if (!pickSpeechLang(text).toLowerCase().startsWith(practiceLang())) return;
  const v = chosenVoice();
  if (v != null) u.voice = v;
}

fillVoices();
speechSynthesis.addEventListener("voiceschanged", fillVoices);
langSel.addEventListener("change", () => {
  localStorage.setItem(LANG_KEY, langSel.value === "fr" ? "fr" : "en");
  fillVoices();
});
voiceSel.addEventListener("change", () => {
  localStorage.setItem(voiceKey(practiceLang()), voiceSel.value);
  if (state !== "IDLE") return;
  const fr = practiceLang() === "fr";
  const sample = new SpeechSynthesisUtterance(fr ? "Voici ma voix." : "This is how I sound.");
  sample.lang = fr ? "fr-FR" : "en-US";
  const v = chosenVoice();
  if (v != null) sample.voice = v;
  speechSynthesis.cancel();
  speechSynthesis.speak(sample);
});

for (const p of SAMPLE_PACKS) packSel.add(new Option(p.title, p.id));
packSel.add(new Option("My notes (paste or upload below)", "notes"));

/** Shows the notes box and upload area only for the "My notes" option. */
function syncPackInputs(): void {
  notes.hidden = packSel.value !== "notes";
  upload.hidden = notes.hidden;
}

// Pack choice, remembered per browser. A valid ?pack=<id> wins over the stored value and is stored too.
const PACK_KEY = "radio-coach:pack";
const packIds = Array.from(packSel.options).map((o) => o.value);
const queryPack = new URLSearchParams(location.search).get("pack");
const storedPack = localStorage.getItem(PACK_KEY);
// C19: with no valid query and no valid stored value the interview pack is selected (see choosepack.ts).
packSel.value = choosePack(queryPack, storedPack, packIds);
if (queryPack != null && packIds.includes(queryPack)) localStorage.setItem(PACK_KEY, queryPack);
syncPackInputs();
packSel.addEventListener("change", () => {
  syncPackInputs();
  localStorage.setItem(PACK_KEY, packSel.value);
  syncRepeatsRow();
});

/** localStorage namespaced per pack, so each pack resumes on its own. */
function prefixed(prefix: string): Storage {
  const k = (key: string) => `${prefix}:${key}`;
  const own = () => Object.keys(localStorage).filter((x) => x.startsWith(`${prefix}:`));
  return {
    getItem: (key) => localStorage.getItem(k(key)),
    setItem: (key, v) => localStorage.setItem(k(key), v),
    removeItem: (key) => localStorage.removeItem(k(key)),
    clear: () => own().forEach((key) => localStorage.removeItem(key)),
    get length() {
      return own().length;
    },
    key: (i) => own()[i] ?? null,
  };
}

/** Set by `currentPack(true)`; shown by Start right after it clears the log. */
let startNote: string | null = null;

/** `announce` is true only when Start builds the pack, so the heading-fallback note is shown once per start. */
function currentPack(announce = false): Pack | null {
  if (packSel.value !== "notes") return SAMPLE_PACKS.find((p) => p.id === packSel.value) ?? null;
  if (notes.value.trim().length === 0) return null;
  const questions = useAs.value === "questions";
  const lang = practiceLang();
  // Stable id from the text, so the same notes resume where they left off. French packs get their own
  // progress (their quiz questions differ); English ids are unchanged.
  let h = 0;
  for (const ch of notes.value) h = (h * 31 + ch.charCodeAt(0)) | 0;
  let pack: Pack;
  if (questions) {
    const r = parseQuestionsWithNote(notes.value, Date.now(), lang);
    pack = r.pack;
    // D19: no "?" lines but numbered headings → one "Explain <topic>." question per heading; say so.
    if (announce && r.note != null) startNote = r.note;
  } else pack = parseNotes(notes.value, Date.now(), lang);
  if (pack.segments.length === 0) return null;
  return { ...pack, id: `${questions ? "questions" : "notes"}-${(h >>> 0).toString(36)}${lang === "fr" ? "-fr" : ""}` };
}

/** C14: the readings-per-question setting shows only for an interview pack with at least one answer. */
function syncRepeatsRow(): void {
  const p = currentPack();
  repeatsRow.hidden = !(p != null && p.mode === "interview" && p.segments.some((s) => s.answer != null && s.answer.length > 0));
}
syncRepeatsRow();
// Notes and uploads are parsed on demand, so re-check when the way they are used changes or a file is loaded.
useAs.addEventListener("change", syncRepeatsRow);
notes.addEventListener("input", syncRepeatsRow);
useAs.addEventListener("change", saveUseAs);
notes.addEventListener("input", saveNotes);

let state: AppState = "IDLE";
/** True after the sleep timer stopped the session; Pause stays disabled until the next Start. */
let slept = false;
/** C12: content source of the current session (set on Start); its phase drives #skip and the status line. */
let source: CoachContentSource | null = null;

/** C15: id of the pack `source` reads (the self-rated cards are named after it). */
let sourcePackId: string | null = null;

const phase = (): CoachPhase => source?.phase ?? "test";

/** C12: #skip shows only while a session runs in the study or ready phase. */
function refreshSkip(): void {
  const p = phase();
  const running = source != null && state !== "IDLE" && !slept;
  skipBtn.hidden = !(running && (p === "study" || p === "ready"));
  skipBtn.textContent = p === "ready" ? "Start test" : "Skip to test";
  // C15: the four self-rating buttons show from the moment the answer is read until the question is rated.
  rateRow.hidden = !(running && source?.awaitingRating === true);
}

// C10: one plain sentence about what is happening and what the learner can do.
const QUIET_MS = 600;
/** D25: shown once the coach has said the pack is over. */
const ENDED_STATUS = 'End of the pack. Say "new session" or tap Start to hear it again.';
/** Utterances (coach lines and the unlock) that have started and not yet ended. */
const speakingNow = new Set<SpeechSynthesisUtterance>();
/** True once the coach has started speaking since the state last became DRILL. */
let spokeSinceDrill = false;
/** True when the coach has been silent for QUIET_MS; keeps the line steady between two content lines. */
let quiet = true;
let quietTimer: ReturnType<typeof setTimeout> | null = null;

function updateStatus(): void {
  refreshSkip();
  const p = phase();
  let text: string | null = null;
  if (state === "IDLE") text = "Press Start.";
  else if (state === "PAUSED") text = slept ? "Sleep timer finished. Press Start to listen again." : "Paused.";
  else if (state === "LISTEN") text = "Listening… keep talking, I am waiting until you finish.";
  else if (speakingNow.size > 0)
    text = p === "study"
      ? 'Coach is reading. Tap "Skip to test" or say "test me" to start the test.'
      : "Coach is speaking. You can interrupt by talking.";
  else if (state === "DRILL" && !spokeSinceDrill) text = "Thinking…";
  else if (quiet && (state === "PLAY" || state === "DRILL")) {
    if (controller?.packFinished === true) text = ENDED_STATUS; // D25
    else if (p === "study")
      text = 'Reading the questions and answers. Tap "Skip to test" or say "test me" when you want to start.';
    else if (p === "ready") text = 'Say "ready" or tap "Start test" to begin the test.';
    else if (source?.awaitingRating === true) text = "Rate yourself: All correct, Almost, With the hint, or Missed.";
    else if (source?.testStep === "ask") text = 'Your turn: answer out loud. If nothing comes, wait or say "hint".';
    else if (source?.testStep === "hint") text = "Your turn: try again with the hint. The full answer comes next.";
    else text = 'Your turn: answer out loud, or hold "Hold to talk". Say "next" to move on.';
  }
  if (text != null) statusEl.textContent = text;
}

function restartQuiet(): void {
  if (quietTimer != null) clearTimeout(quietTimer);
  quietTimer = null;
  quiet = false;
  if (speakingNow.size > 0) return;
  quietTimer = setTimeout(() => {
    quietTimer = null;
    quiet = true;
    updateStatus();
  }, QUIET_MS);
}

function speechStarted(u: SpeechSynthesisUtterance): void {
  speakingNow.add(u);
  spokeSinceDrill = true;
  restartQuiet();
  updateStatus();
}

function speechStopped(u: SpeechSynthesisUtterance): void {
  speakingNow.delete(u);
  restartQuiet();
  updateStatus();
}

updateStatus();

/** Speech volume; the sleep timer fades it out. */
let volume = 1;

/** Watchdog: if speech has not started this long after speak(), offer a tap-to-enable button. */
const WATCHDOG_MS = 4000;
let watchdog: ReturnType<typeof setTimeout> | null = null;
/** Counts utterances across all say() calls; only the latest one may touch shared UI state. */
let sayAttempt = 0;
/** Speaks the current say() text again with a new utterance (used by the enable button). */
let retrySpeak: (() => void) | null = null;

function clearWatchdog(): void {
  if (watchdog != null) clearTimeout(watchdog);
  watchdog = null;
  enableBtn.hidden = true;
}

function say(text: string): Promise<void> {
  clearWatchdog();
  retrySpeak = null;
  return new Promise((resolve) => {
    // Counts utterances of this say() call only; a retry (the #enable tap) supersedes the earlier one.
    let localAttempt = 0;
    const run = (): void => {
      const attempt = ++sayAttempt;
      const mine = ++localAttempt;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = pickSpeechLang(text); // D19: Chinese / French text gets its own voice
      applyVoice(u, text); // C11
      u.volume = volume;
      u.onstart = () => {
        speechStarted(u);
        if (attempt !== sayAttempt) return;
        clearWatchdog();
        speechStatus = "speaking";
        renderDiag();
      };
      u.onend = () => {
        speechStopped(u);
        if (mine !== localAttempt) return; // superseded by a retry of this same say()
        if (attempt === sayAttempt) {
          clearWatchdog();
          speechStatus = "ended";
          renderDiag();
        }
        resolve();
      };
      u.onerror = (e) => {
        speechStopped(u);
        if (mine !== localAttempt) return; // superseded by a retry of this same say()
        if (attempt === sayAttempt) {
          clearWatchdog();
          speechStatus = `error: ${e.error}`;
          renderDiag();
        }
        resolve(); // "interrupted" on barge-in
      };
      speechStatus = "queued";
      renderDiag();
      if (watchdog != null) clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        watchdog = null;
        if (attempt === sayAttempt) enableBtn.hidden = false;
      }, WATCHDOG_MS);
      speechSynthesis.speak(u);
    };
    retrySpeak = run;
    run();
  });
}

enableBtn.addEventListener("click", () => {
  enableBtn.hidden = true;
  retries++;
  speechSynthesis.cancel();
  retrySpeak?.();
  renderDiag();
});

function line(who: "you" | "coach", text: string): void {
  const p = document.createElement("p");
  p.className = who;
  p.textContent = `${who === "you" ? "You" : "Coach"}: ${text}`;
  log.prepend(p);
}

// Upload: the file is read in the browser and never sent anywhere.
fileIn.addEventListener("change", async () => {
  const f = fileIn.files?.[0];
  if (f == null) return;
  const r = await loadNotesFile(f);
  if (r.ok) {
    notes.value = r.text;
    saveNotes();
    syncRepeatsRow();
    if (r.note != null) line("coach", r.note);
  } else line("coach", r.error);
  fileIn.value = "";
});

// C16: no material? The coach drafts questions and answers for a topic. The learner's own text is never overwritten.
draftBtn.addEventListener("click", async () => {
  const topic = topicIn.value.trim();
  if (topic.length < 2) {
    topicIn.focus();
    return;
  }
  const current = notes.value.trim();
  if (current.length > 0 && current !== lastDraft.trim()) {
    line("coach", "Your notes box is not empty. Clear it first if you want a draft.");
    return;
  }
  draftBtn.disabled = true;
  line("coach", "Drafting questions and answers. This can take half a minute.");
  try {
    const items = await draftQuestions(globalThis.fetch?.bind(globalThis), topic, practiceLang());
    if (items == null) {
      line("coach", "Could not draft questions right now. Paste your own, or try again in a moment.");
      return;
    }
    const text = draftToNotes(items);
    notes.value = text;
    useAs.value = "questions";
    lastDraft = text;
    try {
      localStorage.setItem(DRAFT_KEY, text);
    } catch {
      // storage unavailable
    }
    saveNotes();
    saveUseAs();
    syncRepeatsRow();
    line("coach", `Drafted ${items.length} questions for "${topic}". An AI model wrote them: read and correct them above, then tap Start.`);
  } finally {
    draftBtn.disabled = false;
  }
});

let controller: SkeletonController | null = null;
let cancelSleep: () => void = () => undefined;
const bus = new EventTarget();

type SRWindow = {
  SpeechRecognition?: new () => ISpeechRecognition;
  webkitSpeechRecognition?: new () => ISpeechRecognition;
};

startBtn.addEventListener("click", async () => {
  // D25: at the end of the pack Start begins a new session, like saying "new session".
  if (controller?.packFinished === true) {
    controller.newSession();
    updateStatus();
    return;
  }
  startNote = null;
  const pack = currentPack(true);
  if (pack == null) {
    if (packSel.value === "notes" && notes.value.trim().length > 0) line("coach", "No lines ending with a question mark were found.");
    notes.focus();
    return;
  }
  controller?.dispose();
  cancelSleep();
  clearWatchdog();
  speechSynthesis.cancel();
  // iOS Safari only lets speech begin inside a tap. Start awaits the microphone prompt before the first
  // line is spoken, so unlock speech here while still inside the click. Use a real utterance: an empty
  // one may never finish on iOS and block the speech queue.
  const unlock = new SpeechSynthesisUtterance("OK.");
  unlock.lang = "en-US";
  applyVoice(unlock, "OK."); // C11: same voice rule as say()
  unlock.volume = 1;
  unlock.onstart = () => {
    speechStarted(unlock);
    unlockStatus = "speaking";
    renderDiag();
  };
  unlock.onend = () => {
    speechStopped(unlock);
    unlockStatus = "ended";
    renderDiag();
  };
  unlock.onerror = (e) => {
    speechStopped(unlock);
    unlockStatus = `error: ${e.error}`;
    renderDiag();
  };
  unlockStatus = "queued";
  renderDiag();
  speechSynthesis.speak(unlock);
  volume = 1;
  slept = false;
  const ctx = new AudioContext();
  const w = window as unknown as SRWindow;
  const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  const storage = prefixed(`radio-coach:${pack.id}`);
  const lang = practiceLang(); // D21: read once per start; changing the select applies at the next Start
  // DD-T36/T37: the recap reads the handler's current note (so "new session" recaps include what was just
  // added). It is read lazily, when the recap is about to play, so the handler may be created after the source.
  // C14: the readings-per-question getter is read on every chunk, so the select applies without a restart.
  const content: CoachContentSource = new CoachContentSource(
    pack,
    () => drill.recapNote(),
    () => radioBox.checked,
    () => Number(repeatsSelect.value),
    () => dueSelfSegs(new ReviewStore(storage), pack.id), // C15: same storage as the skeleton's review store
  );
  const drill: CoachDrillHandler = new CoachDrillHandler(content, undefined, storage, lang);
  source = content;
  sourcePackId = pack.id;
  const self = createSkeleton({
    adapter: { content, drill },
    audioContext: ctx as unknown as IAudioContext,
    audioDestination: ctx.destination,
    vadAudioContext: ctx as unknown as IVADAudioContext,
    getUserMedia: async (c) => {
      micStatus = "asking";
      renderDiag();
      try {
        const stream = await navigator.mediaDevices.getUserMedia(c);
        micStatus = "live";
        renderDiag();
        return stream;
      } catch (err) {
        micStatus = `error: ${err instanceof Error ? err.name : String(err)}`;
        renderDiag();
        throw err;
      }
    },
    speechRecognitionFactory: SR != null ? () => new SR() : null,
    lang: lang === "fr" ? "fr-FR" : "en-US",
    speak: say,
    cancelSpeech: () => {
      clearWatchdog();
      speechSynthesis.cancel();
    },
    sessionStorage: storage,
    reviewStorage: storage,
    eventBus: bus,
    sessionReview: true,
    radio: () => radioBox.checked,
    // C15: in a self-test pack only the learner's own rating reaches the review schedule.
    reviewPrompts: () => !content.selfTest,
    onStateChange: (s) => {
      if (s === "DRILL" && state !== "DRILL") spokeSinceDrill = false;
      state = s;
      stateEl.textContent = s;
      pauseBtn.textContent = s === "PAUSED" ? "Resume" : "Pause";
      pauseBtn.disabled = slept || !(s === "PLAY" || s === "PAUSED");
      restartQuiet();
      updateStatus();
    },
    onTranscript: (who, text) => {
      line(who, text);
      refreshSkip();
    },
  });
  controller = self;
  cancelSleep = startSleepTimer(Number(sleepSel.value), {
    setVolume: (v) => {
      volume = v;
    },
    stop: () => {
      slept = true;
      self.sleep();
      pauseBtn.disabled = true; // not resumable: press Start again
      updateStatus();
      line("coach", "Sleep timer finished. Press Start to listen again.");
    },
  });
  log.replaceChildren();
  if (startNote != null) line("coach", startNote);
  try {
    await self.start();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    line("coach", `Could not start: ${msg}. Allow the microphone and try again.`);
  }
});

pauseBtn.addEventListener("click", () => {
  if (state === "PAUSED") controller?.resume();
  else controller?.pause();
});

// C12: leave the study phase and start the test at question 1.
skipBtn.addEventListener("click", () => {
  if (source?.skipToTest() === true) {
    controller?.skipChunk();
    line("coach", "Okay, starting the test.");
  }
  updateStatus(); // also refreshes #skip
});

// C15: self-rating. The tapped button is the rating; the session moves on to the next question.
rateRow.addEventListener("click", (e) => {
  const key = (e.target as HTMLElement).dataset["rate"];
  const seg = source?.currentSegment();
  if (!isSelfKey(key) || source == null || seg == null || sourcePackId == null || !source.awaitingRating) return;
  controller?.rateCard(
    { id: selfCardId(sourcePackId, source.currentIndex()), question: seg.text, answer: seg.answer ?? "" },
    SELF_RATING[key],
  );
  source.markRated();
  line("you", `Self-rating: ${SELF_LABEL[key]}`);
  controller?.skipChunk();
  updateStatus(); // also hides the buttons
});

// Push-to-talk: fires the same events as the VAD, for noisy rooms or no headphones.
talkBtn.addEventListener("pointerdown", (e) => {
  talkBtn.setPointerCapture(e.pointerId);
  talkBtn.classList.add("held");
  talkBtn.textContent = "Listening… release when done";
  bus.dispatchEvent(new CustomEvent("speechstart"));
});
const releaseTalk = () => {
  if (!talkBtn.classList.contains("held")) return;
  talkBtn.classList.remove("held");
  talkBtn.textContent = "Hold to talk";
  bus.dispatchEvent(new CustomEvent("speechend"));
};
talkBtn.addEventListener("pointerup", releaseTalk);
talkBtn.addEventListener("pointercancel", releaseTalk);
talkBtn.addEventListener("contextmenu", (e) => e.preventDefault()); // long press on phones

resetBtn.addEventListener("click", () => {
  const pack = currentPack();
  // The session note lives under `radio-coach:<packId>:note`, inside this namespace, so clearing it here
  // also empties the note and therefore the recap (no extra code needed; see coach-note.test.ts).
  if (pack != null) prefixed(`radio-coach:${pack.id}`).clear();
  line("coach", "Progress for this pack cleared.");
});
