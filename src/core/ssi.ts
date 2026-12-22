import { countTicks } from "./people.ts";
import type { Engagement, Post, Settings, Tick } from "./types.ts";

/**
 * An estimate of LinkedIn's Social Selling Index, which free accounts can no longer open.
 *
 * What LinkedIn says: which data feeds each of the four parts
 * (https://www.linkedin.com/help/sales-navigator/answer/a105145), and that each part is worth 25.
 * What it never said: the weights, where a signal stops counting, or how far back it looks. Those
 * are Herald's, set so that the few real scores people have published come out about right (they
 * are the cases in ssi.test.ts). So the answer is always a number and a range around it, and a
 * real score you type in, even an old one, pulls it to where it should be.
 */

const DAY = 86_400_000;
/** How far back activity counts. The usual reading of the score; LinkedIn does not say. */
export const WINDOW_DAYS = 90;
const WEEKS = WINDOW_DAYS / 7;

export type PillarName = "brand" | "find" | "insights" | "relationships";
export const PILLARS: Record<PillarName, string> = {
  brand: "Your professional brand",
  find: "Finding the right people",
  insights: "Engaging with insights",
  relationships: "Building relationships",
};
export const PILLAR_NAMES = Object.keys(PILLARS) as PillarName[];

/** What Herald read on your own LinkedIn pages. Activity is of the last 90 days. */
export interface SsiReading {
  at: number;
  profile: {
    photo: boolean;
    banner: boolean;
    headline: boolean;
    about: boolean;
    experience: boolean;
    education: boolean;
    skills: number;
    recommendations: number;
  };
  followers: number | null;
  connections: number | null;
  /** People who became connections. */
  newConnections: number | null;
  /** Requests of yours nobody answered yet. */
  pendingInvites: number | null;
  posts: number;
  reposts: number;
  /** Views of the posts above, together. */
  impressions: number;
  comments: number;
  reactions: number;
}

/** What Herald does not read, as you tell it. Null: not sure. All but the last three are per week. */
export interface SsiHabits {
  activeDays: number | null;
  searches: number | null;
  profileViews: number | null;
  messages: number | null;
  /** Of 100 messages, how many get an answer. */
  replyRate: number | null;
  groups: number | null;
  endorsements: number | null;
}
export const NO_HABITS: SsiHabits = {
  activeDays: null,
  searches: null,
  profileViews: null,
  messages: null,
  replyRate: null,
  groups: null,
  endorsements: null,
};

/** A real score you once saw. The parts are optional: many people only remember the total. */
export interface SsiScore {
  at: number;
  total: number;
  pillars: Record<PillarName, number> | null;
}

export interface SsiState {
  reading: SsiReading | null;
  habits: SsiHabits;
  real: SsiScore | null;
}

export interface Signal {
  label: string;
  /** What it was worked out from, in words. */
  detail: string;
  points: number;
  max: number;
  /** Nobody read it or told Herald: a typical value stands in, and the range is wider. */
  unknown: boolean;
}

export interface Pillar {
  name: PillarName;
  points: number;
  signals: Signal[];
}

export interface SsiEstimate {
  total: number;
  low: number;
  high: number;
  pillars: Pillar[];
  /** The real score moved the estimate. */
  anchored: boolean;
}

/** Quick at first, then each one counts less: `k` of them give 63%. */
const fade = (count: number, k: number) => 1 - Math.exp(-count / k);
/** For numbers that span from tens to thousands. `full` and more give 100%. */
const grow = (count: number, from: number, full: number) =>
  Math.min(1, Math.log1p(count / from) / Math.log1p(full / from));

