import { z } from "zod";
import type { Card, CardTemplate, PostStyle } from "../core/types.ts";

/**
 * What makes the eight styles read differently. Each has its own way of writing and its own card,
 * so two posts in a row look and sound like different days, not the same template refilled. The
 * drawing of each card is in cards.ts.
 */

// Length limits go in the description: structured outputs only promise the shape, so the code
// trims anything longer after parsing.
export const short = (max: number) => z.string().describe(`At most ${max} characters`);
const base = { kicker: short(40), title: short(80) };

export const CARD_SHAPES = {
  insight: z.object({
    template: z.literal("insight"),
    ...base,
    points: z.array(short(110)).describe("2 to 4 items"),
  }),
  code: z.object({
    template: z.literal("code"),
    ...base,
    language: short(20),
    code: short(900),
  }),
  flow: z.object({
    template: z.literal("flow"),
    ...base,
    steps: z.array(short(70)).describe("3 to 5 items"),
  }),
  compare: z.object({
    template: z.literal("compare"),
    ...base,
    before: z.object({ label: short(24), value: short(24) }),
    after: z.object({ label: short(24), value: short(24) }),
    note: short(140),
  }),
  terminal: z.object({
    template: z.literal("terminal"),
    ...base,
    lines: z
      .array(short(52))
      .describe(
        'The session, 9 to 13 lines. "$ command", "+ something that worked", "! something that failed", "# a thought"; any other line is plain output',
      ),
  }),
  essay: z.object({
    template: z.literal("essay"),
    ...base,
    deck: short(150).describe("The line under a magazine headline, one sentence"),
    quote: short(170).describe("The one sentence of the post people would underline"),
  }),
  poster: z.object({
    template: z.literal("poster"),
    ...base,
    lines: z
      .array(short(14))
      .describe("One statement broken into 3 to 5 lines of one or two short words each"),
    note: short(120).describe("The reason, in one small sentence"),
  }),
  diagram: z.object({
    template: z.literal("diagram"),
    ...base,
    lines: z.array(short(80)).describe('4 or 5 parts in order, each "Part name: what it does"'),
    note: short(130).describe("The part people get wrong"),
  }),
  sketch: z.object({
    template: z.literal("sketch"),
    ...base,
    lines: z.array(short(60)).describe("3 or 4 handwritten notes that lead from one to the next"),
    note: short(110).describe("What to remember, circled at the bottom"),
  }),
  stat: z.object({
    template: z.literal("stat"),
    ...base,
    value: short(6).describe("The number with its unit, like 3x, 72% or 40 ms"),
    lines: z
      .array(short(32))
      .describe('2 to 4 bars that back the number up, each "Label: number", all in one unit'),
    note: short(130).describe("What was measured, and how"),
  }),
  dialogue: z.object({
    template: z.literal("dialogue"),
    ...base,
    lines: z
      .array(short(120))
      .describe("4 lines: a question, its answer, the follow-up question, its answer"),
  }),
} satisfies Record<CardTemplate, z.ZodType<Card>>;

interface Style {
  cards: [CardTemplate, ...CardTemplate[]];
  writing: string;
  card: string;
}

