import { describe, expect, test } from "bun:test";
import {
  applyWay,
  companiesOf,
  companyKey,
  compareJobs,
  kindOf,
  type JobSort,
} from "./openings.ts";
import type { Job, Poster } from "./types.ts";

const poster: Poster = { name: "Ana Souza", headline: "", url: "", degree: 2 };
const job = (over: Partial<Job>) =>
  ({
    id: "",
    source: "linkedin",
    company: "",
    emails: [],
    status: "new",
    score: null,
    postedAt: null,
    foundAt: 0,
    ...over,
  }) as Job;

describe("how you apply", () => {
  test("posts are apart from listings", () => {
    expect(kindOf({ source: "linkedin-posts" })).toBe("post");
    expect(kindOf({ source: "linkedin" })).toBe("listing");
    expect(kindOf({ source: "hn" })).toBe("listing");
  });

  test("an address wins over everything else", () => {
    const emails = ["jobs@acme.io"];
    expect(applyWay({ emails, poster, how: "Email your CV or message Ana" })).toBe("email");
    expect(applyWay({ emails })).toBe("email");
  });

  test("a listing without an address is applied to on its site", () => {
    expect(applyWay({ emails: [] })).toBe("site");
  });

  test("a Strider invitation is a form, whatever else it has", () => {
    const { strider } = job({ strider: {} as Job["strider"] });
    expect(applyWay({ emails: ["jobs@acme.io"], poster, strider })).toBe("form");
  });

  test("a post goes to its author, unless it sends you to a form", () => {
    for (const how of [
      null,
      "",
      "Send your CV to Ana by DM",
      "Comment on the post or send Ana a DM",
      "DM Ana: give your city and GitHub link, and a note on how you work",
    ])
      expect(applyWay({ emails: [], poster, how })).toBe("message");
    for (const how of [
      "Apply at https://lnkd.in/abc",
      "Apply at https://jobs.example.com/acme",
      "Apply through the link in the comments",
      "Fill in the form on their website",
    ])
      expect(applyWay({ emails: [], poster, how })).toBe("site");
  });
});

test("one company is one choice, however its name is written", () => {
  const jobs = ["Summit", "SUMMIT", "Summit Inc.", "Summit", "Acme", "", "micro1", "micro1"];
  expect(companiesOf(jobs.map((company) => ({ company })))).toEqual([
    { key: "summit", name: "Summit", count: 4 },
    { key: "micro1", name: "micro1", count: 2 },
    { key: "acme", name: "Acme", count: 1 },
    { key: "-", name: "Company not named", count: 1 },
  ]);
  for (const [one, other] of [
    ["AI/R", "AIR"],
    ["Bain & Company", "Bain"],
    ["Inc", ""],
    ["日本", "中国"],
  ] as const)
    expect(companyKey({ company: one })).not.toBe(companyKey({ company: other }));
});

test("each order puts the right job first", () => {
  const jobs = [
    job({ id: "draft", company: "beta", status: "drafted", score: 50, postedAt: 1, foundAt: 1 }),
    job({ id: "best", company: "Delta", score: 95, postedAt: 2, foundAt: 2 }),
    job({ id: "fresh", company: "Gamma", score: 60, postedAt: 9, foundAt: 3 }),
    job({ id: "unscored", company: "Alpha", postedAt: null, foundAt: 4 }),
  ];
  const order = (sort: JobSort) => jobs.toSorted(compareJobs[sort]).map((item) => item.id);
  expect(order("suggested")).toEqual(["draft", "best", "fresh", "unscored"]);
  expect(order("score")).toEqual(["best", "fresh", "draft", "unscored"]);
  expect(order("posted")).toEqual(["fresh", "unscored", "best", "draft"]);
  expect(order("found")).toEqual(["unscored", "fresh", "best", "draft"]);
  expect(order("company")).toEqual(["unscored", "draft", "best", "fresh"]);
});
