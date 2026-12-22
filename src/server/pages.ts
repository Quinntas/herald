import { htmlToText } from "./jobs.ts";

/**
 * Reads LinkedIn's public pages, the ones anyone sees signed out. Company and topic pages list
 * their latest posts, a person's post lists ten more of theirs, a newsletter lists its editions,
 * and all of them show the comment counts. So a handful of pages is enough to find conversations,
 * without a search engine and without opening every post.
 *
 * LinkedIn answers a visitor's burst with 429, so there is one queue for the whole app, a pause
 * between pages, and a longer one when it says to slow down.
 */

export const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

const GAP = 1_300;
let queue: Promise<unknown> = Promise.resolve();
let last = 0;
/** Until then LinkedIn is not asked again. */
let resting = 0;

export class LinkedInBusy extends Error {
  override name = "LinkedInBusy";
  constructor() {
    super("LinkedIn asked Herald to slow down");
  }
}

/** Another way to ask for a page: from inside Herald's Firefox, where LinkedIn rarely says wait. */
export type Visit = (url: string) => Promise<{ status: number; text: string } | null>;

/** Null when the page does not exist or is only for members. Throws when LinkedIn says wait. */
export function readPage(url: string, visit?: Visit | null): Promise<string | null> {
  const next = queue.then(async () => {
    if (visit) {
      const wait = last + GAP + Math.random() * 500 - Date.now();
      if (wait > 0) await Bun.sleep(wait);
      last = Date.now();
      const answer = await visit(url);
      if (answer?.status === 200) return answer.text;
      if (answer?.status === 404) return null;
    }
    for (const rest of [15_000, 40_000, 0]) {
      const wait = Math.max(last + GAP + Math.random() * 500, resting) - Date.now();
      if (wait > 0) await Bun.sleep(wait);
      last = Date.now();
      const response = await fetch(url, {
        headers: { "user-agent": UA, "accept-language": "en-US,en;q=0.9", accept: "text/html" },
        redirect: "follow",
        signal: AbortSignal.timeout(20_000),
      }).catch(() => null);
      if (response?.status === 429) {
        resting = Date.now() + rest;
        continue;
      }
      if (!response?.ok || /\/(authwall|login|uas)/.test(response.url)) return null;
      return response.text();
    }
    throw new LinkedInBusy();
  });
  queue = next.catch(() => {});
  return next;
}

/** One address per post or article: no country host, no tracking. */
export function cleanUrl(url: string): string | null {
  const plain = url.replaceAll(/%3A/gi, ":").replaceAll(/%2F/gi, "/");
  const feed = plain.match(/linkedin\.com\/feed\/update\/(urn:li:(?:activity|share|ugcPost):\d+)/i);
  if (feed) return `https://www.linkedin.com/feed/update/${feed[1]}`;
  const path = plain.match(
    /linkedin\.com\/(posts\/[\w%.-]+-(?:activity|share|ugcPost)-\d{19}(?:-[\w-]+)?|pulse\/[\w%.-]+)/i,
  )?.[1];
  // linkedin.com/pulse/topics is a listing, not an article.
  if (!path || /^pulse\/topics\b/.test(path)) return null;
  return `https://www.linkedin.com/${path}`;
}

export function linkedinLinks(html: string): string[] {
  const found = [...html.matchAll(/linkedin\.com\/(?:posts|pulse)\/[\w%.-]+/gi)]
    .map((match) => cleanUrl(match[0]))
    .filter((url): url is string => url !== null);
  return [...new Set(found)];
}

const idIn = (url: string) => url.match(/(?:activity|share|ugcPost)[-:](\d{19})/)?.[1] ?? null;

/** LinkedIn ids carry the moment they were made, so a post's age is known without opening it. */
export function postedFromUrl(url: string): number | null {
  const id = idIn(url);
  return id ? Number(BigInt(id) >> 22n) : null;
}

export interface Listed {
  url: string;
  author: string;
  /** A person rather than a company page. */
  person: boolean;
  text: string;
  comments: number;
  likes: number;
  postedAt: number | null;
}

/** The post cards on a company page, a topic page, or under someone's post. */
export async function parsePosts(html: string): Promise<Listed[]> {
  interface Raw {
    id: string;
    author: string[];
    person: boolean;
    text: string[];
    comments: number;
    likes: number;
  }
  const cards: Raw[] = [];
  const now = () => cards.at(-1);
  await new HTMLRewriter()
    .on("[data-activity-urn]", {
      element(element) {
        const id = element.getAttribute("data-activity-urn")?.match(/\d{19}/)?.[0] ?? "";
        cards.push({ id, author: [], person: false, text: [], comments: 0, likes: 0 });
      },
    })
    .on('a[data-tracking-control-name$="feed-actor-name"]', {
      element(element) {
        const card = now();
        if (card && !card.author.length)
          card.person = /linkedin\.com\/in\//.test(element.getAttribute("href") ?? "");
      },
      text(chunk) {
        now()?.author.push(chunk.text);
      },
    })
    .on('[data-test-id="main-feed-activity-card__commentary"]', {
      text(chunk) {
        now()?.text.push(chunk.text);
      },
    })
    .on("[data-num-comments]", {
      element(element) {
        const card = now();
        if (card) card.comments = Number(element.getAttribute("data-num-comments")) || 0;
      },
    })
    .on("[data-num-reactions]", {
      element(element) {
        const card = now();
        if (card) card.likes = Number(element.getAttribute("data-num-reactions")) || 0;
      },
    })
    .transform(new Response(html))
    .text();
  const links = new Map(linkedinLinks(html).map((url) => [idIn(url), url]));
  const seen = new Set<string>();
  return cards
    .filter((card) => card.id && !seen.has(card.id) && seen.add(card.id))
    .map((card) => {
      const url =
        links.get(card.id) ?? `https://www.linkedin.com/feed/update/urn:li:activity:${card.id}`;
      return {
        url,
        author: htmlToText(card.author.join("")).replace(/\s+/g, " ").trim(),
        person: card.person,
        text: htmlToText(card.text.join("")).trim(),
        comments: card.comments,
        likes: card.likes,
        postedAt: postedFromUrl(url),
      };
    });
}

/** The editions on a newsletter page, newest first. Their dates show only on the article itself. */
export async function parseNewsletter(html: string): Promise<Listed[]> {
  const items: { url: string; title: string[]; author: string[]; count: string[] }[] = [];
  await new HTMLRewriter()
    .on("a.share-article__title-link", {
      element(element) {
        const url = cleanUrl(element.getAttribute("href") ?? "") ?? "";
        items.push({ url, title: [], author: [], count: [] });
      },
      text(chunk) {
        items.at(-1)?.title.push(chunk.text);
      },
    })
    .on(".share-article__subtitle", {
      text(chunk) {
        items.at(-1)?.author.push(chunk.text);
      },
    })
    .on('[data-tracking-control-name$="social-action-comments-count"]', {
      text(chunk) {
        items.at(-1)?.count.push(chunk.text);
      },
    })
    .transform(new Response(html))
    .text();
  return items
    .filter((item) => item.url)
    .map((item) => ({
      url: item.url,
      author: htmlToText(item.author.join(""))
        .replace(/ on LinkedIn\s*$/, "")
        .trim(),
      person: true,
      text: htmlToText(item.title.join("")).trim(),
      comments: Number(item.count.join("").replace(/[^\d]/g, "")) || 0,
      likes: 0,
      postedAt: null,
    }));
}

export const newsletterIn = (html: string): string | null => {
  const path = html.match(/linkedin\.com\/(newsletters\/[\w%-]+-\d{12,})/)?.[1];
  return path ?? null;
};
