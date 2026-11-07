/** Pack → skeleton ContentSource (C3): one text chunk per segment. */
import type { ContentSource, TextChunk } from "../../../skeleton/src/index.js";
import type { Pack, Segment } from "./packs.js";

export interface CoachSnapshot { segmentIndex: number }

export class CoachContentSource implements ContentSource {
  /** Index of the next segment to hand out. */
  private index = 0;

  constructor(readonly pack: Pack) {}

  async next(): Promise<TextChunk | null> {
    const seg = this.pack.segments[this.index];
    if (seg == null) return null;
    this.index++;
    return { text: seg.text };
  }

  async seek(position: unknown): Promise<void> {
    const i = (position as CoachSnapshot | null)?.segmentIndex;
    // Resume at the segment that was playing (index points past it).
    this.index = typeof i === "number" ? Math.max(0, Math.min(i - 1, this.pack.segments.length)) : 0;
  }

  snapshot(): CoachSnapshot {
    return { segmentIndex: this.index };
  }

  /** Segment most recently handed out (the one playing or just played). */
  currentIndex(): number {
    return Math.max(0, this.index - 1);
  }

  currentSegment(): Segment | null {
    return this.pack.segments[this.currentIndex()] ?? null;
  }
}
