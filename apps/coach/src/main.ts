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
import { parseNotes } from "./notes.js";
import { CoachContentSource } from "./content.js";
import { CoachDrillHandler } from "./drill.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const packSel = $<HTMLSelectElement>("pack");
const notes = $<HTMLTextAreaElement>("notes");
const startBtn = $<HTMLButtonElement>("start");
const pauseBtn = $<HTMLButtonElement>("pause");
const talkBtn = $<HTMLButtonElement>("talk");
const resetBtn = $<HTMLButtonElement>("reset");
const stateEl = $("state");
const log = $("log");

for (const p of SAMPLE_PACKS) packSel.add(new Option(p.title, p.id));
packSel.add(new Option("My notes (paste below)", "notes"));
packSel.addEventListener("change", () => {
  notes.hidden = packSel.value !== "notes";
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

function currentPack(): Pack | null {
  if (packSel.value !== "notes") return SAMPLE_PACKS.find((p) => p.id === packSel.value) ?? null;
  if (notes.value.trim().length === 0) return null;
  // Stable id from the text, so the same notes resume where they left off.
  let h = 0;
  for (const ch of notes.value) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return { ...parseNotes(notes.value), id: `notes-${(h >>> 0).toString(36)}` };
}

function say(text: string): Promise<void> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.onend = () => resolve();
    u.onerror = () => resolve(); // "interrupted" on barge-in
    speechSynthesis.speak(u);
  });
}

function line(who: "you" | "coach", text: string): void {
  const p = document.createElement("p");
  p.className = who;
  p.textContent = `${who === "you" ? "You" : "Coach"}: ${text}`;
  log.prepend(p);
}

let controller: SkeletonController | null = null;
let state: AppState = "IDLE";
const bus = new EventTarget();

type SRWindow = {
  SpeechRecognition?: new () => ISpeechRecognition;
  webkitSpeechRecognition?: new () => ISpeechRecognition;
};

startBtn.addEventListener("click", async () => {
  const pack = currentPack();
  if (pack == null) {
    notes.focus();
    return;
  }
  controller?.dispose();
  speechSynthesis.cancel();
  const ctx = new AudioContext();
  const w = window as unknown as SRWindow;
  const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  const content = new CoachContentSource(pack);
  const storage = prefixed(`radio-coach:${pack.id}`);
  controller = createSkeleton({
    adapter: { content, drill: new CoachDrillHandler(content) },
    audioContext: ctx as unknown as IAudioContext,
    audioDestination: ctx.destination,
    vadAudioContext: ctx as unknown as IVADAudioContext,
    getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
    speechRecognitionFactory: SR != null ? () => new SR() : null,
    speak: say,
    cancelSpeech: () => speechSynthesis.cancel(),
    sessionStorage: storage,
    reviewStorage: storage,
    eventBus: bus,
    sessionReview: true,
    onStateChange: (s) => {
      state = s;
      stateEl.textContent = s;
      pauseBtn.textContent = s === "PAUSED" ? "Resume" : "Pause";
    },
    onTranscript: line,
  });
  log.replaceChildren();
  try {
    await controller.start();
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
talkBtn.addEventListener("pointerdown", () => bus.dispatchEvent(new CustomEvent("speechstart")));
talkBtn.addEventListener("pointerup", () => bus.dispatchEvent(new CustomEvent("speechend")));

resetBtn.addEventListener("click", () => {
  const pack = currentPack();
  if (pack != null) prefixed(`radio-coach:${pack.id}`).clear();
  line("coach", "Progress for this pack cleared.");
});
