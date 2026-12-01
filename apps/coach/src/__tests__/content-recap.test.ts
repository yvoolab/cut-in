import { describe, it, expect } from "vitest";
import { CoachContentSource } from "../content.js";
import { CoachDrillHandler } from "../drill.js";
import { SAMPLE_PACKS } from "../packs.js";

const pack = SAMPLE_PACKS.find((p) => p.mode === "revise")!;
const RECAP = 'Last time you asked about "what is an API?".';
const downFetch = (async () => new Response("", { status: 503 })) as typeof fetch;

/** Minimal in-memory Storage. */
function memStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => void m.delete(k),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
  } as Storage;
}

describe("recap segment (DD-T36)", () => {
  it("no recap when the getter is absent, returns null or returns an empty string", async () => {
    for (const src of [
      new CoachContentSource(pack),
      new CoachContentSource(pack, () => null),
      new CoachContentSource(pack, () => ""),
    ]) {
      expect(await src.next()).toEqual({ text: pack.segments[0]!.text });
    }
  });

  it("the recap comes first, then segment 0; the snapshot and card index are unchanged", async () => {
    const plain = new CoachContentSource(pack);
    await plain.next();
    const withRecap = new CoachContentSource(pack, () => RECAP);

    expect(await withRecap.next()).toEqual({ text: RECAP });
    expect(withRecap.snapshot()).toEqual({ segmentIndex: 0 });
    expect(withRecap.currentIndex()).toBe(0);

    expect(await withRecap.next()).toEqual({ text: pack.segments[0]!.text });
    expect(withRecap.snapshot()).toEqual(plain.snapshot());
    expect(withRecap.currentIndex()).toBe(plain.currentIndex());
  });

  it("currentSegment() during the recap has no facts and is not segment 0", async () => {
    const src = new CoachContentSource(pack, () => RECAP);
    await src.next();
    const seg = src.currentSegment();
    expect(seg?.text).toBe(RECAP);
    expect(seg?.facts).toBeUndefined();
    expect(seg).not.toBe(pack.segments[0]);

    await src.next();
    expect(src.currentSegment()).toBe(pack.segments[0]);
  });

  it("a numeric seek (resume) with a note plays the recap, then the resumed segment (D29)", async () => {
    const src = new CoachContentSource(pack, () => RECAP);
    await src.seek({ segmentIndex: 2 });
    expect(await src.next()).toEqual({ text: RECAP });
    expect(src.currentSegment()?.facts).toBeUndefined();
    expect(await src.next()).toEqual({ text: pack.segments[1]!.text });
    expect(src.snapshot()).toEqual({ segmentIndex: 2 });
  });

  it("a numeric seek (resume) without a note, or with an empty recap, starts at the resumed segment (D29)", async () => {
    for (const src of [
      new CoachContentSource(pack),
      new CoachContentSource(pack, () => null),
      new CoachContentSource(pack, () => ""),
    ]) {
      await src.seek({ segmentIndex: 2 });
      expect(await src.next()).toEqual({ text: pack.segments[1]!.text });
    }
  });

  it("the recap on resume is spoken once, also in Radio mode (D29)", async () => {
    const src = new CoachContentSource(pack, () => RECAP, () => true);
    await src.seek({ segmentIndex: 2 });
    expect(await src.next()).toEqual({ text: RECAP });
    expect(await src.next()).toEqual({ text: pack.segments[1]!.text });
    expect(await src.next()).toEqual({ text: pack.segments[2]!.text });
  });

  it("seek(null) replays the recap when Radio is off, not when Radio is on", async () => {
    let radio = false;
    const src = new CoachContentSource(pack, () => RECAP, () => radio);
    await src.next(); // recap
    await src.next(); // segment 0

    await src.seek(null);
    expect(await src.next()).toEqual({ text: RECAP });
    expect(await src.next()).toEqual({ text: pack.segments[0]!.text });

    radio = true;
    await src.seek(null);
    expect(await src.next()).toEqual({ text: pack.segments[0]!.text });
  });

  it("in Radio mode the recap is still spoken once at the start", async () => {
    const src = new CoachContentSource(pack, () => RECAP, () => true);
    expect(await src.next()).toEqual({ text: RECAP });
    expect(await src.next()).toEqual({ text: pack.segments[0]!.text });
  });
});

describe("recap wiring (DD-T37)", () => {
  /** Same wiring as main.ts: the source is built first, its recap getter reads the handler later. */
  function wire(storage: Storage) {
    const content: CoachContentSource = new CoachContentSource(pack, () => drill.recapNote());
    const drill: CoachDrillHandler = new CoachDrillHandler(content, downFetch, storage);
    return { content, drill };
  }

  it("recapNote() reflects a question added in the same session", async () => {
    const { content, drill } = wire(memStorage());
    expect(drill.recapNote()).toBeNull();
    await content.next(); // no recap yet: segment 0
    await drill.handle("what is an API?");
    expect(drill.recapNote()).toBe(RECAP);
  });

  it("a fresh start with a saved note plays the recap first", async () => {
    const storage = memStorage();
    const first = wire(storage);
    await first.content.next();
    await first.drill.handle("what is an API?");

    const second = wire(storage);
    expect(await second.content.next()).toEqual({ text: RECAP });
    expect(await second.content.next()).toEqual({ text: pack.segments[0]!.text });
  });

  it("a resume with a saved position and a saved note plays the recap, then the resumed segment (D29)", async () => {
    const storage = memStorage();
    const first = wire(storage);
    await first.content.next();
    await first.drill.handle("what is an API?");

    const second = wire(storage);
    await second.content.seek({ segmentIndex: 1 }); // what skeleton.start() does when a snapshot exists
    expect(await second.content.next()).toEqual({ text: RECAP });
    expect(await second.content.next()).toEqual({ text: pack.segments[0]!.text });
  });

  it("'new session' (seek(null)) recaps what was just added in this session", async () => {
    const { content, drill } = wire(memStorage());
    await content.next();
    await drill.handle("what is an API?");
    await content.seek(null);
    expect(await content.next()).toEqual({ text: RECAP });
  });

  it("clearing the namespaced storage (Reset) empties the note and the recap", async () => {
    const storage = memStorage();
    const first = wire(storage);
    await first.content.next();
    await first.drill.handle("what is an API?");

    storage.clear(); // what prefixed(...).clear() does in main.ts
    const second = wire(storage);
    expect(second.drill.recapNote()).toBeNull();
    expect(await second.content.next()).toEqual({ text: pack.segments[0]!.text });
  });
});
