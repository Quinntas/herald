import { describe, expect, test } from "bun:test";
import { cardDays, commentDays, recentCards, toReading, type RawPages } from "./ssi.ts";

const NOW = Date.UTC(2026, 11, 22, 12);
const HEAD = "Feed post\n\nAna Souza";
/** Laid out like LinkedIn's cards in December 2026, with made-up people. */
const own = (age: string, views: string) =>
  `${HEAD}\n\n \n • You\n\nBackend Engineer\n\n${age} • \n\nI ran 3 tests.\n\n${views} impressions\n\nView analytics`;
const repost = (age: string) =>
  `${HEAD} reposted this\n\nRui Lima\n\n \n • 1st\n\nSRE\n\n${age} • Edited • \n\nHello\n\n12`;
const like = (age: string) => `${HEAD} likes this\n\nAcme\n\n${age} • \n\nNews\n\n19`;
const comment = (postAge: string, ...ages: string[]) =>
  `${HEAD} commented\n\nRui Lima\n\n \n • 2nd\n\nSRE\n\n${postAge} • \n\nFollow\n\nA post\n\n` +
  `Eva Reis\n • 3rd+\n\nDesigner\n\n1d\n\nNice\n\n` +
  ages
    .map((age) => `Ana Souza Verified Profile You\nAna Souza \n • You\n\nEngineer\n\n${age}\n\nYes`)
    .join("\n\n");

const pages = (over: Partial<RawPages> = {}): RawPages => ({
  profile: {
    headings: ["Ana Souza", "About", "Experience", "Education", "Skills (62)", "Recommendations"],
    text: "500+ connections\n\nActivity\n\n1,951 followers\n\nRecommendations\n\nReceived (2)\nGiven (1)\n\nAcme\n9 followers",
    photo: true,
    banner: false,
  },
  connections:
    "1,240 connections\n\nEva\n\nConnected on December 20, 2026\n\nRui\n\nConnected on October 1, 2026\n\nLia\n\nConnected on July 3, 2026",
  sent: "Manage invitations\n\nReceived\nSent\nPeople 4\n\nRui\n\nSent 1 hour ago",
  posts: [own("20h", "1,087"), repost("10mo"), own("2mo", "40"), repost("1yr")],
  comments: [comment("6d", "5h"), comment("1yr", "2w", "3mo"), comment("6mo", "6mo")],
  reactions: [like("3d"), like("6mo"), like("8mo")],
  ...over,
});

describe("ages", () => {
  test("a card's is the one under the author, not a number in the text", () => {
    expect(cardDays(own("20h", "5"))).toBe(0);
    expect(cardDays(repost("10mo"))).toBe(300);
    expect(cardDays("3h da manhã. O alerta dispara.")).toBeNull();
  });

  test("a comment's is its own, not the post's or someone else's", () => {
    expect(commentDays(comment("1yr", "2w", "3mo"))).toEqual([14, 90]);
    expect(commentDays(own("20h", "5"))).toEqual([]);
  });

  test("an old post reposted after a recent one counts as recent", () => {
    const list = [repost("10mo"), own("2mo", "4"), repost("1yr")];
    expect(recentCards(list)).toHaveLength(2);
    expect(recentCards([repost("1yr")])).toEqual([]);
  });
});

test("reads the numbers from the pages", () => {
  expect(toReading(pages(), NOW)).toEqual({
    at: NOW,
    profile: {
      photo: true,
      banner: false,
      headline: true,
      about: true,
      experience: true,
      education: true,
      skills: 62,
      recommendations: 2,
    },
    followers: 1951,
    connections: 1240,
    newConnections: 2,
    pendingInvites: 4,
    posts: 2,
    reposts: 1,
    impressions: 1127,
    comments: 2,
    reactions: 1,
  });
});

test("a page that did not load is unknown, not zero", () => {
  const read = toReading(pages({ connections: "", sent: "" }), NOW);
  expect(read).toMatchObject({ connections: 500, newConnections: null, pendingInvites: null });
});
