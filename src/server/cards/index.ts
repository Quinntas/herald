import type { Card } from "../../core/types.ts";
import { blueprint } from "./blueprint.ts";
import { chalk } from "./chalk.ts";
import { dialogue } from "./dialogue.ts";
import { essay } from "./essay.ts";
import { numbers } from "./numbers.ts";
import { poster } from "./poster.ts";
import type { Author } from "./shared.ts";
import { signal } from "./signal.ts";
import { terminal } from "./terminal.ts";

export { CARD_HEIGHT, CARD_WIDTH } from "./shared.ts";

/**
 * The image on every post, drawn from HTML. Each style has its own file, typeface and composition,
 * all on dark paper. Everything is escaped; the words come from the draft you can edit.
 */
export function cardHtml(card: Card, author: Author): string {
  switch (card.template) {
    case "terminal":
      return terminal(card, author);
    case "essay":
      return essay(card, author);
    case "poster":
      return poster(card, author);
    case "diagram":
      return blueprint(card, author);
    case "sketch":
      return chalk(card, author);
    case "stat":
      return numbers(card, author);
    case "dialogue":
      return dialogue(card, author);
    default:
      return signal(card, author);
  }
}
