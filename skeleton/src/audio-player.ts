/**
 * audio-player.ts — streams audio chunks from a ContentSource via the Web
 * Audio API.  All browser types are hidden behind injectable interfaces so
 * the module can be exercised in Node tests with stubs.
 * T5 (R1)
 *
 * Events fired on the provided EventTarget:
 *   "chunk-ended"   — a chunk finished playing; orchestrator loads the next one.
 *   "content-ended" — the source has no more chunks (drill-down D8).
 *   "player-error"  — an unrecoverable error occurred (detail: Error).
 */

import type {
  ContentSource,
  AudioChunk,
  IAudioContext,
  IAudioBufferSourceNode,
  IAudioNode,
} from "./types.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AudioPlayerOptions {
  /** Injected AudioContext (production: `new AudioContext()`). */
  audioContext: IAudioContext;
  /**
   * The audio destination node to connect sources to.
   * Production: `audioContext.destination`.
   * Tests: a stub IAudioNode.
   */
  destination: IAudioNode;
  /** EventTarget on which player fires "chunk-ended" and "player-error". */
  eventTarget: EventTarget;
  /** Reads a TextChunk aloud (production: speechSynthesis wrapper). */
  speakText?: (text: string) => Promise<void>;
  /** Stops any TTS in progress (production: `speechSynthesis.cancel()`). */
  cancelSpeech?: () => void;
}

// ---------------------------------------------------------------------------
// AudioPlayer
// ---------------------------------------------------------------------------

export class AudioPlayer {
  private readonly _ctx: IAudioContext;
  private readonly _dest: IAudioNode;
  private readonly _events: EventTarget;
  private readonly _speakText: ((text: string) => Promise<void>) | undefined;
  private readonly _cancelSpeech: (() => void) | undefined;

  private _source: ContentSource | null = null;
  private _currentNode: IAudioBufferSourceNode | null = null;
  private _paused = false;
  private _disposed = false;
  /** Chunk currently playing; replayed on resume if it was interrupted. */
  private _current: AudioChunk | null = null;
  /** Bumped on every start/stop so stale "ended" callbacks are ignored. */
  private _token = 0;

  constructor(options: AudioPlayerOptions) {
    this._ctx = options.audioContext;
    this._dest = options.destination;
    this._events = options.eventTarget;
    this._speakText = options.speakText;
    this._cancelSpeech = options.cancelSpeech;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Attach a ContentSource and start playing the first chunk.
   */
  async play(source: ContentSource): Promise<void> {
    this._assertNotDisposed();
    this._source = source;
    this._current = null;
    this._paused = false;
    await this._playNext();
  }

  /**
   * Pause playback. If a node is currently playing it is stopped
   * immediately; the position is preserved in the ContentSource.
   */
  pause(): void {
    if (this._disposed || this._paused) return;
    this._paused = true;
    this._stopCurrentNode();
  }

  /**
   * Resume from the position recorded in the ContentSource.
   */
  async seek(position: unknown): Promise<void> {
    this._assertNotDisposed();
    if (this._source == null) return;
    this._stopCurrentNode();
    await this._source.seek(position);
    this._current = null;
    this._paused = false;
    await this._playNext();
  }

  /**
   * Resume after a pause (replays the interrupted chunk), or advance to the
   * next chunk after one ended. No-op while a chunk is still playing.
   */
  async resume(): Promise<void> {
    this._assertNotDisposed();
    if (!this._paused && this._current != null) return;
    this._paused = false;
    if (this._ctx.state === "suspended") {
      await this._ctx.resume();
    }
    await this._playNext();
  }

  /** Forget the interrupted chunk so resume() moves on to the next one. */
  dropCurrent(): void {
    this._current = null;
  }

  /**
   * Stop everything and release resources.
   */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    this._stopCurrentNode();
    void this._ctx.close().catch(() => {/* ignore */});
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private async _playNext(): Promise<void> {
    if (this._paused || this._disposed || this._source == null) return;

    let chunk: AudioChunk | null = this._current;
    try {
      chunk ??= await this._source.next();
    } catch (err) {
      this._emitError(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    if (chunk == null) {
      // Source exhausted — nothing more to play. Tell the orchestrator
      // (drill-down D8: session review at the end of the pack).
      if (!this._paused && !this._disposed) {
        this._events.dispatchEvent(new CustomEvent("content-ended"));
      }
      return;
    }
    this._current = chunk;
    const token = ++this._token;

    if (typeof chunk === "object" && "text" in chunk) {
      // Don't block the caller on TTS (start() must return while speaking).
      const pauseMs = chunk.pauseMs ?? 0;
      void (this._speakText?.(chunk.text) ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => (pauseMs > 0 && token === this._token ? new Promise((r) => setTimeout(r, pauseMs)) : undefined))
        .then(() => { if (token === this._token) this._chunkDone(); });
      return;
    }

    let buffer: AudioBuffer;
    try {
      buffer = await this._resolveChunk(chunk);
    } catch (err) {
      this._emitError(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    if (this._paused || this._disposed || token !== this._token) return;

    const node = this._ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(this._dest);

    const onEnded = (): void => {
      node.removeEventListener("ended", onEnded);
      if (token === this._token) this._chunkDone();
    };
    node.addEventListener("ended", onEnded);

    this._currentNode = node;
    node.start(0);
  }

  /** A chunk finished; an interrupted one (paused) is kept for replay. */
  private _chunkDone(): void {
    if (this._paused || this._disposed) return;
    this._current = null;
    this._events.dispatchEvent(new CustomEvent("chunk-ended"));
  }

  private async _resolveChunk(chunk: string | AudioBuffer): Promise<AudioBuffer> {
    if (typeof chunk !== "string") {
      // Already an AudioBuffer
      return chunk;
    }
    // URL — fetch and decode
    const response = await fetch(chunk);
    const arrayBuffer = await response.arrayBuffer();
    return this._ctx.decodeAudioData(arrayBuffer);
  }

  private _stopCurrentNode(): void {
    this._token++;
    this._cancelSpeech?.();
    if (this._currentNode == null) return;
    try {
      this._currentNode.stop(0);
    } catch {
      // Ignore "already stopped" errors
    }
    this._currentNode = null;
  }

  private _emitError(error: Error): void {
    this._events.dispatchEvent(new CustomEvent("player-error", { detail: error }));
  }

  private _assertNotDisposed(): void {
    if (this._disposed) {
      throw new Error("AudioPlayer has been disposed");
    }
  }
}
