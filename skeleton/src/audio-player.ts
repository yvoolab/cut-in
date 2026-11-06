/**
 * audio-player.ts — streams audio chunks from a ContentSource via the Web
 * Audio API.  All browser types are hidden behind injectable interfaces so
 * the module can be exercised in Node tests with stubs.
 * T5 (R1)
 *
 * Events fired on the provided EventTarget:
 *   "chunk-ended"  — a chunk finished playing; orchestrator loads the next one.
 *   "player-error" — an unrecoverable error occurred (detail: Error).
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
}

// ---------------------------------------------------------------------------
// AudioPlayer
// ---------------------------------------------------------------------------

export class AudioPlayer {
  private readonly _ctx: IAudioContext;
  private readonly _dest: IAudioNode;
  private readonly _events: EventTarget;

  private _source: ContentSource | null = null;
  private _currentNode: IAudioBufferSourceNode | null = null;
  private _paused = false;
  private _disposed = false;

  constructor(options: AudioPlayerOptions) {
    this._ctx = options.audioContext;
    this._dest = options.destination;
    this._events = options.eventTarget;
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
    this._paused = false;
    await this._playNext();
  }

  /**
   * Resume after a pause (no seek — continues from next chunk).
   */
  async resume(): Promise<void> {
    this._assertNotDisposed();
    if (!this._paused) return;
    this._paused = false;
    if (this._ctx.state === "suspended") {
      await this._ctx.resume();
    }
    await this._playNext();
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

    let chunk: AudioChunk | null;
    try {
      chunk = await this._source.next();
    } catch (err) {
      this._emitError(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    if (chunk == null) {
      // Source exhausted — nothing more to play.
      return;
    }

    let buffer: AudioBuffer;
    try {
      buffer = await this._resolveChunk(chunk);
    } catch (err) {
      this._emitError(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    if (this._paused || this._disposed) return;

    const node = this._ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(this._dest);

    const onEnded = (): void => {
      node.removeEventListener("ended", onEnded);
      if (!this._paused && !this._disposed) {
        this._events.dispatchEvent(new CustomEvent("chunk-ended"));
      }
    };
    node.addEventListener("ended", onEnded);

    this._currentNode = node;
    node.start(0);
  }

  private async _resolveChunk(chunk: AudioChunk): Promise<AudioBuffer> {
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
