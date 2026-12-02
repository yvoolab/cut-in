/** Sample stories (S1, S9). Data only — add more freely.
 *  S9: every scene tells a long stretch (at least 5 lines) with something happening in it;
 *  on any path the child is asked at most 2 questions. */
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
          "Pip gave the lantern a gentle pat. Its warm light tickled his whiskers.",
          "A soft breeze came by, and the grass went swish, swish, swish.",
          "A little ladybug landed on the lantern and said hello with a tiny wiggle.",
          "Pip smiled. I will help you, he said, and the lantern glowed even brighter.",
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
          "Pip bowed politely. My name is Pip, and this little lantern wants to find its home.",
          "The owl fluffed her soft feathers. Oh, what a lovely glow, she hooted.",
          "Tiny lights twinkled between the trees, and the wind hummed a gentle tune.",
          "Pip's tail swished happily. The forest did not feel dark anymore. It felt cozy.",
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
          "The leaf was soft and green, with tiny lines like a map.",
          "Little fish flashed silver under the water. Flip, flop, splash!",
          "The frog laughed, ribbit, and a dragonfly zoomed by on shiny wings.",
          "The lantern glowed warm and happy, as if it knew the way was near.",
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
          "Pip carried the lantern up the hill, and the lantern floated up and joined the stars.",
          "All around them, the stars twinkled hello, one by one.",
          "Pip waved and called thank you to the owl far below. The owl hooted a soft goodnight.",
          "Pip gave a big, cozy yawn and curled up on the hill, warm and happy.",
          "The stars hummed a lullaby. Sweet dreams, little Pip. The end.",
        ],
        end: true,
      },
      song: {
        lines: [
          "Pip sang la la la, and the whole forest woke up.",
          "Fireflies came out, hundreds of them, and they made a glowing path.",
          "The path led to a village of lanterns. The little lantern was home at last.",
          "Pip danced down the glowing path, and the fireflies twirled around his ears.",
          "All the lanterns cheered with a happy, tinkly sound.",
          "The little lantern hugged its family, and its light turned a rosy pink.",
          "Pip curled up in a soft bed of moss, smiling, while the lights hummed a lullaby. The end.",
        ],
        end: true,
      },
      sail: {
        lines: [
          "Pip and the lantern sailed down the river on the big green leaf.",
          "Soon they saw other lanterns floating, like little orange moons.",
          "The lantern bobbed off to join its family, and waved goodbye.",
          "Pip waved until the orange lights were tiny sparkles on the water.",
          "The frogs sang a sleepy song from the lily pads. Ribbit, ribbit.",
          "A cool, gentle breeze pushed the leaf along, round and round.",
          "Pip floated home under the moon, warm and happy, and the river sang goodnight. The end.",
        ],
        end: true,
      },
      frog: {
        lines: [
          "The frog hopped along, ribbit, ribbit, telling jokes all the way.",
          "At the waterfall, the frog showed them a secret cave full of lanterns.",
          "The little lantern was home. Pip and the frog became best friends.",
          "The frog did a happy flip, splash, and the water sparkled all around.",
          "The lanterns glowed like little suns, and everyone clapped and cheered.",
          "Pip and the frog shared sweet berries and watched the lights dance.",
          "Pip fell asleep with a full tummy, and the frog snored softly. Ribbit, zzz. The end.",
        ],
        end: true,
      },
    },
  },
];
