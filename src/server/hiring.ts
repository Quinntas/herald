import { cleanUrl } from "../core/posts.ts";
import type { Poster, Settings } from "../core/types.ts";
import { applyEmails, ROLE, TECH } from "./jobs.ts";
import { postedFromUrl } from "./pages.ts";

/**
 * Hiring posts: people writing "we're hiring" in the feed, which LinkedIn Jobs never lists. They
 * show only to members, so Herald reads them in its own signed-in Firefox, from your feed and from
 * post searches. This file turns what the page holds into posts; browser.ts does the reading.
 * The comment search reads posts the same way, so they carry their comment counts too.
 */

/** A post card as the page shows it. */
export interface RawCard {
  /** LinkedIn's name for the card on the page. It leads to the post's address. */
  key: string;
  author: string;
  authorUrl: string;
  /** Everything above the text: who liked it, the author's headline, the age. */
  head: string;
  text: string;
  /** The counts as shown: "", "35", "1,204". */
  comments: string;
  likes: string;
  /** The article it shares, if any. */
  article: string;
}

export interface FeedPost {
  id: string;
  url: string;
  text: string;
  postedAt: number | null;
  poster: Poster;
  comments: number;
  likes: number;
  article: string | null;
}

/** "1,204" and "1.2K" as numbers. */
export function countOf(shown: string): number {
  const [, digits = "", unit = ""] = shown.match(/(\d[\d.,]*)\s*([KM]?)/i) ?? [];
  if (!unit) return Number(digits.replace(/\D/g, "")) || 0;
  return Math.round(Number(digits.replace(",", ".")) * (/k/i.test(unit) ? 1e3 : 1e6)) || 0;
}

export interface PostLinks {
  /** Card key to post id. */
  ids: Map<string, string>;
  /** Post id to its public address. */
  urls: Map<string, string>;
}

/** The cards do not link to themselves; the data LinkedIn sends along with them does. */
export function collectLinks(payload: string, links: PostLinks) {
  // The same data comes plain in responses and escaped inside the first page.
  const text = payload.replaceAll("\\", "");
  // Posts with a video carry its details in between.
  for (const match of text.matchAll(
    /feedControlMenu([\w-]+?)FeedType_\w+"(?:(?!feedControlMenu)[\s\S]){0,2500}?"activityId":"(\d{19})"/g,
  ))
    links.ids.set(match[1] ?? "", match[2] ?? "");
  for (const match of text.matchAll(
    /"activityId":"(\d{19})"[^[\]]{0,160}?"postSlugUrl":"(https:[^"]+)"/g,
  ))
    links.urls.set(match[1] ?? "", match[2] ?? "");
}

const NOT_HEADLINE =
  /^[•\s]*(feed post|follow(ing)?|connect|message|promoted|visit my website|view my (services|website|portfolio|blog)|book an appointment|premium|verified|•)$|^[•\s]*(1st|2nd|3rd\+?)$|^\d+\s?(m|h|d|w|mo|yr|min)\b|followers$/i;

