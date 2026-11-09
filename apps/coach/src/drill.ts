/** Coach drill handler (C4, C5, C6). */
import type { DrillContext, DrillHandler, DrillResult, ReviewItem } from "../../../skeleton/src/index.js";
import type { CoachContentSource } from "./content.js";
import { gradeAnswer, words } from "./grade.js";
import { buildFeedback } from "./feedback.js";
import { packContext, type Turn } from "./thread.js";

export interface CoachRequest { mode: "feedback" | "question"; utterance: string; context: string }

/** POST /api/coach; null on any failure or timeout (caller falls back offline). */
export async function askCoach(
  fetchFn: typeof fetch | undefined,
  body: CoachRequest,
  timeoutMs = 3000,
): Promise<string | null> {
  if (fetchFn == null) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn("/api/coach", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const { text } = (await res.json()) as { text?: unknown };
    return typeof text === "string" && text.trim().length > 0 ? text.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const REPEAT = /\b(repeat|say (that|it) again|once more)\b/i;
const NEXT = /\b(next|continue|carry on|go on|move on|skip)\b/i;
const TEST_ME = /\b(test|quiz) me\b/i;
const QUESTION = /\?$|^(what|why|how|when|where|who|which|can|could|is|are|does|do)\b/i;
const RESULT = /\b\d+|\b(increased|reduced|saved|cut|grew|delivered|launched|shipped|won|improved)\b/i;

/** Interview answer quality → FSRS grade. */
export function interviewGrade(answer: string): 1 | 3 | 4 {
  const n = words(answer).length;
  if (n < 12) return 1;
  return n >= 30 && RESULT.test(answer) ? 4 : 3;
}

export class CoachDrillHandler implements DrillHandler {
  private thread: Turn[] = [];

  constructor(
    private readonly source: CoachContentSource,
    private readonly fetchFn: typeof fetch | undefined = globalThis.fetch?.bind(globalThis),
  ) {}

  /** Playback resumed: the drill-down thread is over. */
  onResume(): void {
    this.thread = [];
  }

  async handle(utterance: string, context?: DrillContext): Promise<DrillResult> {
    const { pack } = this.source;
    const seg = this.source.currentSegment();

    if (context?.review != null) return this.answerReview(utterance, context.review);

    if (seg != null && REPEAT.test(utterance)) return { responseText: seg.text };

    if (NEXT.test(utterance) && words(utterance).length <= 6) return { responseText: "Okay. Carrying on." };

    // "test me": quiz on the current segment's facts right now (revise mode only)
    if (pack.mode === "revise" && TEST_ME.test(utterance) && words(utterance).length <= 6) {
      const facts = seg?.facts ?? [];
      if (facts.length === 0) return { responseText: "Nothing to test on yet. Carrying on." };
      const i = this.source.currentIndex();
      const quizNow: ReviewItem[] = facts.map((f, k) => ({ id: `${pack.id}:${i}:${k}`, question: f.q, answer: f.a }));
      return { responseText: "Okay, quiz time.", quizNow };
    }

    if (pack.mode === "interview") {
      const question = seg?.text ?? "";
      const text =
        (await askCoach(this.fetchFn, { mode: "feedback", utterance, context: question })) ??
        buildFeedback(utterance);
      const card: ReviewItem = { id: `${pack.id}:q${this.source.currentIndex()}`, question, answer: "" };
      return { responseText: text, reviewItems: [card] };
    }

    // revise mode: while a thread is open, any non-control speech is a question
    const isQuestion = seg != null && (QUESTION.test(utterance.trim()) || this.thread.length > 0);
    if (seg != null && isQuestion) {
      const answer = await askCoach(this.fetchFn, {
        mode: "question",
        utterance,
        context: packContext(seg.text, this.thread),
      });
      if (answer != null) {
        this.thread.push({ learner: utterance, coach: answer });
        return { responseText: answer, holdForFollowUp: true };
      }
    }
    const facts = seg?.facts ?? [];
    if (facts.length === 0) return { responseText: "Okay. Carrying on.", ...(isQuestion ? { holdForFollowUp: true } : {}) };
    const i = this.source.currentIndex();
    return {
      responseText: facts.length === 1 ? "Got it. I'll quiz you on that." : `Got it. ${facts.length} questions coming up later.`,
      reviewItems: facts.map((f, k) => ({ id: `${pack.id}:${i}:${k}`, question: f.q, answer: f.a })),
      ...(isQuestion ? { holdForFollowUp: true } : {}),
    };
  }

  private async answerReview(utterance: string, review: ReviewItem): Promise<DrillResult> {
    if (this.source.pack.mode === "interview") {
      const text =
        (await askCoach(this.fetchFn, { mode: "feedback", utterance, context: review.question })) ??
        buildFeedback(utterance);
      return { responseText: text, grade: interviewGrade(utterance) };
    }
    const grade = gradeAnswer(utterance, review.answer);
    const responseText =
      grade === 4 ? "Correct." : grade === 3 ? `Almost. The full answer: ${review.answer}.` : `Not quite. The answer is: ${review.answer}.`;
    return { responseText, grade };
  }
}
