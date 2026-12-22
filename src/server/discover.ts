import type { EngageKind, EngageSettings } from "../core/types.ts";
import { pageName } from "../core/follow.ts";
import { BrowserError, type Reader } from "./browser.ts";
import { readDiscussion, type PageFacts } from "./discussion.ts";
import { FEED_URL, topicSearchUrl, type FeedPost } from "./hiring.ts";
import {
  LinkedInBusy,
  parseNewsletter,
  parsePosts,
  postedFromUrl,
  readPage,
  type Listed,
} from "./pages.ts";

/**
 * Finds LinkedIn posts and articles that already have a conversation. Signed in, Herald's Firefox
 * reads your feed, searches your topics and opens the companies you follow. Signed out, or when
 * that is not enough, public pages do:
 *
 * Posts: the pages you follow list their latest posts with comment counts, and the busiest people
 * on them lead to more of their own posts. Articles: newsletters list their editions, and every
 * article links to about ten on the same subject.
 *
 * No language model searches. A model asked to search the web finds mostly profiles and old posts,
 * and a small one gives up and returns nothing. The model only chooses among what is found here.
 */

const DAY = 86_400_000;

export interface Discovery {
  /** Enough comments, recent enough, never answered. People first, then the liveliest. */
  found: Listed[];
  /** How many posts or articles were looked at, and the most comments on a recent one. */
  seen: number;
  most: number;
  pages: number;
  /** LinkedIn told Herald to slow down before it was done. */
  busy: boolean;
  /** Pages worth starting from next time. */
  learned: string[];
}

const STOP = new Set(
  "a an and the of in on for to with from by is are how what why when".split(" "),
);
const stem = (word: string) => word.toLowerCase().replace(/(ing|ion|s|ed)$/, "");
export function closeness(text: string, topics: string[]): number {
  const words = new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem));
  let best = 0;
  for (const topic of topics) {
    const parts = (topic.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w));
    if (!parts.length) continue;
    best = Math.max(best, parts.filter((part) => words.has(stem(part))).length / parts.length);
  }
  return best;
}

