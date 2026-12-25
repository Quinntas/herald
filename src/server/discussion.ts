import { cleanUrl } from "../core/posts.ts";
import type { Reply } from "../core/types.ts";
import { htmlToText } from "./jobs.ts";
import { linkedinLinks, newsletterIn, parsePosts, readPage, type Visit } from "./pages.ts";

/**
 * Reads a LinkedIn post or article the way a signed-out visitor sees it. The page carries
 * structured data (JSON-LD) with the comment and like counts and, for posts, the top comments;
 * articles show their comments in the HTML. This is how Herald checks a conversation is really
 * going on before it drafts a reply, instead of trusting a search result.
 */

export interface PageFacts {
  comments: number;
  likes: number;
  author: string | null;
  /** The author's profile or page. */
  authorUrl: string | null;
  /** The address LinkedIn gives the post, whichever one opened it. */
  url: string | null;
  title: string | null;
  text: string | null;
  publishedAt: number | null;
  discussion: Reply[];
  /** Other posts and articles the page links to: more by the author, or on the subject. */
  links: string[];
  /** The newsletter an article belongs to, as "newsletters/…". */
  newsletter: string | null;
}

type Ld = Record<string, unknown>;

function count(node: Ld, action: "Comment" | "Like"): number | null {
  if (action === "Comment" && typeof node.commentCount === "number") return node.commentCount;
  const stats = Array.isArray(node.interactionStatistic) ? (node.interactionStatistic as Ld[]) : [];
  const stat = stats.find((item) => String(item.interactionType ?? "").includes(`${action}Action`));
  return typeof stat?.userInteractionCount === "number" ? stat.userInteractionCount : null;
}

const name = (value: unknown): string | null => {
  if (!value) return null;
  if (Array.isArray(value)) return name(value[0]);
  if (typeof value === "object" && "name" in (value as Ld)) return String((value as Ld).name);
  return typeof value === "string" ? value : null;
};

const address = (value: unknown): string | null => {
  const url = value && typeof value === "object" ? (value as Ld).url : null;
  // Visitors are shown the address of the author's country: "co.linkedin.com/in/…".
  return typeof url === "string"
    ? url
        .replace(/^https?:\/\/\w+\.linkedin\.com\//, "https://www.linkedin.com/")
        .replace(/[?#].*$/, "")
    : null;
};

/** Comments in the page markup, for articles whose structured data leaves them out. */
async function htmlComments(html: string): Promise<Reply[]> {
  const replies: Reply[] = [];
  let current: { author: string[]; text: string[] } | null = null;
  let field: "author" | "text" | null = null;
  const rewriter = new HTMLRewriter()
    .on("section.comment, article.comment, div.comment", {
      element(element) {
        current = { author: [], text: [] };
        replies.push(current as unknown as Reply);
        element.onEndTag(() => {
          current = null;
        });
      },
    })
    .on(".comment__author", {
      element(element) {
        field = "author";
        element.onEndTag(() => {
          field = null;
        });
      },
      text(chunk) {
        if (current && field === "author") current.author.push(chunk.text);
      },
    })
    .on(".comment__text", {
      element(element) {
        field = "text";
        element.onEndTag(() => {
          field = null;
        });
      },
      text(chunk) {
        if (current && field === "text") current.text.push(chunk.text);
      },
    });
  await rewriter.transform(new Response(html)).text();
  return (replies as unknown as { author: string[]; text: string[] }[])
    .map((reply) => ({
      author: htmlToText(reply.author.join("")),
      text: htmlToText(reply.text.join("")),
    }))
    .filter((reply) => reply.text.length > 0);
}

export async function readDiscussion(url: string, visit?: Visit | null): Promise<PageFacts | null> {
  const html = await readPage(url, visit);
  return html ? parseDiscussion(html) : null;
}

/** An article's own title and text. Its structured data mixes the title with the summary. */
async function articleParts(html: string): Promise<{ title: string; text: string } | null> {
  const title: string[] = [];
  const blocks: string[][] = [];
  await new HTMLRewriter()
    .on("h1.pulse-title", {
      text(chunk) {
        title.push(chunk.text);
      },
    })
    .on(".article-main__content", {
      element() {
        blocks.push([]);
      },
      text(chunk) {
        blocks.at(-1)?.push(chunk.text);
      },
    })
    .transform(new Response(html))
    .text();
  if (!title.length) return null;
  const text = blocks.map((block) => htmlToText(block.join("")).trim()).filter(Boolean);
  return { title: htmlToText(title.join("")).trim(), text: text.join("\n\n") };
}

/** Some posts, videos mostly, come without structured data. The page still shows the card. */
async function fromCard(html: string): Promise<PageFacts | null> {
  const card = (await parsePosts(html))[0];
  if (!card?.text) return null;
  return {
    comments: card.comments,
    likes: card.likes,
    author: card.author || null,
    authorUrl: null,
    url: card.url,
    title: null,
    text: card.text.slice(0, 6000),
    publishedAt: card.postedAt,
    discussion: tidy(await htmlComments(html)),
    links: linkedinLinks(html),
    newsletter: null,
  };
}

const tidy = (replies: Reply[]): Reply[] =>
  replies
    .slice(0, 12)
    .map((reply) => ({ author: reply.author.slice(0, 80), text: reply.text.slice(0, 700) }));

export async function parseDiscussion(html: string): Promise<PageFacts | null> {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((match) => {
      try {
        return JSON.parse(match[1] ?? "") as Ld;
      } catch {
        return null;
      }
    })
    .filter((node): node is Ld => node !== null)
    .flatMap((node) => (Array.isArray(node["@graph"]) ? (node["@graph"] as Ld[]) : [node]));
  const main = blocks.find((node) => count(node, "Comment") !== null);
  if (!main) return fromCard(html);
  const fromLd = (Array.isArray(main.comment) ? (main.comment as Ld[]) : [])
    .map((comment) => ({
      author: name(comment.author) ?? name(comment.creator) ?? "Someone",
      text: String(comment.text ?? "").trim(),
    }))
    .filter((reply) => reply.text);
  const discussion = tidy(fromLd.length ? fromLd : await htmlComments(html));
  const article = await articleParts(html);
  const text =
    article?.text || String(main.articleBody ?? main.text ?? main.description ?? "").trim();
  const published = Date.parse(String(main.datePublished ?? ""));
  return {
    comments: count(main, "Comment") ?? 0,
    likes: count(main, "Like") ?? 0,
    author: name(main.author) ?? name(main.creator),
    authorUrl: address(main.author) ?? address(main.creator),
    url: cleanUrl(String(main["@id"] ?? "")),
    title: article?.title ?? null,
    text: text ? text.slice(0, 6000) : null,
    publishedAt: Number.isNaN(published) ? null : published,
    discussion,
    links: linkedinLinks(html),
    newsletter: newsletterIn(html),
  };
}
