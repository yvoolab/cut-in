import { describe, it, expect } from "vitest";
import { createSkeleton, type ISpeechRecognition } from "../../../../skeleton/src/index.js";
import { validateStory, type Story } from "../story.js";
import { SAMPLE_STORIES } from "../stories.js";
import { matchChoice, stem } from "../match.js";
import { StoryContentSource, PROMPT_PAUSE_MS } from "../content.js";
import { StoryDrillHandler } from "../drill.js";

const story = SAMPLE_STORIES[0]!;

describe("story graph (S1)", () => {
  it("sample stories are valid and have ≥2 branch points and ≥2 endings", () => {
    for (const s of SAMPLE_STORIES) expect(validateStory(s)).toEqual([]);
    const scenes = Object.values(story.scenes);
    expect(scenes.filter((s) => (s.choices ?? []).length > 0).length).toBeGreaterThanOrEqual(2);
    expect(scenes.filter((s) => s.end === true).length).toBeGreaterThanOrEqual(2);
  });

  it("catches broken links and dead ends", () => {
    const bad: Story = {
      id: "x", title: "x", start: "nope",
      scenes: { a: { lines: ["hi"], choices: [{ label: "b", keywords: ["b"], next: "missing" }] }, c: { lines: ["dead"] } },
    };
    const errors = validateStory(bad).join("\n");
    expect(errors).toMatch(/start "nope"/);
    expect(errors).toMatch(/missing "missing"/);
    expect(errors).toMatch(/"c" is a dead end/);
  });
});

describe("matching (S3)", () => {
  it("stems plurals and -ing, ignores case and punctuation", () => {
    expect(stem("Trees")).toBe("tree");
    expect(stem("singing")).toBe("sing");
    const choices = story.scenes["meadow"]!.choices!;
    expect(matchChoice("The FOREST!", choices)?.next).toBe("forest");
    expect(matchChoice("go swimming in the water", choices)?.next).toBe("river");
    expect(matchChoice("I like pancakes", choices)).toBeNull();
  });
});

describe("content source (S2, S4)", () => {
  it("reads lines, asks the prompt with a pause, then takes the first choice", async () => {
    const src = new StoryContentSource(story);
    const meadow = story.scenes["meadow"]!;
    for (const l of meadow.lines) expect(await src.next()).toEqual({ text: l });
    expect(await src.next()).toEqual({ text: meadow.prompt, pauseMs: PROMPT_PAUSE_MS });
    expect(await src.next()).toEqual({ text: story.scenes["forest"]!.lines[0] });
  });

  it("stops after an ending and resumes at the interrupted line", async () => {
    const src = new StoryContentSource(story);
    src.jump("owl");
    await src.next();
    await src.next();
    const again = new StoryContentSource(story);
    await again.seek(JSON.parse(JSON.stringify(src.snapshot())));
    expect(await again.next()).toEqual({ text: story.scenes["owl"]!.lines[1] });
    await again.next();
    expect(await again.next()).toBeNull();
    await again.seek({ scene: "not-a-scene", line: 3 });
    expect(again.snapshot()).toEqual({ scene: story.start, line: 0 });
  });
});

