import { WINDOW_DAYS, type SsiReading } from "../core/ssi.ts";
import { countOf } from "./hiring.ts";

/**
 * Turns your own LinkedIn pages, as text, into the numbers the SSI estimate needs. browser.ts
 * opens the pages; nothing here touches the network. Like the rest of Herald's reading, it
 * expects LinkedIn in English.
 */

export interface RawProfile {
  /** Titles of the sections: "About", "Skills (62)". */
  headings: string[];
  text: string;
  photo: boolean;
  banner: boolean;
}

export interface RawPages {
  profile: RawProfile;
  connections: string;
  sent: string;
  /** Text of each card, newest first. */
  posts: string[];
  comments: string[];
  reactions: string[];
}

const DAY = 86_400_000;
const UNIT: Record<string, number> = { m: 0, h: 0, d: 1, w: 7, mo: 30, yr: 365 };
/** "20h", "6mo": a time as LinkedIn shows it, in days. Rounded down, as LinkedIn does. */
const daysOf = (count = "", unit = "") => Number(count) * (UNIT[unit] ?? 365);

/** On a card the age ends in a dot: "20h •", "1yr • Edited •". */
const CARD_AGE = /^(\d+)\s?(mo|yr|m|h|d|w)\s*•/m;
/** Under a comment it stands alone. */
const COMMENT_AGE = /^(\d+)\s?(mo|yr|m|h|d|w)(\s*\(?edited\)?)?\s*$/im;

export function cardDays(card: string): number | null {
  const [, count, unit] = card.match(CARD_AGE) ?? [];
  return count ? daysOf(count, unit) : null;
}

/**
 * How many cards from the top belong to the window. A repost and a reaction show the age of the
 * post they are about, not their own. The list is newest first, so everything above a recent card
 * is recent too.
 */
export const recentCards = (cards: string[]) =>
  cards.slice(0, cards.findLastIndex((card) => (cardDays(card) ?? 1e4) < WINDOW_DAYS) + 1);

/** Your comments on one card, by age. Other people's are shown around them. */
export function commentDays(card: string): number[] {
  return card
    .split(/^.*•\s*You\s*$/m)
    .slice(1)
    .flatMap((block) => {
      const [, count, unit] = block.match(COMMENT_AGE) ?? [];
      return count ? [daysOf(count, unit)] : [];
    });
}

/** The age that counts on your list of comments: your newest comment, not the post under it. */
export const commentedDays = (card: string) => {
  const days = commentDays(card);
  return days.length ? Math.min(...days) : cardDays(card);
};

/** When each person listed became a connection. */
export const connectedAt = (text: string) =>
  [...text.matchAll(/^Connected on (\w+ \d{1,2}, \d{4})\s*$/gm)].flatMap(([, date]) => {
    const at = Date.parse(date ?? "");
    return Number.isNaN(at) ? [] : [at];
  });

const amount = (text: string, pattern: RegExp) => {
  const shown = text.match(pattern)?.[1];
  return shown ? countOf(shown) : null;
};

const REPOST = /^.*\breposted this\s*$/m;

export function toReading(pages: RawPages, now: number): SsiReading {
  const { profile } = pages;
  const section = (name: string) =>
    profile.headings.find((heading) => new RegExp(`^${name}( \\(\\d+\\))?$`).test(heading.trim()));
  const shared = recentCards(pages.posts);
  const own = shared.filter((card) => !REPOST.test(card.split(CARD_AGE)[0] ?? ""));
  const skills = section("Skills");
  return {
    at: now,
    profile: {
      photo: profile.photo,
      banner: profile.banner,
      // Under the name on every activity page and on the profile. LinkedIn asks for one to join.
      headline: true,
      about: Boolean(section("About")),
      experience: Boolean(section("Experience")),
      education: Boolean(section("Education")),
      // Few skills are listed without a number.
      skills: skills ? (amount(skills, /\((\d+)\)/) ?? 1) : 0,
      recommendations: section("Recommendations")
        ? (amount(profile.text, /^Received \((\d+)\)/m) ?? 0)
        : 0,
    },
    followers: amount(profile.text, /^([\d.,]+\s?[KM]?) followers?\s*$/m),
    connections:
      amount(pages.connections, /^([\d.,]+) connections?\s*$/m) ??
      amount(profile.text, /^([\d.,]+)\+? connections?\s*$/m),
    newConnections: /^[\d.,]+ connections?\s*$/m.test(pages.connections)
      ? connectedAt(pages.connections).filter((at) => at > now - WINDOW_DAYS * DAY).length
      : null,
    pendingInvites:
      amount(pages.sent, /^People \(?([\d.,]+)\)?\s*$/m) ??
      (/^Manage invitations\s*$/m.test(pages.sent) ? 0 : null),
    posts: own.length,
    reposts: shared.length - own.length,
    impressions: own.reduce(
      (sum, card) => sum + (amount(card, /^([\d.,]+\s?[KM]?) impressions?\s*$/m) ?? 0),
      0,
    ),
    comments: pages.comments.flatMap(commentDays).filter((days) => days < WINDOW_DAYS).length,
    reactions: recentCards(pages.reactions).length,
  };
}