const shuffled = <T>(items: T[]): T[] =>
  items
    .map((item) => ({ item, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);

export async function discover(input: {
  kind: EngageKind;
  settings: EngageSettings;
  /** Addresses already answered or skipped. */
  skip: Set<string>;
  /** Pages that led somewhere on earlier searches. */
  learned: string[];
  /** How posts already answered begin, as `opening` gives it: one post has several addresses. */
  skipTexts?: Set<string>;
  report: (done: number, total: number, step: string) => void;
  /** Herald's signed-in Firefox. */
  reader?: Reader | null;
  maxPages?: number;
}): Promise<Discovery> {
  const { kind, settings, skip, skipTexts, report, reader } = input;
  const maxPages = input.maxPages ?? (reader ? 40 : 26);
  const oldest = Date.now() - settings.maxAgeDays * DAY;
  const all = new Map<string, Listed>();
  const learned = new Set<string>();
  const result: Discovery = { found: [], seen: 0, most: 0, pages: 0, busy: false, learned: [] };
  const avoid = settings.avoid.map((word) => word.toLowerCase());

  const fits = (item: Listed) =>
    item.comments >= settings.minComments &&
    (item.postedAt === null || item.postedAt >= oldest) &&
    !skip.has(item.url) &&
    !skipTexts?.has(opening(item.text)) &&
    !avoid.some((word) => item.text.toLowerCase().includes(word));
  const fit = () => [...all.values()].filter(fits);
  const add = (items: Listed[]) => {
    for (const item of items) {
      if (!all.has(item.url)) all.set(item.url, item);
      if (item.postedAt === null || item.postedAt >= oldest)
        result.most = Math.max(result.most, item.comments);
    }
  };
  // Signed in, a search is usually done well before the most pages it may read.
  const usual = !reader ? maxPages : kind === "post" ? 16 : 24;
  const step = (what: string) => {
    const ready = fit().length;
    report(result.pages, usual, `${what} · ${ready} busy enough so far`);
  };

  const pages = [...new Set([...shuffled(settings.follow), ...shuffled(input.learned)])];
  /** Pages only members see. One that fails is left out; the others still count. */
  const members = async (places: { url: string; name: string; most: number }[]) => {
    const posts: FeedPost[] = [];
    if (!reader) return posts;
    const until = Date.now() + 5 * 60_000;
    for (const place of places) {
      if (Date.now() > until) break;
      step(`Reading ${place.name}`);
      const batch = await reader.posts(place.url, { most: place.most, until }).catch((error) => {
        // Signed out halfway: the rest would fail too, so the search starts over as a visitor.
        if (error instanceof BrowserError) throw error;
        console.error(`[herald] could not read ${place.name}:`, String(error));
        return [];
      });
      result.pages += 1;
      posts.push(...batch);
      if (kind === "post") add(batch.filter((post) => post.postedAt !== null).map(asListed));
    }
    return posts;
  };
  const visit = reader?.visit;
  const topics = shuffled(settings.topics).slice(0, 6);

  try {
    if (kind === "post") {
      const companies = pages.filter((path) => path.startsWith("company/")).slice(0, 8);
      await members([
        { url: FEED_URL, name: "your feed", most: 60 },
        ...topics.map((topic) => ({
          url: topicSearchUrl(topic, kind, settings.maxAgeDays),
          name: `posts about “${topic}”`,
          most: 24,
        })),
        ...companies.map((path) => ({
          url: `https://www.linkedin.com/${path}/posts/?feedView=all`,
          name: pageName(path),
          most: 12,
        })),
      ]);
      const read = async (path: string) => {
        const html = await readPage(
          path.startsWith("http") ? path : `https://www.linkedin.com/${path}`,
          visit,
        );
        result.pages += 1;
        const items = html ? await parsePosts(html) : [];
        add(items);
        return items;
      };
      const visited = new Set<string>();
      // With plenty found signed in, the public pages add little.
      const plenty = () => Boolean(reader) && fit().length >= 25;
      for (const path of pages.slice(0, 18)) {
        if (result.pages >= maxPages || plenty()) break;
        if (reader && companies.includes(path)) continue;
        step(`Reading ${pageName(path)}`);
        visited.add(path);
        await read(path);
      }
      // The liveliest people on your topics: each one's post lists ten more of theirs.
      const people = [...all.values()]
        .filter((item) => item.person && !visited.has(item.url))
        .sort(
          (a, b) =>
            closeness(b.text, settings.topics) - closeness(a.text, settings.topics) ||
            b.comments - a.comments,
        );
      const met = new Set<string>();
      for (const item of people) {
        if (result.pages >= maxPages || met.size >= 8 || plenty()) break;
        if (met.has(item.author)) continue;
        met.add(item.author);
        step(`Reading ${item.author}'s posts`);
        const items = await read(item.url);
        if (items.some((other) => other.author === item.author && fits(other)))
          learned.add(item.url);
      }
    } else {
      const shared = await members(
        topics.map((topic) => ({
          url: topicSearchUrl(topic, kind, settings.maxAgeDays),
          name: `articles about “${topic}”`,
          most: 24,
        })),
      );
      // Newsletters first: one page gives eight editions and their counts.
      const articles = shared
        .sort((a, b) => b.comments - a.comments)
        .flatMap((post) => post.article ?? []);
      const newness = new Map<string, number>();
      for (const path of pages) {
        if (path.includes("/pulse/")) {
          articles.push(path);
          continue;
        }
        if (result.pages >= maxPages * 0.6) continue;
        step(`Reading ${pageName(path)}`);
        const html = await readPage(`https://www.linkedin.com/${path}`, visit);
        result.pages += 1;
        if (!html) continue;
        const editions = (await parseNewsletter(html)).slice(0, 4);
        add(editions);
        for (const [index, item] of editions.entries()) newness.set(item.url, 1 - index * 0.3);
      }
      // Then the articles themselves, closest to your topics first. Each links to ten more.
      const opened = new Set<string>();
      const waiting = new Map<string, number>();
      const wait = (url: string) => {
        if (!opened.has(url) && !waiting.has(url))
          waiting.set(
            url,
            closeness(decodeURIComponent(url.split("/pulse/")[1] ?? ""), settings.topics),
          );
      };
      for (const url of articles) wait(url);
      for (const item of all.values()) if (item.comments >= settings.minComments) wait(item.url);
      // A newsletter lists its newest edition first, and only the new ones are recent enough.
      for (const [url, near] of waiting) waiting.set(url, near + (newness.get(url) ?? 0));
      const ready = () => fit().filter((item) => opened.has(item.url)).length;
      while (waiting.size && result.pages < maxPages && ready() < 8) {
        const [url] = [...waiting].sort((a, b) => b[1] - a[1])[0] as [string, number];
        waiting.delete(url);
        opened.add(url);
        step("Opening articles on your topics");
        const facts = await readDiscussion(url, visit).catch((error: unknown) => {
          if (error instanceof LinkedInBusy) throw error;
          return null;
        });
        result.pages += 1;
        if (!facts) {
          all.delete(url);
          continue;
        }
        all.set(url, listed(url, facts));
        if (facts.publishedAt && facts.publishedAt >= oldest) {
          result.most = Math.max(result.most, facts.comments);
          if (facts.comments >= settings.minComments && !skip.has(url))
            learned.add(facts.newsletter ?? url);
        }
        for (const link of facts.links) if (link.includes("/pulse/")) wait(link);
      }
      // A date is known only for opened articles, and an old one must not slip through.
      for (const url of all.keys()) if (!opened.has(url)) all.delete(url);
    }
  } catch (error) {
    if (!(error instanceof LinkedInBusy)) throw error;
    result.busy = true;
  }

  result.seen = all.size;
  result.learned = [...learned];
  const texts = new Set<string>();
  const once = (item: Listed) => {
    const key = `${item.author}|${item.text.replace(/\s+/g, " ").slice(0, 90)}`;
    return !texts.has(key) && Boolean(texts.add(key));
  };
  result.found = fit()
    .filter(once)
    .filter((item) => kind === "article" || (item.postedAt ?? postedFromUrl(item.url)) !== null)
    .map((item) => ({ item, near: closeness(item.text, settings.topics) }))
    .sort(
      (a, b) =>
        b.near - a.near ||
        Number(b.item.person) - Number(a.item.person) ||
        b.item.comments - a.item.comments,
    )
    .map(({ item }) => item);
  return result;
}

/** How a post begins, to know it again under another address. */
export const opening = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 80);

const asListed = (post: FeedPost): Listed => ({
  url: post.url,
  author: post.poster.name,
  person: post.poster.url.includes("/in/"),
  text: post.text,
  comments: post.comments,
  likes: post.likes,
  postedAt: post.postedAt,
});

const listed = (url: string, facts: PageFacts): Listed => ({
  url,
  author: facts.author ?? "",
  person: true,
  text: [facts.title, facts.text].filter(Boolean).join("\n\n"),
  comments: facts.comments,
  likes: facts.likes,
  postedAt: facts.publishedAt,
});
