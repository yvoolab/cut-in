/** Cleans an improvised reply before it is spoken to a child (S8, S9):
 *  plain text, no questions, at most 2 sentences, at most 240 characters.
 *  Returns "" when nothing usable is left. */

export const MAX_REPLY_SENTENCES = 2;
export const MAX_REPLY_CHARS = 240;

export function cleanReply(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const plain = raw
    .replace(/<[^>]*>/g, "") // tags
    .replace(/https?:\/\/\S+/g, " ") // links
    .replace(/\p{Cc}/gu, " ") // control characters, newlines
    .replace(/[*_`#>~|[\]{}\\]/g, " ") // markdown and bracket noise
    .replace(/\s+/g, " ")
    .replace(/^[-•\s]+/, "")
    .trim();
  if (plain === "") return "";

  const sentences = plain.match(/[^.!?]+(?:[.!?]+["')]*|$)/g) ?? [];
  // S9: the story continues after a reply, so a reply never asks anything.
  const statements = sentences.map((s) => s.trim()).filter((s) => s !== "" && !/\?["')]*$/.test(s));
  let out = statements.slice(0, MAX_REPLY_SENTENCES).join(" ");
  if (out === "") return "";

  if (out.length > MAX_REPLY_CHARS) {
    // Leave room for a closing full stop, and cut at a word boundary where possible.
    let cut = out.slice(0, MAX_REPLY_CHARS - 1);
    const space = cut.lastIndexOf(" ");
    if (out[MAX_REPLY_CHARS - 1] !== " " && space > 0) cut = cut.slice(0, space);
    out = `${cut.replace(/[\s.,;:-]+$/, "")}.`;
  }
  return out;
}
