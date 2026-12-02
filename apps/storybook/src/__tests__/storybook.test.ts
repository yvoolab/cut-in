import { describe, it, expect, vi, afterEach } from "vitest";
import { createSkeleton, type ISpeechRecognition } from "../../../../skeleton/src/index.js";
import { validateStory, type Story } from "../story.js";
import { SAMPLE_STORIES } from "../stories.js";
import { matchChoice, stem } from "../match.js";
import { StoryContentSource, PROMPT_PAUSE_MS } from "../content.js";
import { StoryDrillHandler, IMPROVISE_TIMEOUT_MS, type FetchLike } from "../drill.js";
import { cleanReply } from "../reply.js";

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
    // S9: the ending has more than 3 lines; read the rest of the scene, then it stops.
    for (const l of story.scenes["owl"]!.lines.slice(2)) expect(await again.next()).toEqual({ text: l });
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
// S8: improvisation (parent opt-in). The call is injected, so no real network.
// ---------------------------------------------------------------------------

const GENTLE_LINES = ["Hmm, let's listen and see!", "Ooh, I wonder. Let's keep going!", "What a good idea. Let's see what happens!"];

type Call = { input: string; init: Parameters<FetchLike>[1] };
function stubPost(respond: (call: Call) => ReturnType<FetchLike>): { post: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const post: FetchLike = (input, init) => {
    calls.push({ input, init });
    return respond({ input, init });
  };
  return { post, calls };
}
const ok = (text: unknown) => async () => ({ status: 200, json: async () => ({ text }) });

