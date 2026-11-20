/** Browser entry (C7): wires the coach adapter into the skeleton. */
import {
  createSkeleton,
  type AppState,
  type IAudioContext,
  type IVADAudioContext,
  type ISpeechRecognition,
  type SkeletonController,
} from "../../../skeleton/src/index.js";
import { SAMPLE_PACKS, type Pack } from "./packs.js";
import { parseNotes, parseQuestionsWithNote, type PracticeLang } from "./notes.js";
import { CoachContentSource } from "./content.js";
import { CoachDrillHandler } from "./drill.js";
import { loadNotesFile, startSleepTimer } from "./radio.js";
import { pickSpeechLang } from "./lang.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const packSel = $<HTMLSelectElement>("pack");
const notes = $<HTMLTextAreaElement>("notes");
const upload = $("upload");
const fileIn = $<HTMLInputElement>("file");
const useAs = $<HTMLSelectElement>("useas");
const radioBox = $<HTMLInputElement>("radio");
const langSel = $<HTMLSelectElement>("lang");
const sleepSel = $<HTMLSelectElement>("sleep");
const startBtn = $<HTMLButtonElement>("start");
const pauseBtn = $<HTMLButtonElement>("pause");
const talkBtn = $<HTMLButtonElement>("talk");
const resetBtn = $<HTMLButtonElement>("reset");
const enableBtn = $<HTMLButtonElement>("enable");
const stateEl = $("state");
const log = $("log");
const diag = $("diag");

// Diagnostics line, so a screenshot shows what the phone did.
const BUILD = "2026-11-20c";
let speechStatus = "idle";
let unlockStatus = "idle";
let micStatus = "idle";
let retries = 0;
function renderDiag(): void {
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const available = w.SpeechRecognition != null || w.webkitSpeechRecognition != null;
  diag.textContent = `build ${BUILD} · unlock: ${unlockStatus} · speech: ${speechStatus} · mic: ${micStatus} · synth: speaking=${speechSynthesis.speaking} pending=${speechSynthesis.pending} voices=${speechSynthesis.getVoices().length} · retries: ${retries} · recognition: ${available ? "available" : "missing"}`;
}
renderDiag();
setInterval(renderDiag, 1000);

pauseBtn.disabled = true;

const RADIO_KEY = "radio-coach:radio";
radioBox.checked = localStorage.getItem(RADIO_KEY) === "1";
radioBox.addEventListener("change", () => localStorage.setItem(RADIO_KEY, radioBox.checked ? "1" : "0"));

// D21: practice language, English by default, remembered per browser.
const LANG_KEY = "radio-coach:lang";
langSel.value = localStorage.getItem(LANG_KEY) === "fr" ? "fr" : "en";
langSel.addEventListener("change", () => localStorage.setItem(LANG_KEY, langSel.value === "fr" ? "fr" : "en"));
const practiceLang = (): PracticeLang => (langSel.value === "fr" ? "fr" : "en");

for (const p of SAMPLE_PACKS) packSel.add(new Option(p.title, p.id));
packSel.add(new Option("My notes (paste or upload below)", "notes"));
packSel.addEventListener("change", () => {
  notes.hidden = packSel.value !== "notes";
  upload.hidden = notes.hidden;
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
      u.volume = volume;
      u.onstart = () => {
        if (attempt !== sayAttempt) return;
        clearWatchdog();
        speechStatus = "speaking";
        renderDiag();
      };
      u.onend = () => {
        if (mine !== localAttempt) return; // superseded by a retry of this same say()
        if (attempt === sayAttempt) {
          clearWatchdog();
          speechStatus = "ended";
          renderDiag();
        }
        resolve();
      };
      u.onerror = (e) => {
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
    if (r.note != null) line("coach", r.note);
  } else line("coach", r.error);
  fileIn.value = "";
});

let controller: SkeletonController | null = null;
let state: AppState = "IDLE";
let cancelSleep: () => void = () => undefined;
/** True after the sleep timer stopped the session; Pause stays disabled until the next Start. */
let slept = false;
const bus = new EventTarget();

type SRWindow = {
  SpeechRecognition?: new () => ISpeechRecognition;
  webkitSpeechRecognition?: new () => ISpeechRecognition;
};

startBtn.addEventListener("click", async () => {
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
  unlock.volume = 1;
  unlock.onstart = () => {
    unlockStatus = "speaking";
    renderDiag();
  };
  unlock.onend = () => {
    unlockStatus = "ended";
    renderDiag();
  };
  unlock.onerror = (e) => {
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
  // Test switch: ?nomic=1 skips the real microphone and feeds a silent stream from the same AudioContext.
  const noMic = new URLSearchParams(location.search).get("nomic") === "1";
  // DD-T36/T37: the recap reads the handler's current note (so "new session" recaps include what was just
  // added). It is read lazily, when the recap is about to play, so the handler may be created after the source.
  const content: CoachContentSource = new CoachContentSource(pack, () => drill.recapNote(), () => radioBox.checked);
  const drill: CoachDrillHandler = new CoachDrillHandler(content, undefined, storage, lang);
  const self = createSkeleton({
    adapter: { content, drill },
    audioContext: ctx as unknown as IAudioContext,
    audioDestination: ctx.destination,
    vadAudioContext: ctx as unknown as IVADAudioContext,
    getUserMedia: async (c) => {
      micStatus = "asking";
      renderDiag();
      if (noMic) {
        micStatus = "off (test)";
        renderDiag();
        return ctx.createMediaStreamDestination().stream;
      }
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
    onStateChange: (s) => {
      state = s;
      stateEl.textContent = s;
      pauseBtn.textContent = s === "PAUSED" ? "Resume" : "Pause";
      pauseBtn.disabled = slept || !(s === "PLAY" || s === "PAUSED");
    },
    onTranscript: line,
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
