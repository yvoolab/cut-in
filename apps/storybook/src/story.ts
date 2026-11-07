/** Story graph types and validation (S1). */

export interface Choice { label: string; keywords: string[]; next: string }
export interface Scene { lines: string[]; prompt?: string; choices?: Choice[]; end?: boolean }
export interface Story { id: string; title: string; start: string; scenes: Record<string, Scene> }

/** Returns a list of problems; empty means the story is playable. */
export function validateStory(story: Story): string[] {
  const errors: string[] = [];
  const has = (id: string) => Object.hasOwn(story.scenes, id);
  if (!has(story.start)) errors.push(`start "${story.start}" is not a scene`);
  for (const [id, scene] of Object.entries(story.scenes)) {
    if (scene.lines.length === 0) errors.push(`scene "${id}" has no lines`);
    for (const c of scene.choices ?? []) {
      if (!has(c.next)) errors.push(`scene "${id}" choice "${c.label}" points at missing "${c.next}"`);
      if (c.keywords.length === 0) errors.push(`scene "${id}" choice "${c.label}" has no keywords`);
    }
    if ((scene.choices ?? []).length === 0 && scene.end !== true) errors.push(`scene "${id}" is a dead end`);
  }
  return errors;
}
