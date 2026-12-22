import { describe, expect, test } from "bun:test";
import {
  estimateSsi,
  NO_HABITS,
  type PillarName,
  type SsiInput,
  type SsiReading,
  type SsiState,
} from "./ssi.ts";
import type { Tick } from "./types.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 22);
const full: SsiReading["profile"] = {
  photo: true,
  banner: true,
  headline: true,
  about: true,
  experience: true,
  education: true,
  skills: 30,
  recommendations: 2,
};
const reading = (over: Partial<SsiReading> = {}): SsiReading => ({
  at: NOW,
  profile: full,
  followers: 900,
  connections: 900,
  newConnections: 30,
  pendingInvites: 5,
  posts: 1,
  reposts: 0,
  impressions: 100,
  comments: 2,
  reactions: 0,
  ...over,
});
const estimate = (state: Partial<SsiState>, over: Partial<SsiInput> = {}) =>
  estimateSsi({
    state: { reading: null, habits: NO_HABITS, real: null, ...state },
    profile: { headline: "", about: "", photo: null } as unknown as SsiInput["profile"],
    posts: [],
    engagements: [],
    ticks: [],
    now: NOW,
    ...over,
  });
const pillar = (result: ReturnType<typeof estimate>, name: PillarName) =>
  result.pillars.find((item) => item.name === name)?.points ?? NaN;

/** Published by the people who had them; each is one account, so the match is meant to be loose. */
describe("agrees with real scores", () => {
  // rafalszymanski.pl: "empty profile 10 to 15, then 20 to 21".
  test("an empty profile, then a complete one", () => {
    const bare = { ...full, banner: false, about: false, skills: 0, recommendations: 0 };
    const empty = pillar(estimate({ reading: reading({ profile: bare }) }), "brand");
    expect(empty).toBeGreaterThan(9);
    expect(empty).toBeLessThan(15);
    const complete = pillar(estimate({ reading: reading() }), "brand");
    expect(complete).toBeGreaterThan(18);
    expect(complete).toBeLessThan(22);
  });

  // Same author: a quiet summer gave 5; one post with over 10,000 views made it 9.7.
  test("one widely read post", () => {
    const quiet = pillar(
      estimate({ reading: reading({ posts: 0, impressions: 0, comments: 4, reactions: 10 }) }),
      "insights",
    );
    const after = pillar(
      estimate({ reading: reading({ posts: 1, impressions: 11_000, comments: 4, reactions: 10 }) }),
      "insights",
    );
    expect(quiet).toBeGreaterThan(3);
    expect(quiet).toBeLessThan(7);
    expect(after - quiet).toBeGreaterThan(3.7);
    expect(after - quiet).toBeLessThan(6);
  });

  // The same account and nealschaffer.com's: large networks have all 25, and still 9 or so here.
  test("a large network", () => {
    const large = estimate({ reading: reading({ connections: 8000, newConnections: 300 }) });
    expect(pillar(large, "relationships")).toBeGreaterThan(23.5);
    expect(pillar(large, "find")).toBeGreaterThan(5);
    expect(pillar(large, "find")).toBeLessThan(12);
  });
});

describe("the range", () => {
  test("narrows with every thing that is known", () => {
    const width = (state: Partial<SsiState>) => {
      const { low, high } = estimate(state);
      return high - low;
    };
    const habits = {
      activeDays: 7,
      searches: 2,
      profileViews: 5,
      messages: 3,
      replyRate: 50,
      groups: 1,
      endorsements: 20,
    };
    const real = {
      at: NOW - 30 * DAY,
      total: 54,
      pillars: { brand: 19, find: 9, insights: 4, relationships: 22 },
    };
    const widths = [{}, { reading: reading() }, { reading: reading(), habits }].map(width);
    widths.push(width({ reading: reading(), habits, real }));
    expect(widths).toEqual(widths.toSorted((a, b) => b - a));
    expect(new Set(widths).size).toBe(4);
  });

  test("stays inside the scale", () => {
    const busy = reading({ posts: 200, comments: 900, reactions: 5000, impressions: 1e7 });
    const { low, high, pillars } = estimate({ reading: busy });
    expect(low).toBeGreaterThanOrEqual(0);
    expect(high).toBeLessThanOrEqual(100);
    for (const { points, signals } of pillars) {
      expect(points).toBeLessThanOrEqual(25);
      expect(signals.reduce((sum, signal) => sum + signal.max, 0)).toBe(25);
    }
  });
});

