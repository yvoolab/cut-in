/** Offline interview feedback (C5): one or two short spoken sentences. */
import { words } from "./grade.js";

const RESULT = /\b\d+(\.\d+)?\s?(%|percent|k|days?|weeks?|hours?|people|users|customers)?\b|\b(increased|reduced|saved|cut|grew|delivered|launched|shipped|won|improved)\b/i;
const STAR = /\b(situation|task|so i|i decided|my role|as a result|in the end|the result|outcome)\b/i;
const FILLER = /\b(um+|uh+|er+|like|you know|basically|actually|sort of|kind of)\b/gi;

export function buildFeedback(answer: string): string {
  const n = words(answer).length;
  if (n < 12) return "Try to say more: what was the situation, what did you do, and what was the result?";
  const fillers = (answer.match(FILLER) ?? []).length;
  const tips: string[] = [];
  if (!RESULT.test(answer)) tips.push("Add a concrete result, ideally with a number.");
  else tips.push("Good, you gave a concrete result.");
  if (fillers / n > 0.08) tips.push("Watch the filler words.");
  else if (!STAR.test(answer)) tips.push("Make the structure clearer: situation, action, result.");
  return tips.slice(0, 2).join(" ");
}
