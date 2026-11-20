/** Pack → skeleton ContentSource (C3, C12, C13, C14): a pack becomes a list of text chunks ("plan"), read in order. In the study phase each question and its answer are read `repeats()` times in a row (default STUDY_REPEATS, C13/C14). */
import type { ContentSource, TextChunk } from "../../../skeleton/src/index.js";
import type { Pack, Segment } from "./packs.js";

/** C12 phase of an interview pack: reading questions + answers, waiting for "ready", or the test. */
export type CoachPhase = "study" | "ready" | "test";

/** `phase` is absent in revise-pack snapshots and in snapshots saved before C12 (those resume in study). */
export interface CoachSnapshot { segmentIndex: number; phase?: CoachPhase }

/** C8: time the learner gets to start answering an interview question (Radio off). */
export const INTERVIEW_ANSWER_PAUSE_MS = 20000;
/** C12: how long the "ready" prompt waits before the reading starts again (the test never starts by itself). */
export const READY_WAIT_MS = 20000;
/** C13: how many times in a row the study phase reads each question with its answer (C14: the default). */
export const STUDY_REPEATS = 3;

interface Entry {
  chunk: TextChunk;
  /** Question index this chunk belongs to; null for intro / ready prompt. */
  seg: number | null;
  /** true for the chunk that reads the question (or the plain segment); in study only its first reading (C13). */
  start: boolean;
  phase: CoachPhase;
}

type Kind = "revise" | "radio" | "study" | "test";

export class CoachContentSource implements ContentSource {
  /** Index into the current plan of the next chunk to hand out. */
  private pos = 0;
  /** DD-T36: the recap chunk is still to be handed out (it is not part of the plan). */
  private recapPending: boolean;
  /** DD-T36: the recap chunk is the one that was handed out last (pseudo segment, no facts). */
  private recapSegment: Segment | null = null;
  /** Question the last handed-out chunk belongs to (null: intro, ready prompt, nothing yet). */
  private lastSeg: number | null = null;
  /** Anything from the plan handed out since the last seek(null)/construction. */
  private handedAny = false;
  /** 1 + the last question handed out (the snapshot's segmentIndex). */
  private segCount = 0;
  /** Phase of an interview pack with answers, Radio off. Other kinds report "test". */
  private phaseState: CoachPhase = "study";
  private lastKind: Kind | null = null;
  /** C14: repeat count of the study plan `pos` refers to (null when the last plan was not a study plan). */
  private lastRepeats: number | null = null;
  /** C14: length of the plan `pos` refers to. */
  private lastPlanLength = 0;

  /**
   * @param recap   optional getter for a spoken recap of the last session (null/"" = none). It is read
   *                when the recap is about to be handed out, not here, so the app can build the content
   *                source before the object the getter reads from.
   * @param isRadio optional; in Radio mode a loop (`seek(null)`) does not replay the recap.
   * @param repeats optional getter (C14) for how many times the study phase reads each question; read on
   *                every `next()`, so changing it applies without a restart.
   */
  constructor(
    readonly pack: Pack,
    private readonly recap?: () => string | null,
    private readonly isRadio?: () => boolean,
    private readonly repeats?: () => number,
  ) {
    this.recapPending = recap != null;
  }

  /** Revise packs and Radio-off-without-answers have no study phase; their `phase` is always "test". */
  get phase(): CoachPhase {
    return this.kind() === "study" ? this.phaseState : "test";
  }

  private hasAnswers(): boolean {
    return this.pack.segments.some((s) => s.answer != null && s.answer.length > 0);
  }

  private kind(): Kind {
    if (this.pack.mode !== "interview") return "revise";
    if (this.isRadio?.() === true) return "radio";
    return this.hasAnswers() ? "study" : "test";
  }

  /** C14: readings per question: an integer in 1..10, STUDY_REPEATS when the getter is absent or not a finite number. */
  private repeatCount(): number {
    const v = this.repeats?.();
    if (typeof v !== "number" || !Number.isFinite(v)) return STUDY_REPEATS;
    return Math.min(10, Math.max(1, Math.trunc(v)));
  }

