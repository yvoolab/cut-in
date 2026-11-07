/** Child speaks → story changes (S3). Privacy (S5): the utterance is only
 *  read here, never stored, and no review items are ever returned. */
import type { DrillHandler, DrillResult } from "../../../skeleton/src/index.js";
import type { StoryContentSource } from "./content.js";
import { matchChoice, toWords } from "./match.js";

const AGAIN = new Set(["again", "restart", "beginning"]);
const GENTLE = ["Hmm, let's listen and see!", "Ooh, I wonder. Let's keep going!", "What a good idea. Let's see what happens!"];

export class StoryDrillHandler implements DrillHandler {
  private gentle = 0;

  constructor(private readonly source: StoryContentSource) {}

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

    return { responseText: GENTLE[this.gentle++ % GENTLE.length]! };
  }
}
