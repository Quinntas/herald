import { describe, expect, test } from "bun:test";
import {
  countTicks,
  dayOf,
  firstName,
  groupSearchUrl,
  isCurrent,
  personSearchUrl,
  plainPerson,
} from "./people.ts";
import type { Tick } from "./types.ts";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 22, 9).getTime();

test("a tick counts as what you did on LinkedIn, inside the window", () => {
  const ticks: Tick[] = [
    { kind: "connect", at: NOW },
    { kind: "connect", at: NOW - DAY },
    { kind: "react", at: NOW - DAY },
    { kind: "react", at: NOW - 5 * DAY },
    { kind: "message", at: NOW - 2 * DAY },
    { kind: "endorse", at: NOW - 2 * DAY },
    { kind: "message", at: NOW - 100 * DAY },
    { kind: "group", at: NOW - 200 * DAY },
  ];
  expect(countTicks(ticks, NOW - 90 * DAY, NOW - 3 * DAY)).toEqual({
    activeDays: 4,
    searches: 2,
    profileViews: 2,
    messages: 2,
    // The weekly reading already counted the older one.
    reactions: 1,
    // You are still in it.
    groups: 1,
  });
});

test("people wait a week, posts only their day", () => {
  const at = { createdAt: NOW - 6 * DAY };
  expect(isCurrent({ kind: "connect", ...at }, NOW)).toBe(true);
  expect(isCurrent({ kind: "connect", createdAt: NOW - 7 * DAY }, NOW)).toBe(false);
  expect(isCurrent({ kind: "react", createdAt: NOW }, NOW)).toBe(true);
  expect(isCurrent({ kind: "react", createdAt: NOW - DAY }, NOW)).toBe(false);
  expect(dayOf(NOW)).toBe("2026-12-22");
});

describe("searches", () => {
  test("look for the name, without what people add to it", () => {
    expect(plainPerson("Ana Souza 🚀 | Tech Recruiter")).toBe("Ana Souza");
    expect(plainPerson("João D'Ávila, PMP")).toBe("João D'Ávila");
    expect(plainPerson("Eva Reis-Lima (She/Her)")).toBe("Eva Reis-Lima");
    expect(firstName("Dra. Lia Prado")).toBe("Lia");
    expect(personSearchUrl("Ana Souza 🚀")).toBe(
      "https://www.linkedin.com/search/results/people/?keywords=Ana+Souza",
    );
  });

  test("look for groups by a short topic", () => {
    const words = (topic: string) => new URL(groupSearchUrl(topic)).searchParams.get("keywords");
    expect(words("AI agents in production")).toBe("AI agents");
    expect(words("Model Context Protocol")).toBe("Model Context Protocol");
  });
});
