/** Model-chosen action for revise-mode speech (DD-T13, D7). */

export type AgentAction = "hold" | "continue" | "quiz" | "repeat" | "skip";
export interface AgentReply {
  text: string;
  action: AgentAction;
  items?: { q: string; a: string }[];
}

const ACTIONS: readonly string[] = ["hold", "continue", "quiz", "repeat", "skip"];
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Validates an untrusted reply; null when malformed (caller goes offline). */
export function parseAgentReply(raw: unknown): AgentReply | null {
  if (raw == null || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o["text"] !== "string") return null;
  const action = (typeof o["action"] === "string" && ACTIONS.includes(o["action"]) ? o["action"] : "hold") as AgentAction;
  const reply: AgentReply = { text: o["text"].trim(), action };
  if (action === "quiz" && Array.isArray(o["items"])) {
    const items: { q: string; a: string }[] = [];
    for (const it of o["items"] as unknown[]) {
      if (it == null || typeof it !== "object") continue;
      const { q, a } = it as Record<string, unknown>;
      if (nonEmpty(q) && nonEmpty(a)) items.push({ q, a });
      if (items.length === 3) break;
    }
    if (items.length > 0) reply.items = items;
  }
  return reply;
}

/** POST /api/coach with mode "agent"; null on any failure or timeout. `lang` (D21) is the practice language. */
export async function askAgent(
  fetchFn: typeof fetch | undefined,
  body: { utterance: string; context: string; lang?: "en" | "fr" },
  timeoutMs = 6000,
): Promise<AgentReply | null> {
  if (fetchFn == null) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn("/api/coach", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "agent", ...body }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return parseAgentReply(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
