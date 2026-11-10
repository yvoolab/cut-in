/** Speech language per spoken text (D19). Recognition stays English; only the voice follows the text. */
export type SpeechLang = "zh-CN" | "fr-FR" | "en-US";

const HAN = /[\u3400-\u9fff]/;
const FR_ACCENT = /[éèêàçùâîôûëïœ]/i;
const FR_WORDS = new Set([
  "le", "la", "les", "des", "du", "de", "un", "une", "est", "et", "pour", "que", "qui",
  "dans", "avec", "sur", "ce", "cette", "sont", "au", "aux", "en",
]);

/**
 * Chinese characters → zh-CN. Clear French (an accented letter plus at least two common French words, or
 * four common French words) → fr-FR. Everything else → en-US.
 */
export function pickSpeechLang(text: string): SpeechLang {
  if (HAN.test(text)) return "zh-CN";
  const words = text.toLowerCase().split(/[^a-zà-ÿœ]+/).filter((w) => FR_WORDS.has(w)).length;
  if ((FR_ACCENT.test(text) && words >= 2) || words >= 4) return "fr-FR";
  return "en-US";
}
