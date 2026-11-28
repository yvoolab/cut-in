/** C16: ask the coach service to draft interview questions and answers for a topic; pure, no DOM. */
export interface DraftItem { q: string; a: string }

/** POST /api/coach mode "generate"; null on any failure, timeout, or when nothing usable came back. */
export async function draftQuestions(
  fetchFn: typeof fetch | undefined,
  topic: string,
  lang: "en" | "fr",
  timeoutMs = 45000,
): Promise<DraftItem[] | null> {
  const t = topic.trim();
  if (fetchFn == null || t.length < 2) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn("/api/coach", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "generate", utterance: t, context: "", lang }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const { items } = (await res.json()) as { items?: unknown };
    if (!Array.isArray(items)) return null;
    const out: DraftItem[] = [];
    for (const it of items) {
      const { q, a } = (it ?? {}) as { q?: unknown; a?: unknown };
      if (typeof q !== "string" || typeof a !== "string") continue;
      const qq = q.trim();
      const aa = a.trim();
      if (qq.length > 0 && aa.length > 0) out.push({ q: qq, a: aa });
    }
    return out.length > 0 ? out : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const oneLine = (s: string): string => s.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** Numbered notes text the question parser reads back: "1. q\nA: a", blank line between questions. */
export function draftToNotes(items: DraftItem[]): string {
  return items
    .map((it, i) => {
      let q = oneLine(it.q);
      if (!/[?？]$/.test(q)) q += "?";
      return `${i + 1}. ${q}\nA: ${oneLine(it.a)}`;
    })
    .join("\n\n");
}
