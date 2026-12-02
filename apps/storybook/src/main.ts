/** Browser entry (S6): story player with a parent gate. Nothing the child
 *  says is stored: the transcript line on screen is overwritten each turn. */
import {
  createSkeleton,
  type AppState,
  type IAudioContext,
  type IVADAudioContext,
  type ISpeechRecognition,
  type SkeletonController,
} from "../../../skeleton/src/index.js";
import { SAMPLE_STORIES } from "./stories.js";
import { StoryContentSource } from "./content.js";
import { StoryDrillHandler } from "./drill.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const startBtn = $<HTMLButtonElement>("start");
const pauseBtn = $<HTMLButtonElement>("pause");
const talkBtn = $<HTMLButtonElement>("talk");
const parentBtn = $<HTMLButtonElement>("parent");
const gate = $<HTMLFormElement>("gate");
const gateQ = $("gate-q");
const gateA = $<HTMLInputElement>("gate-a");
const parentPanel = $("parent-panel");
const storySel = $<HTMLSelectElement>("story");
const overBtn = $<HTMLButtonElement>("over");
const improviseBox = $<HTMLInputElement>("improvise");
const stateEl = $("state");
const said = $("said");

for (const s of SAMPLE_STORIES) storySel.add(new Option(s.title, s.id));

// ---- Improvisation opt-in (S8): the only thing kept is this boolean ----
const IMPROVISE_KEY = "radio-coach:story-improvise";
try {
  improviseBox.checked = localStorage.getItem(IMPROVISE_KEY) === "1";
} catch {
  improviseBox.checked = false;
}
improviseBox.addEventListener("change", () => {
  try {
    localStorage.setItem(IMPROVISE_KEY, improviseBox.checked ? "1" : "0");
  } catch {
    /* storage unavailable: the checkbox still works for this page */
  }
});

// ---- Parent mode (memory only, locks again on Start) ----
let answer = 0;
function lockParent(): void {
  parentPanel.hidden = true;
  gate.hidden = true;
}
parentBtn.addEventListener("click", () => {
  const a = 6 + Math.floor(Math.random() * 4);
  const b = 6 + Math.floor(Math.random() * 4);
  answer = a * b;
  gateQ.textContent = `Grown-ups: what is ${a} × ${b}?`;
  gateA.value = "";
  gate.hidden = false;
  gateA.focus();
});
gate.addEventListener("submit", (e) => {
  e.preventDefault();
  if (Number(gateA.value) === answer) {
    gate.hidden = true;
    parentPanel.hidden = false;
  } else {
    gateA.value = "";
  }
});

const storageKey = () => `radio-coach:story:${storySel.value}`;
/** Storage namespaced per story; only the skeleton's position snapshot lands here. */
function prefixed(prefix: string): Storage {
  const own = () => Object.keys(localStorage).filter((x) => x.startsWith(`${prefix}:`));
  return {
    getItem: (k) => localStorage.getItem(`${prefix}:${k}`),
    setItem: (k, v) => localStorage.setItem(`${prefix}:${k}`, v),
    removeItem: (k) => localStorage.removeItem(`${prefix}:${k}`),
    clear: () => own().forEach((k) => localStorage.removeItem(k)),
    get length() {
      return own().length;
    },
    key: (i) => own()[i] ?? null,
  };
}
overBtn.addEventListener("click", () => {
  prefixed(storageKey()).clear();
  said.textContent = "The story will start from the beginning.";
});

function say(text: string): Promise<void> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = 0.95;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
}

type SRWindow = {
  SpeechRecognition?: new () => ISpeechRecognition;
  webkitSpeechRecognition?: new () => ISpeechRecognition;
};

let controller: SkeletonController | null = null;
let state: AppState = "IDLE";
const bus = new EventTarget();

startBtn.addEventListener("click", async () => {
  lockParent();
  const story = SAMPLE_STORIES.find((s) => s.id === storySel.value) ?? SAMPLE_STORIES[0]!;
  controller?.dispose();
  speechSynthesis.cancel();
  // iOS Safari only lets speech begin inside a tap. Start awaits the microphone prompt before the first
  // line is spoken, so unlock speech here while still inside the click.
  speechSynthesis.speak(new SpeechSynthesisUtterance(""));
  const ctx = new AudioContext();
  const w = window as unknown as SRWindow;
  const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  const content = new StoryContentSource(story);
  const storage = prefixed(storageKey());
  controller = createSkeleton({
    adapter: { content, drill: new StoryDrillHandler(content, window.fetch.bind(window), () => improviseBox.checked) },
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
    onStateChange: (s) => {
      state = s;
      stateEl.textContent = s === "PLAY" ? "Listening to the story" : s === "LISTEN" ? "I'm listening to you" : s === "DRILL" ? "Thinking…" : s === "PAUSED" ? "Paused" : "";
      pauseBtn.textContent = s === "PAUSED" ? "Resume" : "Pause";
    },
    // Shown once, then replaced: never kept, never saved.
    onTranscript: (who, text) => {
      if (who === "you") said.textContent = `You said: ${text}`;
    },
  });
  try {
    await controller.start();
  } catch {
    said.textContent = "Please allow the microphone, then press Start again.";
  }
});

pauseBtn.addEventListener("click", () => {
  if (state === "PAUSED") controller?.resume();
  else controller?.pause();
});
talkBtn.addEventListener("pointerdown", () => bus.dispatchEvent(new CustomEvent("speechstart")));
talkBtn.addEventListener("pointerup", () => bus.dispatchEvent(new CustomEvent("speechend")));
