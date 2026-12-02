/** Child speaks → story changes (S3). Privacy (S5): the utterance is only
 *  read here, never stored, and no review items are ever returned.
 *  S8: when a parent turned improvisation on, an utterance that matches nothing
 *  is sent to /api/coach and the cleaned reply is spoken. Off by default. */
import type { DrillHandler, DrillResult } from "../../../skeleton/src/index.js";
import type { StoryContentSource } from "./content.js";
import { matchChoice, toWords } from "./match.js";
import { cleanReply } from "./reply.js";

const AGAIN = new Set(["again", "restart", "beginning"]);
const GENTLE = ["Hmm, let's listen and see!", "Ooh, I wonder. Let's keep going!", "What a good idea. Let's see what happens!"];

export const IMPROVISE_URL = "/api/coach";
export const IMPROVISE_TIMEOUT_MS = 8000;
export const MAX_CONTEXT_CHARS = 2000;

/** The part of `fetch` that the handler uses; `window.fetch` fits, so do test stubs. */
export type FetchLike = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown> }>;

export class StoryDrillHandler implements DrillHandler {
  private gentle = 0;

  /** `post` and `improviseEnabled` are injected; without them the handler never touches the network. */
  constructor(
    private readonly source: StoryContentSource,
    private readonly post?: FetchLike,
    private readonly improviseEnabled: () => boolean = () => false,
  ) {}

  async handle(utterance: string): Promise<DrillResult> {
    const scene = this.source.scene();
    const sceneId = this.source.snapshot().scene;

    if (toWords(utterance).some((w) => AGAIN.has(w))) {
      this.source.jump(sceneId);
      return { responseText: "Okay, from the start of this part!", contentChanged: true };
    }

    const choice = matchChoice(utterance, scene.choices ?? []);
    if (choice != null) {
      this.source.jump(choice.next);
      return { responseText: `Ooh, the ${choice.label}!`, contentChanged: true };
    }

    if (this.post != null && this.improviseEnabled()) {
      const reply = await this.improvise(this.post, utterance);
      // No contentChanged: the skeleton replays the interrupted line after the reply.
      if (reply !== "") return { responseText: reply };
    }

    return { responseText: GENTLE[this.gentle++ % GENTLE.length]! };
  }

  private context(): string {
    const scene = this.source.scene();
    const parts = [this.source.story.title, ...scene.lines];
    if (scene.prompt != null) parts.push(scene.prompt);
    return parts.join("\n").slice(0, MAX_CONTEXT_CHARS);
  }

  /** Cleaned reply, or "" on any failure (error, non-200, bad body, empty reply, no answer in time). */
  private async improvise(post: FetchLike, utterance: string): Promise<string> {
    const ctl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<string>((resolve) => {
      timer = setTimeout(() => {
        ctl.abort();
        resolve("");
      }, IMPROVISE_TIMEOUT_MS);
    });
    const call = (async () => {
      const res = await post(IMPROVISE_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "story", utterance, context: this.context(), lang: "en" }),
        signal: ctl.signal,
      });
      if (res.status !== 200) return "";
      const data = (await res.json()) as { text?: unknown } | null;
      return cleanReply(data?.text);
    })().catch(() => "");
    try {
      return await Promise.race([call, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
