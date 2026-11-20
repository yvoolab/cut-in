/** Pack → skeleton ContentSource (C3): one text chunk per segment. */
import type { ContentSource, TextChunk } from "../../../skeleton/src/index.js";
import type { Pack, Segment } from "./packs.js";

export interface CoachSnapshot { segmentIndex: number }

/** C8: time the learner gets to start answering an interview question (Radio off). */
export const INTERVIEW_ANSWER_PAUSE_MS = 20000;

export class CoachContentSource implements ContentSource {
  /** Index of the next segment to hand out. */
  private index = 0;
  /** DD-T36: the recap chunk is still to be handed out (it does not count in `index`). */
  private recapPending: boolean;
  /** DD-T36: the recap chunk is the one that was handed out last (pseudo segment, no facts). */
  private recapSegment: Segment | null = null;

  /**
   * @param recap   optional getter for a spoken recap of the last session (null/"" = none). It is read
   *                when the recap is about to be handed out, not here, so the app can build the content
   *                source before the object the getter reads from.
   * @param isRadio optional; in Radio mode a loop (`seek(null)`) does not replay the recap.
   */
  constructor(
    readonly pack: Pack,
    private readonly recap?: () => string | null,
    private readonly isRadio?: () => boolean,
  ) {
    this.recapPending = recap != null;
  }

  async next(): Promise<TextChunk | null> {
    if (this.recapPending) {
      this.recapPending = false;
      const text = this.recap?.();
      if (text != null && text.length > 0) {
        this.recapSegment = { text };
        return { text };
      }
    }
    this.recapSegment = null;
    const seg = this.pack.segments[this.index];
    if (seg == null) return null;
    this.index++;
    if (this.pack.mode === "interview" && this.isRadio?.() !== true) {
      return { text: seg.text, pauseMs: INTERVIEW_ANSWER_PAUSE_MS };
    }
    return { text: seg.text };
  }

  async seek(position: unknown): Promise<void> {
    const i = (position as CoachSnapshot | null)?.segmentIndex;
    this.recapSegment = null;
    if (typeof i === "number") {
      // Resume: no recap.
      this.recapPending = false;
      // Resume at the segment that was playing (index points past it).
      this.index = Math.max(0, Math.min(i - 1, this.pack.segments.length));
    } else {
      // From the beginning (new session, Radio loop): recap again unless Radio mode is on.
      this.recapPending = this.recap != null && this.isRadio?.() !== true;
      this.index = 0;
    }
  }

  snapshot(): CoachSnapshot {
    return { segmentIndex: this.index };
  }

  /** Segment most recently handed out (the one playing or just played). */
  currentIndex(): number {
    return Math.max(0, this.index - 1);
  }

  currentSegment(): Segment | null {
    return this.recapSegment ?? this.pack.segments[this.currentIndex()] ?? null;
  }
}
