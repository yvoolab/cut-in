/**
 * asr.ts — Automatic Speech Recognition wrapper.
 * T7 (R2, R6)
 *
 * Primary path:  Web Speech API (SpeechRecognition / webkitSpeechRecognition).
 * Fallback path: POST to `${baseUrl}/api/asr` with audio data as JSON.
 *
 * Transcripts are held in memory only — never written to storage (kids privacy).
 *
 * All browser types are hidden behind injectable interfaces so the module
 * runs in Node tests with stubs.
 */

import type {
  SpeechRecognitionFactory,
  ISpeechRecognition,
  ISpeechRecognitionEvent,
} from "./types.js";

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface ASROptions {
  /**
   * Factory that creates a SpeechRecognition instance.
   * Pass null to skip the Web Speech path and go straight to the fallback.
   * Production: `() => new (window.SpeechRecognition ?? window.webkitSpeechRecognition)()`
   */
  speechRecognitionFactory: SpeechRecognitionFactory | null;

  /**
   * Base URL for the fallback ASR endpoint (e.g. "https://example.com").
   * If omitted, the fallback path is disabled.
   */
  fallbackBaseUrl?: string;

  /**
   * BCP-47 language tag passed to SpeechRecognition.lang.  Default: "en-US".
   */
  lang?: string;

  /**
   * Fetch implementation injected for testability.  Default: globalThis.fetch.
   */
  fetch?: typeof fetch;
}

// ---------------------------------------------------------------------------
// ASR
// ---------------------------------------------------------------------------

/**
 * The raw audio data passed to the fallback endpoint.
 * In production the VAD supplies Float32Array frames; here we accept any
 * opaque value and JSON-encode it (the server defines the exact schema).
 */
export type AudioFrames = Float32Array | Uint8Array | number[] | null;

export class ASR {
  private readonly _factory: SpeechRecognitionFactory | null;
  private readonly _fallbackUrl: string | null;
  private readonly _lang: string;
  private readonly _fetch: typeof fetch;

  /** Recognition instance kept alive between calls for reuse. */
  private _recognition: ISpeechRecognition | null = null;

  constructor(options: ASROptions) {
    this._factory = options.speechRecognitionFactory;
    this._fallbackUrl = options.fallbackBaseUrl != null
      ? `${options.fallbackBaseUrl}/api/asr`
      : null;
    this._lang = options.lang ?? "en-US";
    this._fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Transcribe the most recent speech segment.
   *
   * @param frames - Optional raw audio frames to send to the fallback endpoint.
   *   Ignored when the Web Speech API is used.
   * @returns Resolved transcript string (may be empty).
   */
  async transcribe(frames?: AudioFrames): Promise<string> {
    if (this._factory != null) {
      try {
        return await this._transcribeWebSpeech();
      } catch {
        // Web Speech failed — fall through to server fallback.
      }
    }

    if (this._fallbackUrl != null) {
      return this._transcribeFallback(frames ?? null);
    }

    return "";
  }

  /**
   * Abort any in-flight recognition.
   */
  abort(): void {
    this._recognition?.abort();
    this._recognition = null;
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private _transcribeWebSpeech(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (this._factory == null) {
        reject(new Error("No SpeechRecognition factory"));
        return;
      }

      const rec = this._factory();
      this._recognition = rec;
      rec.lang = this._lang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;

      let finalTranscript = "";

      rec.addEventListener("result", (raw: Event) => {
        const event = raw as ISpeechRecognitionEvent;
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const resultList = event.results.item(i);
          if (resultList.isFinal) {
            const alt = resultList.item(0);
            finalTranscript += alt.transcript;
          }
        }
      });

      rec.addEventListener("end", () => {
        this._recognition = null;
        resolve(finalTranscript.trim());
      });

      rec.addEventListener("error", (raw: Event) => {
        this._recognition = null;
        // Cast to access error detail — Web Speech API error event has .error
        const errorEvent = raw as Event & { error?: string };
        reject(new Error(`SpeechRecognition error: ${errorEvent.error ?? "unknown"}`));
      });

      rec.start();
    });
  }

  private async _transcribeFallback(frames: AudioFrames): Promise<string> {
    if (this._fallbackUrl == null) return "";

    // Convert typed arrays to plain arrays for JSON serialisation.
    const audioData =
      frames instanceof Float32Array || frames instanceof Uint8Array
        ? Array.from(frames)
        : frames;

    const response = await this._fetch(this._fallbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audio: audioData, lang: this._lang }),
    });

    if (!response.ok) {
      throw new Error(`ASR fallback HTTP ${response.status}`);
    }

    const json = (await response.json()) as { transcript?: string };
    return (json.transcript ?? "").trim();
  }
}