describe("a real score", () => {
  const pillars = { brand: 12, find: 14, insights: 13, relationships: 11 };

  test("seen today is the answer", () => {
    const now = estimate({ reading: reading(), real: { at: NOW, total: 50, pillars } });
    for (const [name, points] of Object.entries(pillars))
      expect(Math.abs(pillar(now, name as PillarName) - points)).toBeLessThan(0.6);
    expect(now.total).toBe(50);
  });

  test("counts less as it ages, activity first", () => {
    const plain = estimate({ reading: reading() });
    const pull = (days: number, name: PillarName) => {
      const old = { at: NOW - days * DAY, total: 50, pillars };
      const moved = pillar(estimate({ reading: reading(), real: old }), name);
      return (moved - pillar(plain, name)) / (pillars[name] - pillar(plain, name));
    };
    expect(pull(30, "insights")).toBeGreaterThan(pull(180, "insights"));
    expect(pull(90, "brand")).toBeGreaterThan(pull(90, "insights"));
  });

  test("a total alone moves the parts it says least about", () => {
    const plain = estimate({ reading: reading() });
    const known = estimate({ reading: reading(), real: { at: NOW, total: 70, pillars: null } });
    expect(Math.abs(known.total - 70)).toBeLessThanOrEqual(2);
    const moved = (name: PillarName) => pillar(known, name) - pillar(plain, name);
    expect(moved("find")).toBeGreaterThan(moved("brand"));
  });
});

describe("what you ticked in the People list", () => {
  const ticks = (kind: Tick["kind"], count: number, every = 1): Tick[] =>
    Array.from({ length: count }, (_, index) => ({ kind, at: NOW - (index * DAY) / every - 1000 }));
  const signal = (label: string, state: Partial<SsiState>, list: Tick[]) => {
    const found = estimate(state, { ticks: list })
      .pillars.flatMap(({ signals }) => signals)
      .find((item) => item.label === label);
    if (!found) throw new Error(label);
    return found;
  };
  const LABELS = {
    connect: ["People searches", "Profiles you open", "Days you are active"],
    react: ["Reactions you leave", "Days you are active"],
    message: ["Messages and replies", "Days you are active"],
    group: ["Groups", "Days you are active"],
    endorse: ["Messages and replies", "Days you are active"],
  };

  test("raises what it is about from the first tick, and nothing else", () => {
    const all = (list: Tick[]) =>
      new Map(estimate({}, { ticks: list }).pillars.flatMap(({ signals }) => signals.map((one) => [one.label, one.points]))); // prettier-ignore
    const before = all([]);
    for (const [kind, labels] of Object.entries(LABELS)) {
      const after = all(ticks(kind as Tick["kind"], 1));
      const raised = [...after].filter(([label, points]) => points > (before.get(label) ?? 0));
      expect(raised.map(([label]) => label).sort()).toEqual(labels.toSorted());
      expect([...after].every(([label, points]) => points >= (before.get(label) ?? 0))).toBe(true);
    }
  });

  test("what you typed stands until the ticks alone are more, and the two are never added", () => {
    const searches = 5;
    const state = { habits: { ...NO_HABITS, searches } };
    const label = "People searches";
    const typed = signal(label, state, []);
    // 5 a week is 64 in 90 days.
    expect(signal(label, state, ticks("connect", 60, 5))).toEqual(typed);
    const more = signal(label, state, ticks("connect", 100, 5));
    expect(more.points).toBeGreaterThan(typed.points);
    expect(more.detail).toBe("100 searches ticked in People, more than you said");
    const same = { habits: { ...NO_HABITS, searches: (100 * 7) / 90 } };
    expect(more.points).toBeCloseTo(signal(label, same, []).points, 5);
  });

  test("a day is never counted as both ticked and typical", () => {
    const daily = signal("Days you are active", {}, ticks("react", 90));
    expect(daily.points).toBeLessThanOrEqual(daily.max);
    expect(daily.points).toBeGreaterThan(6.9);
  });

  test("reactions the weekly reading already saw are not added again", () => {
    const read = reading({ at: NOW - 2 * DAY, reactions: 10 });
    const list = ticks("react", 5);
    expect(signal("Reactions you leave", { reading: read }, list).detail).toBe(
      "12 reactions in 90 days",
    );
  });
});

test("what Herald sent after the reading is added, and nothing twice", () => {
  const done = (days: number) => ({ status: "done" as const, doneAt: NOW - days * DAY });
  const detail = (engagements: SsiInput["engagements"], read: SsiReading | null) =>
    estimate({ reading: read }, { engagements })
      .pillars.find((item) => item.name === "insights")
      ?.signals.find((signal) => signal.label === "Comments you write")?.detail;
  const read = reading({ at: NOW - 5 * DAY, comments: 2 });
  expect(detail([done(1), done(8)], read)).toBe("3 comments in 90 days");
  expect(detail([done(1), done(8), done(120)], null)).toStartWith("2 comments through Herald");
});
