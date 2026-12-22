import type { OutreachItem, OutreachKind, Tick } from "./types.ts";

/**
 * The daily People list: whom to look up, what to react to and whom to write to. Herald prepares
 * and links; you do every click on LinkedIn, then tick it here.
 */

const DAY = 86_400_000;

/** How many of each a day has. Groups and endorsements come one at a time, once a week. */
export const PER_DAY: Record<OutreachKind, number> = {
  connect: 5,
  react: 3,
  message: 2,
  group: 1,
  endorse: 1,
};
/** Days something you did not get to stays on the list. A post is old news the next day. */
const STAYS: Record<OutreachKind, number> = {
  connect: 7,
  react: 1,
  message: 7,
  group: 7,
  endorse: 7,
};
/** More groups than this add nothing to the estimate. */
export const ENOUGH_GROUPS = 8;

/** The day on the clock where this runs: "2026-12-22". */
export const dayOf = (time: number) => new Date(time).toLocaleDateString("en-CA");

export const isCurrent = (
  { kind, createdAt }: Pick<OutreachItem, "kind" | "createdAt">,
  now: number,
) => dayOf(now) < dayOf(createdAt + STAYS[kind] * DAY);

/** What the SSI estimate takes from what you ticked. */
export interface Ticked {
  /** Different days with something ticked. */
  activeDays: number;
  searches: number;
  profileViews: number;
  messages: number;
  reactions: number;
  /** Of all time: you stay in a group. */
  groups: number;
}

/**
 * Looking someone up is one search and one profile. Asking for an endorsement is a message. The
 * connection requests themselves are left out: the weekly reading finds those.
 */
export function countTicks(ticks: Tick[], since: number, reactionsSince = since): Ticked {
  const recent = ticks.filter(({ at }) => at > since);
  const of = (...kinds: OutreachKind[]) => recent.filter(({ kind }) => kinds.includes(kind)).length;
  return {
    activeDays: new Set(recent.map(({ at }) => dayOf(at))).size,
    searches: of("connect"),
    profileViews: of("connect"),
    messages: of("message", "endorse"),
    reactions: ticks.filter(({ kind, at }) => kind === "react" && at > reactionsSince).length,
    groups: ticks.filter(({ kind }) => kind === "group").length,
  };
}

/** "Ana Souza 🚀 | Tech Recruiter, PMP" is searched for as "Ana Souza". */
export const plainPerson = (name: string) =>
  (name.split(/[|,(–—]| - /)[0] ?? "")
    .replace(/[^\p{L}\p{M}\p{N}\s.'’-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim() || name.trim();
export const firstName = (name: string) =>
  plainPerson(name)
    .split(" ")
    .find((word) => !/^(dr|dra|eng|prof|mr|mrs|ms)\.?$/i.test(word)) ?? name;

const search = (what: "people" | "groups", words: string) =>
  `https://www.linkedin.com/search/results/${what}/?${new URLSearchParams({ keywords: words })}`;
export const personSearchUrl = (name: string) => search("people", plainPerson(name));

/** Groups have short names: "AI agents in production" is looked for as "AI agents". */
export const groupWords = (topic: string) =>
  (topic.split(/\s(?:in|for|with|of|on|to|and|em|para|com|de|e)\s/i)[0] ?? topic)
    .split(/\s+/)
    .slice(0, 3)
    .join(" ");
export const groupSearchUrl = (topic: string) => search("groups", groupWords(topic));
