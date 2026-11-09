/** Radio mode helpers (D10) and document loading (D12): sleep timer with fade-out, file → notes text. Pure, no DOM. */
import { docxToText } from "./docx.js";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Extracted text beyond this is cut, with a visible note. */
export const MAX_NOTES_CHARS = 50_000;

/** Minimal File surface, so tests need no DOM. */
export interface TextFileLike {
  name: string;
  size: number;
  text(): Promise<string>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}

export type LoadedNotes = { ok: true; text: string; note?: string } | { ok: false; error: string };

const defaultPdf = async (buf: ArrayBuffer): Promise<string> => (await import("./pdf.js")).pdfToText(buf);

/**
 * Accept .txt, .md, .pdf, .docx up to 10 MB and return their text. Extraction happens in the browser;
 * the file never leaves the device. `extractPdf` is injectable for tests.
 */
export async function loadNotesFile(
  file: TextFileLike,
  extractPdf: (buf: ArrayBuffer) => Promise<string> = defaultPdf,
): Promise<LoadedNotes> {
  const ext = /\.(txt|md|pdf|docx)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (ext == null) return { ok: false, error: "Please choose a .txt, .md, .pdf or .docx file." };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: "That file is over 10 MB." };
  try {
    const bin = async (): Promise<ArrayBuffer> => {
      if (file.arrayBuffer == null) throw new Error("no binary access");
      return file.arrayBuffer();
    };
    const raw = ext === "pdf" ? await extractPdf(await bin()) : ext === "docx" ? await docxToText(await bin()) : await file.text();
    if (raw.trim().length === 0) {
      return { ok: false, error: "No text found in that file. A scanned or image-only document has none to read." };
    }
    if (raw.length > MAX_NOTES_CHARS) {
      return { ok: true, text: raw.slice(0, MAX_NOTES_CHARS), note: `That file is long: first ${MAX_NOTES_CHARS} characters used.` };
    }
    return { ok: true, text: raw };
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name;
    return { ok: false, error: name === "PasswordException" ? "That PDF is password protected." : "Could not read that file." };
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
