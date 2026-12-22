/**
 * Draws one sample of every post style into assets/styles, for the style pickers in the app.
 * Run it after changing a card: `bun run styles`.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Card, PostStyle } from "../src/core/types.ts";
import { Browsers } from "../src/server/browser.ts";
import { CARD_HEIGHT, CARD_WIDTH, cardHtml } from "../src/server/cards/index.ts";
import { ROOT } from "../src/server/db/client.ts";

const SAMPLES: Record<PostStyle, Card> = {
  signal: {
    template: "insight",
    kicker: "Agents in production",
    title: "Retries need a **budget**, not a count",
    points: [
      "A count hides how long the user has been waiting",
      "A time budget covers slow failures and fast ones",
      "Log what was left of it when you gave up",
    ],
  },
  terminal: {
    template: "terminal",
    kicker: "Build log",
    title: "The test passed. **The cache lied.**",
    lines: [
      "$ bun test",
      "+ 212 passed",
      "$ bun test --rerun-each 20",
      "! 3 failed: stale fixture on run 7",
      "# passes alone, fails in company",
      "$ git bisect run ./flaky.sh",
      "first bad: share fixture between suites",
      "$ bun test --rerun-each 200",
      "+ 42400 passed",
    ],
  },
  essay: {
    template: "essay",
    kicker: "On debugging",
    title: "The bug that only came **at night**",
    deck: "Three evenings with a job that failed at 2 a.m., and what it taught me about clocks.",
    quote: "I had been reading the code. I should have been reading the time.",
  },
  poster: {
    template: "poster",
    kicker: "Opinion",
    title: "Your prompt is not your product",
    lines: ["Your prompt", "is not", "your **product**"],
    note: "The evaluation set is. Anyone can copy the words.",
  },
  blueprint: {
    template: "diagram",
    kicker: "Tool calls",
    title: "What happens inside **one tool call**",
    lines: [
      "Schema: tells the model what it may ask for",
      "Request: names a tool and fills in its input",
      "Check: your code validates before running",
      "Run: the only step that touches the world",
      "Result: goes back as text the model reads",
    ],
    note: "The check is yours. The model never runs anything itself.",
  },
  chalk: {
    template: "sketch",
    kicker: "Explained simply",
    title: "A cache is a **sticky note**",
    lines: [
      "You look something up once",
      "You write it on a sticky note",
      "Next time you read the note",
      "The world changed. The note did not.",
    ],
    note: "Decide when to throw the note away!",
  },
  numbers: {
    template: "stat",
    kicker: "Measured this week",
    title: "less waiting after we stopped sending the **whole history**",
    value: "4x",
    lines: ["Full history: 8.4 s", "Last turns and summary: 2.1 s"],
    note: "Median time to first word, same questions, same model, 200 runs each.",
  },
  dialogue: {
    template: "dialogue",
    kicker: "Asked at work",
    title: "Do we **really** need evals?",
    lines: [
      "Can't we just try it and see?",
      "You can, once. Then you change the prompt and start over.",
      "And if the evals are wrong?",
      "Then you find out in an afternoon, not from a customer.",
    ],
  },
};

const out = process.argv[2] ?? join(ROOT, "assets", "styles");
const only = process.argv[3];
const scale = out.includes("assets") ? 0.4 : 1;
mkdirSync(out, { recursive: true });
const browsers = new Browsers();
const wanted = (Object.entries(SAMPLES) as [PostStyle, Card][]).filter(
  ([name]) => !only || only.split(",").includes(name),
);
await Promise.all(
  wanted.map(async ([name, card]) => {
    const full = await browsers.render(
      cardHtml(card, { name: "Your Name", headline: "Software Engineer", photo: null }),
      CARD_WIDTH,
      CARD_HEIGHT,
    );
    const width = CARD_WIDTH * scale;
    const height = CARD_HEIGHT * scale;
    const small = await browsers.render(
      `<body style="margin:0"><img style="display:block;width:${width}px;height:${height}px" src="data:image/png;base64,${Buffer.from(full).toString("base64")}">`,
      width,
      height,
      "jpeg",
    );
    await Bun.write(join(out, `${name}.jpg`), small);
  }),
);
await browsers.close();
process.exit(0);
