/** Coach drill handler (C4, C5, C6, C12, C15). */
import type { DrillContext, DrillHandler, DrillResult, ReviewItem } from "../../../skeleton/src/index.js";
import type { CoachContentSource } from "./content.js";
import { gradeAnswer, words } from "./grade.js";
import { buildFeedback } from "./feedback.js";
import { packContext, packContextInfo, type Turn } from "./thread.js";
import { askAgent, type AgentReply } from "./agent.js";
import {
  addMissed,
  addQuestion,
  emptyNote,
  loadNote,
  recapText,
  removeMissed,
  renderNote,
  saveNote,
  type SessionNote,
} from "./note.js";

/** `lang` (D21) is the practice language; absent = "en". */
export interface CoachRequest { mode: "feedback" | "question"; utterance: string; context: string; lang?: "en" | "fr" }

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
/** C12: "start the test" commands (English and French), the whole short utterance, optional filler around. */
const START_TEST =
  /^(?:(?:ok|okay|yes|yeah|oui|alors|please|s'il vous plaît)\s+)*(?:test me|start(?: the test)?|ready|i am ready|i'm ready|skip|skip to (?:the )?test|prêt|prête|je suis prête?|commence|commencer le test|teste-moi)(?:\s+(?:please|s'il vous plaît))?$/i;
/** Lowercase, straight apostrophes, no punctuation except apostrophes and hyphens inside words. */
const normalize = (s: string): string =>
  s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}'\- ]+/gu, " ").replace(/\s+/g, " ").trim();
/** C15: "I am stuck" during a self-test question (English and French), the whole short utterance. */
const STUCK =
  /^(?:(?:a |give me a |un |donne-moi un )?(?:hint|indice)|i don't know|i do not know|no idea|pass|je ne sais pas|aucune idée|je passe)(?:\s+(?:please|s'il vous plaît))?$/i;
const RATE_OFFLINE = 'Rate yourself with one of the four buttons, or say "next".';
const STUDY_OFFLINE = 'I will take that after the reading. Say "test me" when you want to start the test.';
const END_SESSION = /\b(end (the |this )?session|how did i do)\b/i;
const NEW_SESSION = /new session|start over|from the (start|beginning)/i;
/** DD-T35: short "new session" / "start over" spoken outside the review prompt. */
const NEW_SESSION_SHORT = /new session|start over/i;
const QUESTION = /\?$|^(what|why|how|when|where|who|which|can|could|is|are|does|do)\b/i;
/** D27: leading filler words (each optionally followed by "," or ".") that do not change whether it is a question. */
const LEADING_FILLER = /^(?:(?:wait|ok|okay|so|um|uh|hey|sorry|hmm|and|but)\b[,.]?\s*)+/i;
/** D27: question test applied to the utterance without its leading filler words. */
const looksLikeQuestion = (utterance: string): boolean =>
  QUESTION.test(utterance.trim().replace(LEADING_FILLER, "").trim());
const RESULT = /\b\d+|\b(increased|reduced|saved|cut|grew|delivered|launched|shipped|won|improved)\b/i;
/** Sentence-final punctuation, ASCII and full-width. */
const ENDS_SENTENCE = /[.!?。！？]$/;

/** Spoken once per thread when the oldest turns no longer fit the context (DD-T35). */
export const NUDGE =
  "We've covered a lot. Say 'test me' to lock it in, or 'new session' and I'll carry the key points over.";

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
  /** DD-T35: the "we've covered a lot" nudge was already spoken in this thread. */
  private nudged = false;
  /** DD-T31/T32: what the learner asked and missed; loaded from and saved to `storage` when given. */
  private note: SessionNote;

  /** `lang` (D21): practice language sent with every /api/coach request. */
  constructor(
    private readonly source: CoachContentSource,
    private readonly fetchFn: typeof fetch | undefined = globalThis.fetch?.bind(globalThis),
    private readonly storage?: Storage,
    private readonly lang: "en" | "fr" = "en",
  ) {
    this.note = storage != null ? loadNote(storage) : emptyNote();
  }

  /** Playback resumed: the drill-down thread is over. */
  onResume(): void {
    this.thread = [];
    this.nudged = false;
  }

  /** DD-T37: spoken recap of the current note (includes what was added this session); null when empty. */
  recapNote(): string | null {
    return recapText(this.note);
  }

  private setNote(note: SessionNote): void {
    if (note === this.note) return;
    this.note = note;
    if (this.storage != null) saveNote(this.storage, note);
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

    // D8/D19: "end session" / "how did I do" (both modes, no model call).
    // Checked before review grading so it also works while a quiz question is open.
    if (END_SESSION.test(utterance) && words(utterance).length <= 6) {
      return { responseText: "", sessionAction: "end" };
    }

    if (context?.review != null) return this.answerReview(utterance, context.review);

    // DD-T35: "new session" / "start over" outside the review prompt. The skeleton acts on
    // sessionAction "new" here too (design P5.4), so one utterance starts a new session at once.
    if (pack.mode === "revise" && NEW_SESSION_SHORT.test(utterance) && words(utterance).length <= 4) {
      return { responseText: "Starting a new session.", sessionAction: "new" };
    }

    // C12: while studying (or waiting for "ready"), speech is either "start the test" or a question
    // about the material. It is never an interview answer: no grading, no review card.
    if (pack.mode === "interview" && (this.source.phase === "study" || this.source.phase === "ready")) {
      if (words(utterance).length <= 6 && START_TEST.test(normalize(utterance)) && this.source.skipToTest()) {
        return { responseText: "Okay, starting the test.", contentChanged: true };
      }
      const material =
        seg != null
          ? `Question: ${seg.text}${seg.answer != null && seg.answer.length > 0 ? `\nAnswer: ${seg.answer}` : ""}`
          : packContext(pack.title, this.thread, 2000, renderNote(this.note));
      const text = await askCoach(this.fetchFn, { mode: "question", utterance, context: material, lang: this.lang });
      return { responseText: text ?? STUDY_OFFLINE };
    }

    if (seg != null && REPEAT.test(utterance) && words(utterance).length <= 6) return { responseText: seg.text };

    // C15: self-test. What the learner says is an attempt, never a grade: the review card is rated by the
    // learner's own button (main.ts), so no review item and no grade leave from here.
    const step = this.source.testStep;
    if (step != null && seg != null) {
      const short = words(utterance).length <= 6;
      if (step === "ask" || step === "hint") {
        // Stuck or "next": drop the question chunk, so the hint (or, after the hint, the answer) comes next.
        if (short && STUCK.test(normalize(utterance))) return { responseText: "", contentChanged: true };
        if (short && NEXT.test(utterance)) return { responseText: "Okay. Carrying on.", contentChanged: true };
        this.source.markAnswered();
        // Rule-based or model feedback stays as a reference only; then the answer is read word for word.
        const text =
          (await askCoach(this.fetchFn, { mode: "feedback", utterance, context: seg.text, lang: this.lang })) ??
          buildFeedback(utterance);
        return { responseText: text, contentChanged: true };
      }
      if (short && NEXT.test(utterance)) return { responseText: "Okay. Carrying on.", contentChanged: true };
      const material = `Question: ${seg.text}\nAnswer: ${seg.answer ?? ""}`;
      const text = await askCoach(this.fetchFn, { mode: "question", utterance, context: material, lang: this.lang });
      return { responseText: text ?? RATE_OFFLINE };
    }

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
                context: packContext(seg.text, this.thread, 2000, renderNote(this.note)),
                lang: this.lang,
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
        (await askCoach(this.fetchFn, { mode: "feedback", utterance, context: question, lang: this.lang })) ??
        buildFeedback(utterance);
      const card: ReviewItem = { id: `${pack.id}:q${this.source.currentIndex()}`, question, answer: "" };
      return { responseText: text, reviewItems: [card] };
    }

    // revise mode: while a thread is open, any non-control speech counts as a question
    // D27: leading filler words ("wait", "okay so", …) are ignored by the question test only.
    const isQuestion = seg != null && (looksLikeQuestion(utterance) || this.thread.length > 0);

    // the model decides what happens next (one attempt only)
    if (seg != null) {
      const packed = packContextInfo(seg.text, this.thread, 2000, renderNote(this.note));
      const reply = await askAgent(this.fetchFn, { utterance, context: packed.text, lang: this.lang });
      // Record after the call: this call's own utterance is not echoed back in its context.
      if (isQuestion) this.setNote(addQuestion(this.note, utterance));
      if (reply != null) {
        let nudge: string | undefined;
        if (packed.dropped > 0 && !this.nudged) {
          this.nudged = true;
          nudge = NUDGE;
        }
        return this.fromAgent(utterance, reply, nudge);
      }
    }

    // offline tail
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

  /** Map the model's chosen action onto a DrillResult (design P2.5). `nudge` is spoken in addition (P5.4). */
  private fromAgent(utterance: string, reply: AgentReply, nudge?: string): DrillResult {
    const { text } = reply;
    const seg = this.source.currentSegment();
    // The thread keeps the model text without the nudge.
    if (text.length > 0) this.thread.push({ learner: utterance, coach: text });
    const action = reply.action === "hold" && text.length === 0 ? "continue" : reply.action;
    const spoken = nudge != null ? [text, nudge].filter(Boolean).join(" ") : text;

    switch (action) {
      case "hold":
        return { responseText: spoken, holdForFollowUp: true };
      case "continue": {
        const cards = this.factCards();
        return { responseText: spoken, ...(cards.length > 0 ? { reviewItems: cards } : {}) };
      }
      case "quiz": {
        const quizNow: ReviewItem[] = reply.items != null ? this.aiCards(reply.items) : this.factCards();
        return { responseText: spoken, ...(quizNow.length > 0 ? { quizNow } : {}) };
      }
      case "repeat":
        return { responseText: [spoken, seg?.text].filter(Boolean).join(" "), contentChanged: true };
      case "skip":
        return { responseText: spoken, contentChanged: true };
    }
  }

  /** DD-T34: a wrong answer (grade 1) is remembered as missed; a right one (≥ 3) clears it. */
  private trackMissed(review: ReviewItem, grade: number): void {
    if (grade === 1) this.setNote(addMissed(this.note, review.question));
    else if (grade >= 3) this.setNote(removeMissed(this.note, review.question));
  }

  private async answerReview(utterance: string, review: ReviewItem): Promise<DrillResult> {
    if (this.source.pack.mode === "interview") {
      const text =
        (await askCoach(this.fetchFn, { mode: "feedback", utterance, context: review.question, lang: this.lang })) ??
        buildFeedback(utterance);
      const grade = interviewGrade(utterance);
      this.trackMissed(review, grade);
      return { responseText: text, grade };
    }
    const grade = gradeAnswer(utterance, review.answer);
    this.trackMissed(review, grade);
    // Do not add a second full stop when the answer already ends in sentence punctuation.
    const stop = ENDS_SENTENCE.test(review.answer.trimEnd()) ? "" : ".";
    const responseText =
      grade === 4
        ? "Correct."
        : grade === 3
          ? `Almost. The full answer: ${review.answer}${stop}`
          : `Not quite. The answer is: ${review.answer}${stop}`;
    return { responseText, grade };
  }
}