describe("drill (S3, S5)", () => {
  it("jumps on a match, restarts on 'again', stays gentle otherwise; never review items", async () => {
    const src = new StoryContentSource(story);
    await src.next();
    const d = new StoryDrillHandler(src);
    const miss = await d.handle("banana");
    expect(miss.contentChanged).toBeUndefined();
    expect(miss.responseText).not.toMatch(/wrong|no\b/i);
    const hit = await d.handle("let's go to the river");
    expect(hit).toEqual({ responseText: "Ooh, the river!", contentChanged: true });
    expect(src.snapshot()).toEqual({ scene: "river", line: 0 });
    await src.next();
    const again = await d.handle("again please");
    expect(again.contentChanged).toBe(true);
    expect(src.snapshot()).toEqual({ scene: "river", line: 0 });
    for (const r of [miss, hit, again]) expect(r.reviewItems).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Privacy end to end (S5): run the real skeleton with the storybook adapter.
// ---------------------------------------------------------------------------

function memoryStorage(): Storage & { dump(): string } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    dump: () => JSON.stringify([...m.entries()]),
  };
}

function recogniser(transcript: string): ISpeechRecognition {
  const rec = new EventTarget() as ISpeechRecognition;
  Object.assign(rec, {
    lang: "en-US", interimResults: false, maxAlternatives: 1,
    start() {
      setTimeout(() => {
        const ev = Object.assign(new Event("result"), {
          resultIndex: 0,
          results: { length: 1, item: () => ({ isFinal: true, item: () => ({ transcript, confidence: 1 }) }) },
        });
        rec.dispatchEvent(ev);
        rec.dispatchEvent(new Event("end"));
      }, 0);
    },
    stop() {}, abort() {},
  });
  return rec;
}

const ticks = (n: number) => new Promise<void>((r) => { let i = 0; const t = () => (++i >= n ? r() : setTimeout(t, 0)); setTimeout(t, 0); });

describe("privacy end to end (S5)", () => {
  it("nothing the child says reaches storage; the story still branches", async () => {
    const node = { connect() {} };
    const ctx = {
      state: "running", destination: node,
      decodeAudioData: async () => ({}) as AudioBuffer, createBufferSource: () => { throw new Error("no audio"); },
      createAnalyser: () => ({ fftSize: 2048, frequencyBinCount: 1024, getByteTimeDomainData: (a: Uint8Array) => a.fill(128), connect() {} }),
      createMediaStreamSource: () => node, resume: async () => {}, close: async () => {},
    };
    const session = memoryStorage();
    const review = memoryStorage();
    const bus = new EventTarget();
    const spoken: string[] = [];
    let release = () => {};
    const speak = async (t: string) => {
      spoken.push(t);
      if (spoken.length === 1) await new Promise<void>((r) => { release = r; });
    };
    const src = new StoryContentSource(story);
    const c = createSkeleton({
      adapter: { content: src, drill: new StoryDrillHandler(src) },
      audioContext: ctx as never, audioDestination: node as never, vadAudioContext: ctx as never,
      getUserMedia: async () => ({ getTracks: () => [] }),
      speechRecognitionFactory: () => recogniser("MARKERWORD wants the river"),
      speak, sessionStorage: session, reviewStorage: review, eventBus: bus,
    });
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    release();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await ticks(30);
    c.dispose();

    expect(spoken).toContain("Ooh, the river!");
    expect(spoken).toContain(story.scenes["river"]!.lines[0]);
    expect(session.dump()).not.toMatch(/MARKERWORD/i);
    expect(review.dump()).not.toMatch(/MARKERWORD/i);
    expect(review.length).toBe(0);
  });

  it("no storybook module makes network calls", async () => {
    // node:* imported by name so the browser-only tsconfig needs no @types/node.
    const FS: string = "node:fs";
    const URLMOD: string = "node:url";
    const fs = (await import(FS)) as { readdirSync(d: string): string[]; readFileSync(f: string, e: "utf8"): string };
    const { fileURLToPath } = (await import(URLMOD)) as { fileURLToPath(u: URL): string };
    const dir = fileURLToPath(new URL("..", import.meta.url));
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const code = fs.readFileSync(dir + f, "utf8");
      expect(code, f).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/);
    }
  });
});

// ---------------------------------------------------------------------------
// D18: a run writes nothing beyond the story position under the skeleton's own key.
// ---------------------------------------------------------------------------

describe("storage keys after a run (D18)", () => {
  it("only the skeleton's session key is written, holding state and story position; no other key appears", async () => {
    const node = { connect() {} };
    const ctx = {
      state: "running", destination: node,
      decodeAudioData: async () => ({}) as AudioBuffer, createBufferSource: () => { throw new Error("no audio"); },
      createAnalyser: () => ({ fftSize: 2048, frequencyBinCount: 1024, getByteTimeDomainData: (a: Uint8Array) => a.fill(128), connect() {} }),
      createMediaStreamSource: () => node, resume: async () => {}, close: async () => {},
    };
    // Record every key ever written, even if it is removed again later.
    const written: string[] = [];
    const track = (s: Storage): Storage => {
      const set = s.setItem.bind(s);
      s.setItem = (k, v) => { written.push(k); set(k, v); };
      return s;
    };
    const session = track(memoryStorage());
    const review = track(memoryStorage());
    const keysBefore = [session.length, review.length];

    const bus = new EventTarget();
    const spoken: string[] = [];
    let release = () => {};
    const speak = async (t: string) => {
      spoken.push(t);
      if (spoken.length === 1) await new Promise<void>((r) => { release = r; });
    };
    const src = new StoryContentSource(story);
    const c = createSkeleton({
      adapter: { content: src, drill: new StoryDrillHandler(src) },
      audioContext: ctx as never, audioDestination: node as never, vadAudioContext: ctx as never,
      getUserMedia: async () => ({ getTracks: () => [] }),
      speechRecognitionFactory: () => recogniser("let's go to the river"),
      speak, sessionStorage: session, reviewStorage: review, eventBus: bus,
    });
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    release();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await ticks(30);
    c.dispose();

    expect(keysBefore).toEqual([0, 0]);
    expect(spoken).toContain("Ooh, the river!"); // the run really branched
    // Nothing but the skeleton's session key was written to either storage.
    expect(new Set(written)).toEqual(new Set(["skeleton:session"]));
    expect(review.length).toBe(0);
    expect(session.length).toBe(1);
    // ... and its value holds only the state and the story position (scene id + line), no text.
    const saved = JSON.parse(session.getItem("skeleton:session")!) as { state: string; position: Record<string, unknown> };
    expect(Object.keys(saved).sort()).toEqual(["position", "state"]);
    expect(Object.keys(saved.position).sort()).toEqual(["line", "scene"]);
  });
});
