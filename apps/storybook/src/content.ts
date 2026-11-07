/** Story → skeleton ContentSource (S2, S4). */
import type { ContentSource, TextChunk } from "../../../skeleton/src/index.js";
import type { Scene, Story } from "./story.js";

export interface StorySnapshot { scene: string; line: number }

/** Silence after asking "what happens next?" before the default choice. */
export const PROMPT_PAUSE_MS = 5000;

export class StoryContentSource implements ContentSource {
  private sceneId: string;
  /** Chunks handed out in this scene: its lines, then (if any) the prompt. */
  private line = 0;

  constructor(readonly story: Story) {
    this.sceneId = story.start;
  }

  scene(): Scene {
    return this.story.scenes[this.sceneId]!;
  }

  async next(): Promise<TextChunk | null> {
    const scene = this.scene();
    if (this.line < scene.lines.length) return { text: scene.lines[this.line++]! };
    const choices = scene.choices ?? [];
    if (scene.end === true || choices.length === 0) return null;
    if (this.line === scene.lines.length) {
      this.line++;
      return { text: scene.prompt ?? "What happens next?", pauseMs: PROMPT_PAUSE_MS };
    }
    // Nobody answered: carry on with the first choice.
    this.jump(choices[0]!.next);
    return this.next();
  }

  /** Move to a scene (a chosen branch, or the same scene to start it again). */
  jump(sceneId: string): void {
    if (!Object.hasOwn(this.story.scenes, sceneId)) return;
    this.sceneId = sceneId;
    this.line = 0;
  }

  snapshot(): StorySnapshot {
    return { scene: this.sceneId, line: this.line };
  }

  async seek(position: unknown): Promise<void> {
    const p = position as Partial<StorySnapshot> | null;
    if (p == null || typeof p.scene !== "string" || !Object.hasOwn(this.story.scenes, p.scene)) {
      this.jump(this.story.start);
      return;
    }
    this.sceneId = p.scene;
    // Step back one so the interrupted line is heard again.
    this.line = Math.max(0, (typeof p.line === "number" ? p.line : 0) - 1);
  }
}