describe("improvise (S8)", () => {
  afterEach(() => vi.useRealTimers());

  it("off: a miss never calls the network, even when a fetch is wired", async () => {
    const { post, calls } = stubPost(ok("should not be used"));
    const src = new StoryContentSource(story);
    const d = new StoryDrillHandler(src, post, () => false);
    const r = await d.handle("banana");
    expect(calls).toHaveLength(0);
    expect(GENTLE_LINES).toContain(r.responseText);
    expect(r.contentChanged).toBeUndefined();
  });

  it("on + a choice matched: no call, jumps as before", async () => {
    const { post, calls } = stubPost(ok("should not be used"));
    const src = new StoryContentSource(story);
    const d = new StoryDrillHandler(src, post, () => true);
    const hit = await d.handle("let's go to the river");
    expect(hit).toEqual({ responseText: "Ooh, the river!", contentChanged: true });
    expect(src.snapshot()).toEqual({ scene: "river", line: 0 });
    const again = await d.handle("again");
    expect(again.contentChanged).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("on + no match: one call in mode story with the scene context; the reply is spoken and the story is not moved", async () => {
    const { post, calls } = stubPost(ok("What a funny idea! Let's see what the owl says."));
    const src = new StoryContentSource(story);
    await src.next();
    const before = src.snapshot();
    const d = new StoryDrillHandler(src, post, () => true);
    const r = await d.handle("a purple banana");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.input).toBe("/api/coach");
    expect(calls[0]!.init.method).toBe("POST");
    const body = JSON.parse(calls[0]!.init.body) as { mode: string; utterance: string; context: string; lang: string };
    expect(Object.keys(body).sort()).toEqual(["context", "lang", "mode", "utterance"]);
    expect(body.mode).toBe("story");
    expect(body.lang).toBe("en");
    expect(body.utterance).toBe("a purple banana");
    const meadow = story.scenes["meadow"]!;
    expect(body.context).toContain(story.title);
    expect(body.context).toContain(meadow.lines[0]!);
    expect(body.context).toContain(meadow.prompt!);
    expect(body.context.length).toBeLessThanOrEqual(2000);
    expect(r.responseText).toBe("What a funny idea! Let's see what the owl says.");
    expect(r.contentChanged).not.toBe(true);
    expect(r.reviewItems).toBeUndefined();
    expect(src.snapshot()).toEqual(before);
  });

  it("caps the context at 2000 characters", async () => {
    const long: Story = { id: "l", title: "Long", start: "a", scenes: { a: { lines: ["word ".repeat(1000)], end: true } } };
    const { post, calls } = stubPost(ok("Nice!"));
    const d = new StoryDrillHandler(new StoryContentSource(long), post, () => true);
    await d.handle("hello there");
    expect(JSON.parse(calls[0]!.init.body).context.length).toBe(2000);
  });

  it("network error, non-200, empty reply and bad body fall back to the gentle line", async () => {
    const cases: Array<() => ReturnType<FetchLike>> = [
      async () => { throw new Error("network down"); },
      async () => ({ status: 503, json: async () => ({ text: "should not be used" }) }),
      async () => ({ status: 200, json: async () => ({ text: "   " }) }),
      async () => ({ status: 200, json: async () => ({}) }),
      async () => ({ status: 200, json: async () => { throw new Error("not json"); } }),
    ];
    for (const respond of cases) {
      const { post, calls } = stubPost(respond);
      const d = new StoryDrillHandler(new StoryContentSource(story), post, () => true);
      const r = await d.handle("banana");
      expect(calls).toHaveLength(1);
      expect(GENTLE_LINES).toContain(r.responseText);
      expect(r.contentChanged).toBeUndefined();
    }
  });

  it("no answer within 8 s: aborts and falls back to the gentle line", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const { post } = stubPost(({ init }) => {
      signal = init.signal;
      return new Promise(() => {}); // never answers, ignores the signal
    });
    const d = new StoryDrillHandler(new StoryContentSource(story), post, () => true);
    let result: string | undefined;
    const pending = d.handle("banana").then((r) => { result = r.responseText; });
    await vi.advanceTimersByTimeAsync(IMPROVISE_TIMEOUT_MS - 1);
    expect(result).toBeUndefined();
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(IMPROVISE_TIMEOUT_MS).toBe(8000);
    expect(signal?.aborted).toBe(true);
    expect(GENTLE_LINES).toContain(result);
  });

  it("a long reply is trimmed to 2 sentences and 240 characters, as plain text", async () => {
    const { post } = stubPost(ok("**Oh** my! That is <b>lovely</b>. A third sentence. A fourth one."));
    const d = new StoryDrillHandler(new StoryContentSource(story), post, () => true);
    expect((await d.handle("banana")).responseText).toBe("Oh my! That is lovely.");

    const huge = ok(`${"word ".repeat(100)}end.`);
    const r = await new StoryDrillHandler(new StoryContentSource(story), stubPost(huge).post, () => true).handle("banana");
    expect(r.responseText.length).toBeLessThanOrEqual(240);
    expect(r.responseText.length).toBeGreaterThan(200);
  });

  it("cleanReply rules", () => {
    expect(cleanReply("One. Two! Three?")).toBe("One. Two!");
    expect(cleanReply("No end punctuation")).toBe("No end punctuation");
    expect(cleanReply("# Title\n\n- item see https://x.example/a now")).toBe("Title - item see now");
    expect(cleanReply("a".repeat(500)).length).toBeLessThanOrEqual(240);
    expect(cleanReply(`${"ab ".repeat(200)}`).length).toBeLessThanOrEqual(240);
    expect(cleanReply("")).toBe("");
    expect(cleanReply(" \n ")).toBe("");
    expect(cleanReply(undefined)).toBe("");
    expect(cleanReply(42)).toBe("");
  });
});

// ---------------------------------------------------------------------------
// S9: story rhythm. Long stretches between questions; replies never ask.
// ---------------------------------------------------------------------------

