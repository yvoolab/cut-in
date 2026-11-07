/** Sample stories (S1). Data only — add more freely. */
import type { Story } from "./story.js";

export const SAMPLE_STORIES: Story[] = [
  {
    id: "lantern-fox",
    title: "The Fox with the Paper Lantern",
    start: "meadow",
    scenes: {
      meadow: {
        lines: [
          "Once upon a time, a little fox named Pip found a paper lantern in the tall grass.",
          "The lantern glowed orange, and it whispered: I want to go home, but I forgot the way.",
          "Pip looked around. On one side was a dark, deep forest. On the other side was a sparkly river.",
        ],
        prompt: "Should Pip go into the forest, or follow the river?",
        choices: [
          { label: "forest", keywords: ["forest", "tree", "woods", "dark"], next: "forest" },
          { label: "river", keywords: ["river", "water", "sparkly", "boat", "swim"], next: "river" },
        ],
      },
      forest: {
        lines: [
          "Pip tiptoed into the forest. Crunch, crunch went the leaves.",
          "Two eyes blinked in a tree. It was an owl, round and sleepy.",
          "Who goes there? hooted the owl. I know every lantern in this forest.",
        ],
        prompt: "Should Pip ask the owl for help, or sing a song to wake the forest up?",
        choices: [
          { label: "owl", keywords: ["owl", "ask", "help", "bird"], next: "owl" },
          { label: "song", keywords: ["sing", "song", "music", "dance"], next: "song" },
        ],
      },
      river: {
        lines: [
          "Pip followed the river. The water giggled over the stones.",
          "A frog on a lily pad croaked: lanterns float home on the river at night!",
          "Pip found a leaf as big as a boat.",
        ],
        prompt: "Should Pip sail on the leaf, or ask the frog to come along?",
        choices: [
          { label: "leaf boat", keywords: ["leaf", "sail", "boat", "float"], next: "sail" },
          { label: "frog", keywords: ["frog", "friend", "come", "together"], next: "frog" },
        ],
      },
      owl: {
        lines: [
          "The owl stretched one wing and pointed to the tallest hill.",
          "Your home is up there, little lantern, where the stars come down to sleep.",
          "Pip carried the lantern up the hill, and the lantern floated up and joined the stars. The end.",
        ],
        end: true,
      },
      song: {
        lines: [
          "Pip sang la la la, and the whole forest woke up.",
          "Fireflies came out, hundreds of them, and they made a glowing path.",
          "The path led to a village of lanterns. The little lantern was home at last. The end.",
        ],
        end: true,
      },
      sail: {
        lines: [
          "Pip and the lantern sailed down the river on the big green leaf.",
          "Soon they saw other lanterns floating, like little orange moons.",
          "The lantern bobbed off to join its family, and waved goodbye. The end.",
        ],
        end: true,
      },
      frog: {
        lines: [
          "The frog hopped along, ribbit, ribbit, telling jokes all the way.",
          "At the waterfall, the frog showed them a secret cave full of lanterns.",
          "The little lantern was home. Pip and the frog became best friends. The end.",
        ],
        end: true,
      },
    },
  },
];