/** Who wrote it: their headline and how far they are from you, from the lines above the text. */
export function readPoster(card: Pick<RawCard, "author" | "authorUrl" | "head">): Poster {
  const lines = card.head
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const at = lines.findLastIndex((line) => line.startsWith(card.author));
  const after = lines.slice(at + 1);
  const degree = (at < 0 ? "" : [lines[at], ...after].join("\n")).match(/•\s*(1st|2nd|3rd)/)?.[1];
  return {
    name: card.author,
    headline: after.find((line) => !NOT_HEADLINE.test(line))?.slice(0, 200) ?? "",
    url: card.authorUrl.replace(/[?#].*$/, ""),
    degree: degree ? (Number(degree[0]) as 1 | 2 | 3) : null,
  };
}

export function toPosts(cards: RawCard[], links: PostLinks): FeedPost[] {
  const seen = new Set<string>();
  const posts: FeedPost[] = [];
  for (const card of cards) {
    const text = card.text.trim();
    if (!text || !card.author || /^promoted$/im.test(card.head)) continue;
    // Recruiters repeat themselves; the same words from the same person are one opening.
    const same = `${card.author}|${text.replace(/\s+/g, " ").slice(0, 160)}`;
    if (seen.has(same)) continue;
    seen.add(same);
    const activity = links.ids.get(card.key);
    const poster = readPoster(card);
    const url = activity
      ? (links.urls.get(activity) ??
        `https://www.linkedin.com/feed/update/urn:li:activity:${activity}`)
      : poster.url;
    posts.push({
      id: activity ?? Bun.hash(same).toString(36),
      url,
      text,
      postedAt: activity ? postedFromUrl(`activity:${activity}`) : null,
      poster,
      comments: countOf(card.comments),
      likes: countOf(card.likes),
      article: cleanUrl(card.article),
    });
  }
  return posts;
}

/** Says someone is hiring, in English, Portuguese or Spanish. */
const HIRING =
  /\b(hiring|we.?re looking for|is looking for|looking for (an?|our|experienced|senior)|join (our|the) team|open (role|position)s?|job (opening|opportunity|alert)|(tech|remote|career|new|global) \w*\s?opportunit(y|ies)|apply (here|now|at|via)|send (me |us )?(your |a )?(cv|resume)|vagas?|estamos contratando|contratando|contrata-se|oportunidades?|venha fazer parte|envi(e|ar|em) (o |seu |o seu )?(cv|curr[ií]culo)|curr[ií]culo|buscamos|vacantes?|b[uú]squeda|postul(a|ate|arse))\b/iu;
/** Someone looking for a job rather than offering one. */
const SEEKING =
  /#?open ?to ?work\b|\b(i.?m|i am|estou|estoy) (currently |actively |atualmente |actualmente )?(open to|looking for (a |an |my )?(new|next|job|role|opportunit)|seeking|em busca|à procura|procurando|buscando|en b[uú]squeda)|recoloca[cç][aã]o/iu;

/** Posts name the field as often as the role: "Especialista de Software (Golang)". */
const FIELD =
  /\b(software|full[- ]?stack|back[- ]?end|front[- ]?end|python|typescript|javascript|node|java|golang|react|devs?|programa(dor|ção))\b/iu;

/** People write 𝗯𝗼𝗹𝗱 with lookalike letters; this turns them back into plain ones. */
export const plain = (text: string) => text.normalize("NFKC");

/** Cheap first look, so Claude only reads posts that may be openings. */
export const looksHiring = (post: string) => {
  const text = plain(post);
  return HIRING.test(text) && !SEEKING.test(text) && (ROLE.test(text) || FIELD.test(text));
};

/** Anything about jobs, offered or wanted. Wider than looksHiring: for lists that want none. */
export const aboutJobs = (post: string) => HIRING.test(plain(post)) || SEEKING.test(plain(post));

/** Orders posts so the most promising are read when there are too many. */
export function postRank(post: FeedPost, settings: Settings): number {
  const text = plain(post.text).toLowerCase();
  let score = Math.min(10, (text.match(TECH) ?? []).length);
  for (const query of settings.jobs.queries)
    if (
      query
        .toLowerCase()
        .split(/\s+/)
        .every((word) => text.includes(word))
    )
      score += 4;
  if (/remot[eoa]|home office|latam|brazil|brasil/i.test(text)) score += 4;
  if (settings.jobs.exclude.some((word) => word.trim() && text.includes(word.trim().toLowerCase())))
    score -= 4;
  if (applyEmails(post.text).length) score += 3;
  return score;
}

/** Posts or articles about a topic that people are talking about now, most relevant first. */
export const topicSearchUrl = (topic: string, kind: "post" | "article", maxAgeDays: number) =>
  `https://www.linkedin.com/search/results/content/?${new URLSearchParams({
    keywords: topic,
    datePosted: maxAgeDays <= 7 ? '"past-week"' : '"past-month"',
    sortBy: '"relevance"',
    ...(kind === "article" ? { contentType: '"articles"' } : {}),
  })}`;

/** Newest posts for a search, from the last day or week: older ones were seen by earlier scans. */
export const postSearchUrl = (search: string, days = 7) =>
  `https://www.linkedin.com/search/results/content/?${new URLSearchParams({
    keywords: search,
    datePosted: days <= 1 ? '"past-24h"' : '"past-week"',
    sortBy: '"date_posted"',
  })}`;

/** What the startup step looks for among posts, on top of your own searches. */
export const STARTUP_POSTS = [
  "hiring founding engineer remote",
  "startup hiring first engineer LATAM",
];
/** And the small company step. */
export const SMALL_POSTS = ["small team hiring senior engineer remote"];

export const FEED_URL = "https://www.linkedin.com/feed/";
