import { describe, expect, test } from "bun:test";
import {
  countOf,
  collectLinks,
  looksHiring,
  readPoster,
  toPosts,
  type PostLinks,
} from "./hiring.ts";
import { shortlist } from "./jobs.ts";

const card = (over: object = {}) => ({
  key: "Ab-1_x",
  author: "Ana Souza",
  authorUrl: "https://www.linkedin.com/in/ana-souza/?trk=feed",
  head: "Feed post\n\nRui Lima likes this\n\nAna Souza\n\n • 2nd\n\nTech Recruiter | LATAM\n\n1w • \n\nFollow\n",
  text: "We're hiring a Senior Backend Engineer",
  comments: "1,204",
  likes: "",
  article: "https://www.linkedin.com/pulse/why-agents-fail-ana-x1/?trk=feed",
  ...over,
});

describe("hiring posts", () => {
  test("a card finds its address in the data sent with the page, plain or escaped", () => {
    const data =
      '"feedControlMenuAb-1_xFeedType_MAIN_FEED","viewerProfileId":"x","threadUrn":{"activityUrn":{"activityId":"7540862095177805825"}}} {"activityId":"7540862095177805825"}}},"prioritizedProfileId":null,"postSlugUrl":"https://www.linkedin.com/posts/ana_hiring-share-7540862094406152193-axhI"';
    for (const payload of [data, data.replaceAll('"', '\\"')]) {
      const links: PostLinks = { ids: new Map(), urls: new Map() };
      collectLinks(payload, links);
      const [post] = toPosts([card()], links);
      expect(post?.id).toBe("7540862095177805825");
      expect(post?.url).toBe(
        "https://www.linkedin.com/posts/ana_hiring-share-7540862094406152193-axhI",
      );
      expect(post).toMatchObject({
        comments: 1204,
        likes: 0,
        article: "https://www.linkedin.com/pulse/why-agents-fail-ana-x1",
      });
      expect(post?.postedAt).toBeGreaterThan(Date.parse("2026-01-01"));
    }
  });
  test("without an address it leads to the author, and repeats and ads are dropped", () => {
    const none: PostLinks = { ids: new Map(), urls: new Map() };
    const posts = toPosts(
      [card(), card({ key: "other" }), card({ text: "Buy", head: "Ana Souza\n\nPromoted\n" })],
      none,
    );
    expect(posts).toHaveLength(1);
    expect(posts[0]?.url).toBe("https://www.linkedin.com/in/ana-souza/");
  });
  test("the poster's headline and distance", () => {
    expect(readPoster(card())).toEqual({
      name: "Ana Souza",
      headline: "Tech Recruiter | LATAM",
      url: "https://www.linkedin.com/in/ana-souza/",
      degree: 2,
    });
    const following =
      "Ana Souza\n\n • Following\n\nIT Recruiter\n\nView my services\n\n1h • Edited • \n";
    expect(readPoster(card({ head: following }))).toMatchObject({
      headline: "IT Recruiter",
      degree: null,
    });
  });
  test("counts as LinkedIn shows them", () => {
    expect(["", "35", "1,204", "1.2K", "3M"].map(countOf)).toEqual([0, 35, 1204, 1200, 3_000_000]);
  });
  test("tells openings from people looking for work", () => {
    for (const text of [
      "🚨 VAGA ABERTA:\nEspecialista de Software (Golang)\nHome office\nPJ\nInteressados podem enviar o currículo",
      "GLOBAL TECH OPPORTUNITY | FULL STACK ENGINEERS | REMOTE | USD PAY",
      "We're Hiring: 3 Applied AI Engineers | Up to $80K USD/year (LATAM)",
      "¡Estamos contratando! Sr. Backend Engineer",
      "📢 𝗩𝗔𝗚𝗔 𝗔𝗕𝗘𝗥𝗧𝗔: 𝗗𝗲𝘀𝗲𝗻𝘃𝗼𝗹𝘃𝗲𝗱𝗼𝗿 𝗝𝗮𝘃𝗮",
    ])
      expect(looksHiring(text)).toBe(true);
    for (const text of [
      "I'm open to new remote opportunities in Full-Stack Development and AI Engineering!",
      "Estou em busca de recolocação como desenvolvedor backend",
      "How we cut the latency of our inference server",
    ])
      expect(looksHiring(text)).toBe(false);
  });
});

describe("shortlist", () => {
  const of = (source: "linkedin" | "hn", count: number) =>
    Array.from({ length: count }, () => ({ found: { source } }));
  const own = (items: { found: { source: string } }[]) =>
    items.filter((item) => item.found.source === "linkedin").length;
  test("keeps half for LinkedIn even when other boards rank higher", () => {
    const chosen = shortlist([...of("hn", 700), ...of("linkedin", 300)], 240);
    expect(chosen).toHaveLength(240);
    expect(own(chosen)).toBe(120);
  });
  test("gives unused places to the other side", () => {
    expect(own(shortlist([...of("hn", 40), ...of("linkedin", 300)], 240))).toBe(200);
    expect(shortlist([...of("hn", 700), ...of("linkedin", 30)], 240)).toHaveLength(240);
    expect(own(shortlist([...of("hn", 700), ...of("linkedin", 30)], 240))).toBe(30);
  });
});
