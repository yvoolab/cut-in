/** Coach drill handler (C4, C5, C6). */
import type { DrillContext, DrillHandler, DrillResult, ReviewItem } from "../../../skeleton/src/index.js";
import type { CoachContentSource } from "./content.js";
import { gradeAnswer, words } from "./grade.js";
import { buildFeedback } from "./feedback.js";
import { packContext, type Turn } from "./thread.js";
import { askAgent, type AgentReply } from "./agent.js";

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
const END_SESSION = /\b(end (the |this )?session|how did i do)\b/i;
const NEW_SESSION = /new session|start over|from the (start|beginning)/i;
const QUESTION = /\?$|^(what|why|how|when|where|who|which|can|could|is|are|does|do)\b/i;
const RESULT = /\b\d+|\b(increased|reduced|saved|cut|grew|delivered|launched|shipped|won|improved)\b/i;

/** Lowercase alphanumerics and dashes, at most 40 chars (stable card ids for model-made quiz items). */
const slug = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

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

    // D8: answer to "keep going, or start a new session?" (no model call)
    if (context?.sessionPrompt === true) {
      return NEW_SESSION.test(utterance)
        ? { responseText: "Starting a new session.", sessionAction: "new" }
        : { responseText: "Okay.", sessionAction: "keep" };
    }

    if (context?.review != null) return this.answerReview(utterance, context.review);

    // D8: "end session" / "how did I do" (both modes, no model call)
    if (END_SESSION.test(utterance) && words(utterance).length <= 6) {
      return { responseText: "", sessionAction: "end" };
    }

    if (seg != null && REPEAT.test(utterance) && words(utterance).length <= 6) return { responseText: seg.text };

    if (NEXT.test(utterance) && words(utterance).length <= 6) return { responseText: "Okay. Carrying on." };

    // "test me": quiz on the current segment's facts right now (revise mode only)
    if (pack.mode === "revise" && TEST_ME.test(utterance) && words(utterance).length <= 6) {
      const facts = seg?.facts ?? [];
      if (facts.length === 0) {
        // D13: no extracted facts → ask the model for quiz items from the segment text (offline: old reply)
        const reply =
          seg != null
            ? await askAgent(this.fetchFn, {
                utterance: "Test me on this segment.",
                context: packContext(seg.text, this.thread),
              })
            : null;
        if (reply?.action === "quiz" && reply.items != null) {
          return { responseText: "Okay, quiz time.", quizNow: this.aiCards(reply.items) };
        }
        return { responseText: "Nothing to test on yet. Carrying on." };
      }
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

    // revise mode: the model decides what happens next (one attempt only)
    if (seg != null) {
      const reply = await askAgent(this.fetchFn, { utterance, context: packContext(seg.text, this.thread) });
      if (reply != null) return this.fromAgent(utterance, reply);
    }

    // offline tail; while a thread is open, any non-control speech counts as a question
    const isQuestion = seg != null && (QUESTION.test(utterance.trim()) || this.thread.length > 0);
    const facts = seg?.facts ?? [];
    if (facts.length === 0) return { responseText: "Okay. Carrying on.", ...(isQuestion ? { holdForFollowUp: true } : {}) };
    const i = this.source.currentIndex();
    return {
      responseText: facts.length === 1 ? "Got it. I'll quiz you on that." : `Got it. ${facts.length} questions coming up later.`,
      reviewItems: facts.map((f, k) => ({ id: `${pack.id}:${i}:${k}`, question: f.q, answer: f.a })),
      ...(isQuestion ? { holdForFollowUp: true } : {}),
    };
  }

  /** Segment facts as review cards (same ids as the offline path). */
  private factCards(): ReviewItem[] {
    const seg = this.source.currentSegment();
    const i = this.source.currentIndex();
    return (seg?.facts ?? []).map((f, k) => ({ id: `${this.source.pack.id}:${i}:${k}`, question: f.q, answer: f.a }));
  }

  /** Model-made quiz items as review cards with stable ids. */
  private aiCards(items: { q: string; a: string }[]): ReviewItem[] {
    return items.map((it) => ({ id: `${this.source.pack.id}:ai:${slug(it.q)}`, question: it.q, answer: it.a }));
  }

  /** Map the model's chosen action onto a DrillResult (design P2.5). */
  private fromAgent(utterance: string, reply: AgentReply): DrillResult {
    const { text } = reply;
    const seg = this.source.currentSegment();
    if (text.length > 0) this.thread.push({ learner: utterance, coach: text });
    const action = reply.action === "hold" && text.length === 0 ? "continue" : reply.action;

    switch (action) {
      case "hold":
        return { responseText: text, holdForFollowUp: true };
      case "continue": {
        const cards = this.factCards();
        return { responseText: text, ...(cards.length > 0 ? { reviewItems: cards } : {}) };
      }
      case "quiz": {
        const quizNow: ReviewItem[] = reply.items != null ? this.aiCards(reply.items) : this.factCards();
        return { responseText: text, ...(quizNow.length > 0 ? { quizNow } : {}) };
      }
      case "repeat":
        return { responseText: [text, seg?.text].filter(Boolean).join(" "), contentChanged: true };
      case "skip":
        return { responseText: text, contentChanged: true };
    }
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
