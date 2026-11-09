/** Radio mode helpers (D10): sleep timer with fade-out, and notes file loading. Pure, no DOM. */

export const MAX_NOTES_BYTES = 200 * 1024;

/** Minimal File surface, so tests need no DOM. */
export interface TextFileLike {
  name: string;
  size: number;
  text(): Promise<string>;
}

export type LoadedNotes = { ok: true; text: string } | { ok: false; error: string };

/** Accept only .txt / .md up to 200 KB. The file never leaves the browser. */
export async function loadNotesFile(file: TextFileLike): Promise<LoadedNotes> {
  if (!/\.(txt|md)$/i.test(file.name)) return { ok: false, error: "Please choose a .txt or .md file." };
  if (file.size > MAX_NOTES_BYTES) return { ok: false, error: "That file is over 200 KB." };
  try {
    return { ok: true, text: await file.text() };
  } catch {
    return { ok: false, error: "Could not read that file." };
  }
}

export interface SleepDeps {
  /** Speech volume 0..1. */
  setVolume(v: number): void;
  /** Stop playback and listening. */
  stop(): void;
  fadeMs?: number;
}

/**
 * After `minutes` fade the volume to 0 over `fadeMs` (default 10 s) and stop.
 * `minutes` of 0 does nothing. Returns a cancel function (restores volume).
 */
export function startSleepTimer(minutes: number, deps: SleepDeps): () => void {
  if (!(minutes > 0)) return () => undefined;
  const fadeMs = deps.fadeMs ?? 10_000;
  const steps = 10;
  let fade: ReturnType<typeof setInterval> | null = null;
  const wait = setTimeout(() => {
    let i = 0;
    fade = setInterval(() => {
      i++;
      deps.setVolume(Math.max(0, 1 - i / steps));
      if (i >= steps) {
        if (fade != null) clearInterval(fade);
        fade = null;
        deps.stop();
        deps.setVolume(1);
      }
    }, fadeMs / steps);
  }, minutes * 60_000);
  return () => {
    clearTimeout(wait);
    if (fade != null) clearInterval(fade);
    fade = null;
    deps.setVolume(1);
  };
}