  private plan(kind: Kind, repeats: number = this.repeatCount()): Entry[] {
    const segs = this.pack.segments;
    const n = segs.length;
    if (n === 0) return [];
    const q = (i: number) => `Question ${i + 1}. ${segs[i]!.text}`;
    const testEntries = (): Entry[] =>
      segs.map((_, i) => ({
        chunk: { text: q(i), pauseMs: INTERVIEW_ANSWER_PAUSE_MS },
        seg: i, start: true, phase: "test" as const,
      }));
    if (kind === "revise") {
      return segs.map((s, i) => ({ chunk: { text: s.text }, seg: i, start: true, phase: "test" as const }));
    }
    if (kind === "radio") {
      const out: Entry[] = [];
      segs.forEach((s, i) => {
        out.push({ chunk: { text: q(i) }, seg: i, start: true, phase: "test" });
        if (s.answer) out.push({ chunk: { text: `Answer. ${s.answer}` }, seg: i, start: false, phase: "test" });
      });
      return out;
    }
    if (kind === "test") {
      return [
        {
          chunk: { text: `I have ${n} questions. Answer each one out loud after I read it.` },
          seg: null, start: false, phase: "test",
        },
        ...testEntries(),
      ];
    }
    const r = repeats;
    const out: Entry[] = [{
      chunk: {
        text: `I have ${n} questions. I will read each question and its answer ${r === 1 ? "once" : r + " times"}, then move on to the next one. Say "test me" or tap "Skip to test" when you want to start the test.`,
      },
      seg: null, start: false, phase: "study",
    }];
    segs.forEach((s, i) => {
      for (let k = 0; k < r; k++) {
        out.push({ chunk: { text: q(i), pauseMs: 600 }, seg: i, start: k === 0, phase: "study" });
        if (s.answer) out.push({ chunk: { text: `Answer. ${s.answer}`, pauseMs: 1200 }, seg: i, start: false, phase: "study" });
      }
    });
    out.push({
      chunk: {
        text: `That was all ${n} questions. Say "ready" or tap "Start test" when you want to be tested. Otherwise I will read them again.`,
        pauseMs: READY_WAIT_MS,
      },
      seg: null, start: false, phase: "ready",
    });
    return [...out, ...testEntries()];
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
    const kind = this.kind();
    const repeats = this.repeatCount();
    const plan = this.plan(kind, repeats);
    if (this.lastKind != null && this.lastKind !== kind) {
      // Radio was switched on or off mid-session: continue at the next question of the new plan.
      const at = plan.findIndex((e) => e.start && e.seg === this.segCount);
      this.pos = at < 0 ? plan.length : at;
    } else if (kind === "study" && this.lastRepeats != null && this.lastRepeats !== repeats) {
      // C14: the readings per question changed mid-session; `pos` pointed into the old plan.
      if (this.phaseState === "study") {
        if (this.lastSeg != null) {
          // Continue at the first reading of the question that was playing.
          const at = plan.findIndex((e) => e.start && e.seg === this.lastSeg && e.phase === "study");
          if (at >= 0) this.pos = at;
        }
      } else {
        // Ready prompt and test: the entries after the study section do not depend on the count.
        this.pos = plan.length - (this.lastPlanLength - this.pos);
      }
    }
    this.lastKind = kind;
    this.lastRepeats = kind === "study" ? repeats : null;
    this.lastPlanLength = plan.length;
    if (kind === "study" && this.phaseState === "ready" && plan[this.pos]?.phase === "test") {
      // C12: the ready prompt went unanswered: read the material again from question 1 (no intro).
      // C13: `start` marks only the first reading of a question, so this lands on question 1's first reading.
      const again = plan.findIndex((e) => e.phase === "study" && e.start);
      if (again >= 0) this.pos = again;
    }
    const e = plan[this.pos];
    if (e == null) return null;
    this.pos++;
    this.handedAny = true;
    this.lastSeg = e.seg;
    if (e.seg != null) this.segCount = e.seg + 1;
    if (kind === "study") this.phaseState = e.phase;
    return e.chunk;
  }

  async seek(position: unknown): Promise<void> {
    const snap = position as CoachSnapshot | null;
    const i = snap?.segmentIndex;
    const kind = this.kind();
    const repeats = this.repeatCount();
    this.recapSegment = null;
    this.lastSeg = null;
    this.handedAny = false;
    this.lastKind = kind;
    this.lastRepeats = kind === "study" ? repeats : null;
    if (typeof i === "number") {
      // Resume: no recap, no intro.
      this.recapPending = false;
      const plan = this.plan(kind, repeats);
      this.lastPlanLength = plan.length;
      const n = this.pack.segments.length;
      // Resume at the question that was playing (segmentIndex points past it).
      const target = Math.max(0, Math.min(i - 1, n));
      this.segCount = Math.max(0, Math.min(i, n));
      let at: number;
      if (kind === "study") {
        const p = snap?.phase;
        const phase: CoachPhase = p === "study" || p === "ready" || p === "test" ? p : "study";
        this.phaseState = phase;
        at = phase === "ready"
          ? plan.findIndex((e) => e.phase === "ready")
          : plan.findIndex((e) => e.start && e.seg === target && e.phase === phase);
      } else if (kind === "test") {
        at = plan.findIndex((e) => e.start && e.seg === target);
      } else {
        at = plan.findIndex((e) => e.start && e.seg === target);
      }
      this.pos = at < 0 ? plan.length : at;
    } else {
      // From the beginning (new session, Radio loop): recap again unless Radio mode is on.
      this.recapPending = this.recap != null && this.isRadio?.() !== true;
      this.lastPlanLength = this.plan(kind, repeats).length;
      this.pos = 0;
      this.segCount = 0;
      this.phaseState = "study";
    }
  }

  snapshot(): CoachSnapshot {
    if (this.pack.mode !== "interview") return { segmentIndex: this.segCount };
    return { segmentIndex: this.segCount, phase: this.phase };
  }

  /**
   * C12: while studying or waiting for "ready", jump so that the next chunk is test question 1.
   * This is the only way into the test phase.
   * Returns false (and does nothing) in the test phase, in Radio, for revise packs and for packs without answers.
   */
  skipToTest(): boolean {
    if (this.kind() !== "study" || this.phaseState === "test") return false;
    const repeats = this.repeatCount();
    const plan = this.plan("study", repeats);
    const at = plan.findIndex((e) => e.phase === "test");
    if (at < 0) return false;
    this.pos = at;
    this.lastRepeats = repeats;
    this.lastPlanLength = plan.length;
    this.phaseState = "test";
    this.lastSeg = null;
    this.segCount = 0;
    return true;
  }

  /** Question most recently handed out (the one playing or just played). */
  currentIndex(): number {
    return this.lastSeg ?? 0;
  }

  /** The question segment the last chunk belongs to; null for the intro and the ready prompt. */
  currentSegment(): Segment | null {
    if (this.recapSegment != null) return this.recapSegment;
    if (this.lastSeg != null) return this.pack.segments[this.lastSeg] ?? null;
    return this.handedAny ? null : this.pack.segments[0] ?? null;
  }
}
