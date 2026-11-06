/**
 * session-store.ts — persists and restores the state-machine snapshot
 * plus playback position to localStorage.
 * T10 (R4)
 *
 * Key: "skeleton:session"
 * Value: JSON-serialised Snapshot = { state: AppState; position: unknown }
 */

import type { AppState } from "./types.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Snapshot {
  /** The current AppState at the time of save. */
  state: AppState;
  /**
   * Opaque, JSON-serialisable position token returned by ContentSource.snapshot().
   * The skeleton passes this back to ContentSource.seek() on restore.
   */
  position: unknown;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STORAGE_KEY = "skeleton:session";

// ---------------------------------------------------------------------------
// SessionStore class
// ---------------------------------------------------------------------------

export class SessionStore {
  private readonly _storage: Storage;

  /**
   * @param storage - Defaults to globalThis.localStorage. Accepts any Storage
   *   implementation (e.g. an in-memory stub for tests).
   */
  constructor(storage?: Storage) {
    this._storage = storage ?? (globalThis as unknown as { localStorage: Storage }).localStorage;
  }

  /**
   * Serialise and persist the snapshot.
   */
  save(snapshot: Snapshot): void {
    this._storage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  }

  /**
   * Restore the previously saved snapshot, or return null if nothing was saved
   * or the stored value cannot be parsed.
   */
  restore(): Snapshot | null {
    const raw = this._storage.getItem(STORAGE_KEY);
    if (raw == null) return null;
    try {
      const parsed = JSON.parse(raw) as Snapshot;
      // Minimal validation: state must be a non-empty string.
      if (typeof parsed.state !== "string" || parsed.state.length === 0) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  /**
   * Remove the saved snapshot (e.g. after a completed session).
   */
  clear(): void {
    this._storage.removeItem(STORAGE_KEY);
  }
}
