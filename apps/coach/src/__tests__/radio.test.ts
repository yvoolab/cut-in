import { describe, it, expect, vi, afterEach } from "vitest";
import { loadNotesFile, startSleepTimer, MAX_UPLOAD_BYTES } from "../radio.js";

const file = (name: string, size: number, text = "hello") => ({ name, size, text: async () => text });

describe("loadNotesFile (DD-T23, DD-T26)", () => {
  it("accepts .txt and .md and returns the text", async () => {
    expect(await loadNotesFile(file("a.txt", 5, "Term: def"))).toEqual({ ok: true, text: "Term: def" });
    expect((await loadNotesFile(file("NOTES.MD", 5))).ok).toBe(true);
  });
  it("rejects other types", async () => {
    expect((await loadNotesFile(file("a.exe", 5))).ok).toBe(false);
    expect((await loadNotesFile(file("a.doc", 5))).ok).toBe(false);
    expect((await loadNotesFile(file("txt", 5))).ok).toBe(false);
  });
  it("rejects files over 10 MB but accepts exactly 10 MB", async () => {
    expect((await loadNotesFile(file("a.txt", MAX_UPLOAD_BYTES + 1))).ok).toBe(false);
    expect((await loadNotesFile(file("a.txt", MAX_UPLOAD_BYTES))).ok).toBe(true);
  });
  it("reports a read failure", async () => {
    const bad = { name: "a.txt", size: 1, text: async () => { throw new Error("x"); } };
    expect((await loadNotesFile(bad)).ok).toBe(false);
  });
});

describe("startSleepTimer (DD-T23)", () => {
  afterEach(() => vi.useRealTimers());

  it("fades over ~10 s after the delay, then stops once", () => {
    vi.useFakeTimers();
    const volumes: number[] = [];
    const stop = vi.fn();
    startSleepTimer(15, { setVolume: (v) => volumes.push(v), stop });

    vi.advanceTimersByTime(15 * 60_000 - 1);
    expect(volumes).toEqual([]);
    expect(stop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1 + 5_000);
    expect(volumes.length).toBe(5);
    expect(volumes[4]).toBeCloseTo(0.5);
    expect(stop).not.toHaveBeenCalled();

    vi.advanceTimersByTime(5_000);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(volumes[volumes.length - 1]).toBe(1); // restored for the next start
  });

  it("0 minutes does nothing; cancel prevents stopping", () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    startSleepTimer(0, { setVolume: () => undefined, stop });
    const cancel = startSleepTimer(30, { setVolume: () => undefined, stop });
    cancel();
    vi.advanceTimersByTime(2 * 3600_000);
    expect(stop).not.toHaveBeenCalled();
  });
});