const plural = (count: number, one: string, many = one === "search" ? "searches" : `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

interface Part extends Signal {
  /** How wide the guess behind it is, in points. */
  spread: number;
}

/** `share` is 0 to 1. A guess comes as [least, typical, most]. */
function part(
  label: string,
  max: number,
  share: number | [number, number, number],
  detail: string,
): Part {
  const guess = Array.isArray(share);
  const [low, mid, high] = guess ? share : [share, share, share];
  return {
    label,
    detail,
    max,
    points: max * mid,
    unknown: guess,
    // Least to most covers about four standard deviations.
    spread: (max * (high - low)) / 4,
  };
}

/**
 * A habit you told, or the range people like you fall in, with what you ticked in the People list.
 *
 * What you told already covers everything you do, the list included, so the two are never added:
 * the higher one counts. A typical value stands for what you do outside the list, so there the
 * ticked ones come on top. Either way a tick never lowers the estimate.
 */
function told(
  label: string,
  max: number,
  value: number | null,
  usual: [number, number, number],
  share: (value: number) => number,
  detail: (value: number) => string,
  ticked: {
    count: number;
    /** The count in the unit of the habit. */
    rate: number;
    unit: string;
    /** Together with a typical value, when that is not their sum. */
    join?: (typical: number, rate: number) => number;
  } = { count: 0, rate: 0, unit: "" },
): Part {
  const { count, rate, unit, join = (typical, more) => typical + more } = ticked;
  const list = `${plural(count, unit)} ticked in People`;
  if (value === null)
    return part(
      label,
      max,
      usual.map((typical) => share(join(typical, rate))) as [number, number, number],
      count ? `${list}, the rest a typical value` : "Not known, a typical value",
    );
  return rate > value
    ? part(label, max, share(rate), `${list}, more than you said`)
    : part(label, max, share(value), detail(value));
}

const PROFILE: {
  key: keyof SsiReading["profile"];
  label: string;
  weight: number;
  least: number;
}[] = [
  { key: "photo", label: "photo", weight: 2, least: 1 },
  { key: "banner", label: "banner", weight: 0.5, least: 1 },
  { key: "headline", label: "headline", weight: 1, least: 1 },
  { key: "about", label: "About", weight: 2.5, least: 1 },
  { key: "experience", label: "experience", weight: 3, least: 1 },
  { key: "education", label: "education", weight: 1, least: 1 },
  { key: "skills", label: "5 skills", weight: 2, least: 5 },
  { key: "recommendations", label: "a recommendation", weight: 2, least: 1 },
];

function profilePart(reading: SsiReading | null, profile: Settings["profile"]): Part {
  const label = "Complete profile";
  const total = PROFILE.reduce((sum, item) => sum + item.weight, 0);
  if (!reading) {
    // Herald's own copy says a little; the rest is open until your profile is read.
    const have = (profile.photo ? 2 : 0) + (profile.headline ? 1 : 0) + (profile.about ? 2.5 : 0);
    const most = (total - 5.5 + have) / total;
    return part(label, 16, [have / total, (have / total + most * 2) / 3, most], "Not read yet");
  }
  const missing = PROFILE.filter(({ key, least }) => Number(reading.profile[key]) < least);
  const lost = missing.reduce((sum, item) => sum + item.weight, 0);
  return part(
    label,
    16,
    (total - lost) / total,
    missing.length ? `Missing: ${missing.map((item) => item.label).join(", ")}` : "Nothing missing",
  );
}

export interface SsiInput {
  state: SsiState;
  profile: Settings["profile"];
  posts: Pick<Post, "status" | "doneAt">[];
  engagements: Pick<Engagement, "status" | "doneAt">[];
  /** What you ticked in the People list. */
  ticks: Tick[];
  now: number;
}

/** The parts of the score, each a list of signals, before any real score is considered. */
function measure({ state, profile, posts, engagements, ticks, now }: SsiInput) {
  const { reading, habits } = state;
  // What went out through Herald after the reading is added to it. Without one it is all there is.
  const since = Math.max(reading?.at ?? 0, now - WINDOW_DAYS * DAY);
  const sent = (items: SsiInput["posts"]) =>
    items.filter((item) => item.status === "done" && (item.doneAt ?? 0) > since).length;
  const newPosts = sent(posts);
  const newComments = sent(engagements);
  // The reading counts reactions, so only the ones after it are added. It sees none of the others.
  const ticked = countTicks(ticks, now - WINDOW_DAYS * DAY, since);
  const weekly = (count: number, unit: string) => ({ count, rate: count / WEEKS, unit });
  /** Exact with a reading; otherwise at least what Herald sent. */
  const counted = (
    label: string,
    max: number,
    read: number | undefined,
    added: number,
    usual: number,
    share: (count: number) => number,
    unit: (count: number) => string,
  ) =>
    read === undefined
      ? part(
          label,
          max,
          [share(added), share(added + usual), share(added + usual * 6)],
          added ? `${unit(added)} through Herald, others not read yet` : "Not read yet",
        )
      : part(label, max, share(read + added), `${unit(read + added)} in ${WINDOW_DAYS} days`);
  const size = (
    label: string,
    max: number,
    value: number | null | undefined,
    usual: [number, number, number],
    share: (count: number) => number,
    unit: string,
  ) =>
    value === null || value === undefined
      ? part(label, max, usual.map(share) as [number, number, number], "Not read yet")
      : part(label, max, share(value), plural(value, unit));

  const perWeek = (what: string) => (count: number) => `${count} ${what} a week`;
  const shared = reading ? reading.posts + reading.reposts : undefined;
  const { newConnections: accepted = null, pendingInvites: pending = null } = reading ?? {};
  const asked = (accepted ?? 0) + (pending ?? 0);
  const rate = accepted !== null && pending !== null && asked >= 5 ? accepted / asked : null;
  // Seven in ten accepted is as good as it gets for most people.
  const byRate = (value: number) => Math.min(1, value / 0.7);

  const pillars: Record<PillarName, Part[]> = {
    brand: [
      profilePart(reading, profile),
      told(
        "Skill endorsements",
        3,
        habits.endorsements,
        [0, 10, 60],
        (count) => fade(count, 15),
        (count) => plural(count, "endorsement"),
      ),
      counted(
        "Posts you publish",
        3,
        reading?.posts,
        newPosts,
        1,
        (n) => fade(n, 6),
        (n) => plural(n, "post"),
      ),
      size(
        "Followers",
        3,
        reading?.followers,
        [100, 500, 3000],
        (n) => grow(n, 100, 10_000),
        "follower",
      ),
    ],
    find: [
      told(
        "Days you are active",
        7,
        habits.activeDays,
        [1, 4, 7],
        (days) => Math.min(1, days / 7),
        perWeek("days"),
        {
          ...weekly(ticked.activeDays, "day"),
          // A day can be both ticked and typical, so only the other days are guessed.
          join: (typical, days) => days + (7 - days) * (typical / 7),
        },
      ),
      told(
        "People searches",
        6,
        habits.searches,
        [0, 2, 10],
        (count) => fade(count * WEEKS, 60),
        perWeek("searches"),
        weekly(ticked.searches, "search"),
      ),
      told(
        "Profiles you open",
        6,
        habits.profileViews,
        [0, 5, 20],
        (count) => fade(count * WEEKS, 100),
        perWeek("profiles"),
        weekly(ticked.profileViews, "profile"),
      ),
      part("Sales Navigator searches and saved leads", 6, 0, "Only with a paid seat"),
    ],
    insights: [
      counted(
        "Comments you write",
        6,
        reading?.comments,
        newComments,
        3,
        (n) => fade(n, 15),
        (n) => plural(n, "comment"),
      ),
      counted(
        "Reactions you leave",
        4,
        reading?.reactions,
        ticked.reactions,
        8,
        (n) => fade(n, 40),
        (n) => plural(n, "reaction"),
      ),
      counted(
        "Posts and reposts",
        4,
        shared,
        newPosts,
        1,
        (n) => fade(n, 10),
        (n) => plural(n, "share"),
      ),
      size(
        "Reach of your posts",
        5,
        reading?.impressions,
        [0, 200, 5000],
        (n) => grow(n, 100, 10_000),
        "impression",
      ),
      told(
        "Messages and replies",
        4,
        habits.messages,
        [0, 3, 20],
        (count) => fade(count * WEEKS, 60) * (0.4 + 0.6 * ((habits.replyRate ?? 40) / 100)),
        (count) =>
          `${count} a week, ${habits.replyRate === null ? "about 40" : habits.replyRate}% answered`,
        weekly(ticked.messages, "message"),
      ),
      told(
        "Groups",
        2,
        habits.groups,
        [0, 1, 8],
        (count) => fade(count, 4),
        (count) => plural(count, "group"),
        { count: ticked.groups, rate: ticked.groups, unit: "group" },
      ),
    ],
    relationships: [
      size(
        "Connections",
        16,
        reading?.connections,
        [150, 500, 2000],
        (n) => grow(n, 50, 2000),
        "connection",
      ),
      rate === null
        ? part("Requests people accept", 9, [0.3, 0.65, 1], "Too few requests to tell")
        : {
            // Some of the new connections asked you, so the true rate is this or lower.
            ...part(
              "Requests people accept",
              9,
              [byRate(rate * 0.5), byRate(rate * 0.85), byRate(rate)],
              `${accepted} new in ${WINDOW_DAYS} days, ${pending} unanswered`,
            ),
            unknown: false,
          },
    ],
  };
  return pillars;
}

/** How far off the weights themselves can put a part, in points. */
const WEIGHTS_OFF = 2.5;
/** How fast a real score stops saying much: what a part can move in a month, in points. */
const DRIFT: Record<PillarName, number> = { brand: 1, find: 2.5, insights: 3, relationships: 1 };

export function estimateSsi(input: SsiInput): SsiEstimate {
  const { real } = input.state;
  const parts = measure(input);
  const months = real ? Math.max(0, input.now - real.at) / (30 * DAY) : 0;
  const pillars = PILLAR_NAMES.map((name) => {
    const signals = parts[name];
    return {
      name,
      signals,
      points: signals.reduce((sum, item) => sum + item.points, 0),
      variance: signals.reduce((sum, item) => sum + item.spread ** 2, WEIGHTS_OFF ** 2),
      drift: DRIFT[name] ** 2 * months,
    };
  });
  // The estimate and the real score are two measurements of the same thing. Each pulls as much as
  // it can be trusted: a fresh real score wins, and an old one leaves room for what changed.
  if (real?.pillars) {
    for (const pillar of pillars) {
      const trust = pillar.variance / (pillar.variance + 0.25 + pillar.drift);
      pillar.points += trust * (real.pillars[pillar.name] - pillar.points);
      pillar.variance *= 1 - trust;
    }
  } else if (real) {
    const off = real.total - pillars.reduce((sum, item) => sum + item.points, 0);
    const spread = pillars.reduce((sum, item) => sum + item.variance + item.drift, 0.25);
    for (const pillar of pillars) {
      const trust = pillar.variance / spread;
      pillar.points += trust * off;
      pillar.variance *= 1 - trust;
    }
  }
  for (const pillar of pillars) pillar.points = Math.min(25, Math.max(0, pillar.points));
  const total = pillars.reduce((sum, item) => sum + item.points, 0);
  // Parts tend to be wrong together, so the range is wider than for four separate errors.
  const each = pillars.reduce((sum, item) => sum + item.variance, 0);
  const together = pillars.reduce((sum, item) => sum + Math.sqrt(item.variance), 0) ** 2;
  const off = 1.3 * Math.sqrt(0.7 * each + 0.3 * together);
  return {
    total: Math.round(total),
    low: Math.max(0, Math.round(total - off)),
    high: Math.min(100, Math.round(total + off)),
    pillars: pillars.map(({ name, points, signals }) => ({
      name,
      points,
      signals: signals.map(({ label, detail, points, max, unknown }) => ({
        label,
        detail,
        points,
        max,
        unknown,
      })),
    })),
    anchored: real !== null,
  };
}