export const STYLE_RULES: Record<PostStyle, Style> = {
  signal: {
    cards: ["insight", "code", "flow", "compare"],
    writing: `Style: a clear lesson, plainly told.
- 120 to 200 words in short paragraphs of one to three sentences.
- One idea, told through what happened, what was learned, and why it matters to other engineers.
- End with the takeaway.`,
    card: "Pick what fits: insight (2 to 4 short takeaways), code (a short, fresh, generic snippet of 12 lines or fewer, never from a private repo), flow (3 to 5 steps) or compare (a before and after).",
  },
  terminal: {
    cards: ["terminal"],
    writing: `Style: a build log, written the evening it happened.
- 90 to 160 words. Mostly short lines, each on its own, in the order things happened: what I ran, what I expected, what I got, what I tried next.
- Dry and exact. Sentence fragments are fine. Name the tools. Include the wrong turn; it is the point.
- No introduction and no moral. The last line is the one-line fix or the command that ended it.`,
    card: "The terminal session behind the story: real-looking commands and output for public tools only. Invent nothing that claims a result the post does not have.",
  },
  essay: {
    cards: ["essay"],
    writing: `Style: a short personal essay.
- 180 to 280 words in three to five full paragraphs. No lists, no one-line paragraphs, no dashes used as drama.
- Open in the middle of a scene: a time, a place, something on the screen. Let the technical idea arrive through it.
- Longer, calmer sentences than usual, with one short sentence where it counts. Reflective, never sentimental.
- End on an image or a thought that stays open, not on advice.`,
    card: "A magazine cover: a headline with some mystery, a deck that explains it, and the sentence people would underline.",
  },
  poster: {
    cards: ["poster"],
    writing: `Style: a blunt opinion.
- 60 to 110 words. Every sentence is its own line, with a blank line between. Most under ten words.
- Line one is the claim, stated flat. Then the strongest reason. Then the case where it is wrong, said honestly. Then the claim again, sharper.
- No hedging words, no "I think", no story. It must be a view a thoughtful engineer could disagree with, and it must be one the author's work supports.`,
    card: "The claim as a wall poster: 3 to 5 lines of one or two short words that read as one sentence.",
  },
  blueprint: {
    cards: ["diagram"],
    writing: `Style: a teardown of how something works.
- 150 to 240 words. One sentence on what it is and why it is worth opening up. Then 4 or 5 numbered parts ("1. ", "2. "), each a name and one or two sentences on what it does and what breaks without it.
- Precise and impersonal: present tense, exact verbs, no adjectives that do not measure anything.
- Close with the part people usually get wrong.`,
    card: "The same parts as a technical drawing, top to bottom, in the order data moves through them.",
  },
  chalk: {
    cards: ["sketch"],
    writing: `Style: explaining it to a friend who is smart but works on something else.
- 110 to 180 words. Talk: "you", contractions, a question you then answer.
- One everyday analogy, carried through the whole post, that really matches how the thing works. Say where the analogy stops working.
- No jargon without saying what it means in the same breath. Warm, a little playful, no emojis.`,
    card: "What you would scribble on a board while explaining it: 3 or 4 short notes, each leading to the next, and the thing to remember.",
  },
  numbers: {
    cards: ["stat"],
    writing: `Style: a number and what it means.
- 90 to 160 words. The first line is the number and what it measures, nothing else.
- Then what was compared with what and how it was measured, in plain words, including what makes the comparison unfair. Then what changed because of it, and what someone else should measure first.
- Use only numbers found in the material or in a public source you read. Never invent, round up or combine them. When nothing was measured, count something real in the material instead: attempts, steps, files, hours. Ratios and percentages are safer than absolute figures; leave out customer counts, revenue and traffic.`,
    card: "The one number, huge, over 2 to 4 bars with the figures behind it. Every figure must also be true in the post.",
  },
  dialogue: {
    cards: ["dialogue"],
    writing: `Style: questions people ask, answered straight.
- 120 to 200 words as three short exchanges. Questions on their own line, starting with "Q: ", in the words a skeptical colleague would use. Answers start with "A: " and take one to three sentences.
- The first question is the obvious one, the second is the objection, the third is the one nobody asks but should.
- Answers commit to a position and admit what is not known. No closing line after the last answer.`,
    card: "The two best exchanges, shortened so they can be read at a glance.",
  },
};

export const cardSchemaFor = (style: PostStyle) => {
  const [first, ...rest] = STYLE_RULES[style].cards.map((name) => CARD_SHAPES[name]);
  return rest.length
    ? (z.discriminatedUnion("template", [first, ...rest] as never) as unknown as z.ZodType<Card>)
    : (first as unknown as z.ZodType<Card>);
};