describe("story rhythm (S9)", () => {
  it("every scene of every sample story has at least 5 lines", () => {
    for (const s of SAMPLE_STORIES) {
      for (const [id, scene] of Object.entries(s.scenes)) {
        expect(scene.lines.length, `${s.id}/${id}`).toBeGreaterThanOrEqual(5);
      }
    }
  });

  it("no path from start to an ending asks more than 2 questions", () => {
    for (const s of SAMPLE_STORIES) {
      let paths = 0;
      const walk = (id: string, asked: number, seen: string[]): void => {
        const scene = s.scenes[id]!;
        const choices = scene.choices ?? [];
        // A scene with choices asks its prompt once; the first choice is the default if nobody answers.
        const total = asked + (choices.length > 0 ? 1 : 0);
        expect(total, `${s.id}: ${[...seen, id].join(" > ")}`).toBeLessThanOrEqual(2);
        if (choices.length === 0) { paths++; return; }
        for (const c of choices) {
          expect(seen.includes(c.next), `${s.id}: loop at ${c.next}`).toBe(false);
          walk(c.next, total, [...seen, id]);
        }
      };
      walk(s.start, 0, []);
      expect(paths).toBeGreaterThanOrEqual(2);
    }
  });

  it("keeps the opening lines first and the meadow's lead-in line last", () => {
    const meadow = story.scenes["meadow"]!;
    expect(meadow.lines[0]).toBe("Once upon a time, a little fox named Pip found a paper lantern in the tall grass.");
    expect(meadow.lines[1]).toBe("The lantern glowed orange, and it whispered: I want to go home, but I forgot the way.");
    expect(meadow.lines[meadow.lines.length - 1]).toBe(
      "Pip looked around. On one side was a dark, deep forest. On the other side was a sparkly river.",
    );
    expect(story.scenes["forest"]!.lines[0]).toBe("Pip tiptoed into the forest. Crunch, crunch went the leaves.");
  });

  it("cleanReply drops question sentences before the limits", () => {
    expect(cleanReply("Oh! Really? What a day. Nice.")).toBe("Oh! What a day.");
    expect(cleanReply("Do you like it? I do. It is fun. So fun.")).toBe("I do. It is fun.");
    expect(cleanReply("What a lovely idea! Shall we see?")).toBe("What a lovely idea!");
    expect(cleanReply('She said "who is there?" Then she smiled.')).toBe("Then she smiled.");
  });

  it("cleanReply returns '' when only questions are left, and never ends with '?'", () => {
    expect(cleanReply("Who is there?")).toBe("");
    expect(cleanReply("Who? What? Why?")).toBe("");
    expect(cleanReply("Really?!")).not.toMatch(/\?$/);
    for (const raw of ["Hi? Ok.", "Hi there. What now?", "A? B? C. D? E.", "What?? Yes!", `${"Is it? ".repeat(60)}Fine.`]) {
      expect(cleanReply(raw)).not.toMatch(/\?["')]*$/);
    }
  });

  it("a reply that is only questions falls back to the gentle line", async () => {
    const { post, calls } = stubPost(ok("Who is that? Where did it go?"));
    const d = new StoryDrillHandler(new StoryContentSource(story), post, () => true);
    const r = await d.handle("banana");
    expect(calls).toHaveLength(1);
    expect(GENTLE_LINES).toContain(r.responseText);
    expect(r.contentChanged).toBeUndefined();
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

  it("no storybook module makes network calls of its own (the only call is the injected one in drill.ts)", async () => {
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

  it("with improvisation on, the utterance is sent but never stored (S8)", async () => {
    const node = { connect() {} };
    const ctx = {
      state: "running", destination: node,
      decodeAudioData: async () => ({}) as AudioBuffer, createBufferSource: () => { throw new Error("no audio"); },
      createAnalyser: () => ({ fftSize: 2048, frequencyBinCount: 1024, getByteTimeDomainData: (a: Uint8Array) => a.fill(128), connect() {} }),
      createMediaStreamSource: () => node, resume: async () => {}, close: async () => {},
    };
    const written: Array<[string, string]> = [];
    const track = (s: Storage): Storage => {
      const set = s.setItem.bind(s);
      s.setItem = (k, v) => { written.push([k, v]); set(k, v); };
      return s;
    };
    const session = track(memoryStorage());
    const review = track(memoryStorage());
    const bus = new EventTarget();
    const spoken: string[] = [];
    let release = () => {};
    const speak = async (t: string) => {
      spoken.push(t);
      if (spoken.length === 1) await new Promise<void>((r) => { release = r; });
    };
    const { post, calls } = stubPost(ok("What a MARKERREPLY idea!"));
    const src = new StoryContentSource(story);
    const c = createSkeleton({
      adapter: { content: src, drill: new StoryDrillHandler(src, post, () => true) },
      audioContext: ctx as never, audioDestination: node as never, vadAudioContext: ctx as never,
      getUserMedia: async () => ({ getTracks: () => [] }),
      speechRecognitionFactory: () => recogniser("MARKERWORD purple banana"),
      speak, sessionStorage: session, reviewStorage: review, eventBus: bus,
    });
    await c.start();
    bus.dispatchEvent(new CustomEvent("speechstart"));
    release();
    bus.dispatchEvent(new CustomEvent("speechend"));
    await ticks(30);
    c.dispose();

    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.init.body).utterance).toMatch(/MARKERWORD/);
    expect(spoken).toContain("What a MARKERREPLY idea!");
    expect(new Set(written.map(([k]) => k))).toEqual(new Set(["skeleton:session"]));
    for (const [, v] of written) expect(v).not.toMatch(/MARKERWORD|MARKERREPLY/i);
    expect(review.length).toBe(0);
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
