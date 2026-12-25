import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import { NO_TAGS } from "../core/tags.ts";
import type { Settings } from "../core/types.ts";
import { Browsers } from "./browser.ts";
import { openDb } from "./db/client.ts";
import { ageOf, Paced, ROLE, type Found } from "./jobs.ts";
import { gist } from "./prompts.ts";
import { DEFAULT_SETTINGS, Store } from "./store.ts";
import { headStart, readTags, Tasks, windows } from "./tasks.ts";

const DAY = 86_400_000;
const now = Date.now();
let folder: string;
let store: Store;
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "herald-scan-"));
  store = new Store(await openDb({ url: join(folder, "test.db") }));
});
afterAll(() => {
  store.db.$client.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});
beforeEach(async () => {
  await store.db.run("delete from jobs");
  await store.db.run("delete from meta");
});

test("LinkedIn is read whole the first time, then since the last complete scan", () => {
  const before = { key: "k", jobs: now - DAY, posts: null };
  expect(windows(null, "k", 21, now)).toEqual({ jobs: 21, posts: 21 });
  expect(windows(before, "k", 21, now)).toEqual({ jobs: 1.5, posts: 21 });
  // Other searches or places: what was covered says nothing about them.
  expect(windows(before, "other", 21, now).jobs).toBe(21);
  expect(windows({ ...before, jobs: now - 90 * DAY }, "k", 21, now).jobs).toBe(21);
});

test("Claude's tags add to the words of a posting and never overrule the job board", () => {
  const read = { signs: ["equity" as const], equity: "0.5%", people: 12 };
  expect(readTags({ tags: { ...NO_TAGS, startup: true } }, read)).toEqual({
    ...NO_TAGS,
    equity: true,
    equityText: "0.5%",
    people: 12,
    by: "claude",
  });
  const site = { ...NO_TAGS, startup: true, people: 5, by: "site" as const };
  expect(readTags({ tags: site }, read)).toEqual(site);
  expect(
    readTags({ tags: NO_TAGS }, { ...read, equity: "€150K + equity", people: 0 }),
  ).toMatchObject({
    equityText: null,
    people: null,
  });
});

test("a founding role at a small startup is read before a plain one, unless the steps are off", () => {
  const found = { title: "Founding Engineer", description: "", tags: { people: 6 } } as Found;
  const plain = { title: "Backend Engineer", description: "" } as Found;
  expect(headStart(found, DEFAULT_SETTINGS)).toBeGreaterThan(headStart(plain, DEFAULT_SETTINGS));
  const off = { ...DEFAULT_SETTINGS, jobs: { ...DEFAULT_SETTINGS.jobs, startups: false, small: false } }; // prettier-ignore
  expect(headStart(found, off)).toBe(0);
});

test("requests at the same time share one pace, and a 429 slows all of them", async () => {
  const at: number[] = [];
  let refused = false;
  const http = new Paced(
    Date.now() + 5000,
    async () => {
      at.push(performance.now());
      refused ||= at.length === 2;
      if (at.length === 2) return { status: 429, text: "" };
      return { status: 200, text: "ok" };
    },
    20,
    80,
  );
  expect(await Promise.all([http.get("a"), http.get("b"), http.get("c")])).toEqual(["ok", "ok", "ok"]); // prettier-ignore
  expect(refused).toBe(true);
  expect(at).toHaveLength(4);
  expect((at[1] ?? 0) - (at[0] ?? 0)).toBeGreaterThan(15);
  expect((at[3] ?? 0) - (at[1] ?? 0)).toBeGreaterThan(70);
});

test("requests that start together in a new tab open LinkedIn once", async () => {
  let address = "about:blank";
  let opened = 0;
  const page = {
    url: () => address,
    goto: async (url: string) => {
      opened += 1;
      await Bun.sleep(5);
      address = url;
    },
    evaluate: async () => ({ status: 200, text: "ok" }),
  } as unknown as Page;
  const browsers = new Browsers();
  const ask = () => browsers["fetchInside"](page, "https://www.linkedin.com/x", "include");
  expect(await Promise.all([ask(), ask(), ask()])).toHaveLength(3);
  expect(opened).toBe(1);
});

test("YC's ages are read as time", () => {
  expect(ageOf("about 2 months ago")).toBe(60 * DAY);
  expect(ageOf("a day ago")).toBe(DAY);
  expect(ageOf(null)).toBeNull();
});

test("a long posting keeps its start and the lines that decide", () => {
  const filler = "We care about our craft and our customers. ".repeat(120);
  const short = gist(`Backend role.\n${filler}\nRemote within Brazil only.\n${filler}`);
  expect(short.length).toBeLessThan(2300);
  expect(short).toStartWith("Backend role.");
  expect(short).toContain("Remote within Brazil only.");
});

test("the old 20 minutes on LinkedIn become the new default, a time you chose stays", async () => {
  const saved = (linkedinMinutes: number, more = {}) => {
    const { startups: _, small: __, ...jobs } = DEFAULT_SETTINGS.jobs;
    return store.setMeta("settings", { ...DEFAULT_SETTINGS, jobs: { ...jobs, linkedinMinutes, ...more } }); // prettier-ignore
  };
  await saved(20);
  expect((await store.settings()).jobs.linkedinMinutes).toBe(DEFAULT_SETTINGS.jobs.linkedinMinutes);
  await saved(35);
  expect((await store.settings()).jobs.linkedinMinutes).toBe(35);
  await saved(20, { startups: true });
  expect((await store.settings()).jobs.linkedinMinutes).toBe(20);
});

const LONG = "We build a payments platform with Node and TypeScript for banks. ".repeat(6);
/** What the board answers with, as Remotive writes it. */
const listing = (
  id: number,
  title: string,
  company: string,
  place: string,
  description = LONG,
) => ({
  id,
  title,
  company_name: company,
  candidate_required_location: place,
  url: `https://remotive.com/${id}`,
  salary: "",
  description: `${company}. ${description}`,
  publication_date: new Date(now - DAY).toISOString(),
});

function scanner(ask: (prompt: string) => unknown, more: object = {}) {
  const prompts: string[] = [];
  const tasks = new Tasks({
    store,
    appUrl: "http://localhost:4620",
    scanDir: join(folder, "scan"),
    browsers: { signedIn: false, strider: { signedIn: false }, yc: { signedIn: false }, checkSession: async () => false }, // prettier-ignore
    google: { session: async () => null, canRead: async () => false },
    llm: {
      mode: "cli",
      ask: async ({ prompt }: { prompt: string }) => {
        prompts.push(prompt);
        return ask(prompt);
      },
    },
    ...more,
  } as unknown as ConstructorParameters<typeof Tasks>[0]);
  return { tasks, prompts };
}
const boardOnly = (): Settings => ({
  ...DEFAULT_SETTINGS,
  profile: {
    ...DEFAULT_SETTINGS.profile,
    contact: { ...DEFAULT_SETTINGS.profile.contact, location: "Recife, Brazil" },
  },
  jobs: {
    ...DEFAULT_SETTINGS.jobs,
    queries: ["backend engineer"],
    autoDraft: 0,
    linkedinMinutes: 0,
    startups: false,
    small: false,
    sources: {
      ...(Object.fromEntries(
        Object.keys(DEFAULT_SETTINGS.jobs.sources).map((name) => [name, false]),
      ) as Settings["jobs"]["sources"]),
      remotive: true,
    },
  },
});

test("only openings you could take reach Claude, each once, with what it says kept as tags", async () => {
  await store.saveSettings(boardOnly());
  const board = [
    listing(1, "Senior Backend Engineer", "Acme", "Brazil"),
    listing(2, "Senior Backend Engineer", "ACME", "LATAM"),
    listing(3, "Senior Backend Engineer", "Globex", "USA only"),
    listing(4, "Backend Engineering Manager", "Initech", "Worldwide"),
    listing(5, "Backend Engineer", "Hooli", "Worldwide"),
    // The same text under another title is the same job.
    listing(6, "Backend Engineer (Recife)", "Hooli", "Brazil"),
  ];
  const web = spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ jobs: board })) as unknown as typeof fetch);
  const { tasks, prompts } = scanner(() => ({
    results: [
      { number: 1, score: 88, fit: "Fits", lang: "en", applyTo: null, signs: ["startup"], equity: null, people: 9 }, // prettier-ignore
      { number: 2, score: 20, fit: "No", lang: "en", applyTo: null, signs: [], equity: null, people: null }, // prettier-ignore
    ],
  }));
  try {
    await tasks.run("jobs", { manual: true });
    await tasks.run("jobs", { manual: true });
  } finally {
    web.mockRestore();
  }
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("Acme");
  expect(prompts[0]).toContain("Hooli");
  expect(prompts[0]).not.toMatch(/Globex|Initech|ACME/);
  const jobs = await store.jobsWith("new", "dismissed");
  expect(jobs.map(({ company, status }) => [company, status]).sort()).toEqual([
    ["Acme", "new"],
    ["Hooli", "dismissed"],
  ]);
  expect(jobs.find(({ company }) => company === "Acme")?.tags).toMatchObject({
    startup: true,
    people: 9,
    by: "claude",
  });
}, 20_000);

test("jobs found before there were tags get them from their words, then from Claude", async () => {
  await store.saveSettings(boardOnly());
  const old = {
    ...listing(1, "", "", ""),
    id: "remotive:1",
    source: "remotive",
    title: "Backend Engineer",
    company: "Acme",
    location: "Remote",
    remote: true,
    emails: [],
    flags: [],
    foundAt: now,
    score: 80,
    status: "new",
    excerpt: "",
  } as unknown as Parameters<Store["saveJob"]>[0];
  await store.saveJob(old, "Six of us so far. We offer stock options.");
  const { tasks, prompts } = scanner(() => ({
    results: [{ number: 1, signs: ["startup"], equity: null, people: 6 }],
  }));
  await tasks.run("tags", { manual: true });
  expect((await store.job("remotive:1"))?.job.tags).toMatchObject({
    equity: true,
    startup: true,
    people: 6,
    by: "claude",
  });
  await tasks.run("tags", { manual: true });
  expect(prompts).toHaveLength(1);
});

test("a reminder needs something to wait for, and goes when the job is not for you", async () => {
  await store.saveJob(
    { id: "a", status: "new", emails: [], flags: [], foundAt: now } as unknown as Parameters<Store["saveJob"]>[0], // prettier-ignore
    "",
  );
  const { tasks } = scanner(() => ({}));
  await expect(tasks.setReminder("a", { note: "", at: null, accept: null })).rejects.toThrow("Pick a time"); // prettier-ignore
  await tasks.setReminder("a", { note: "x", at: now + DAY, accept: null });
  expect((await store.job("a"))?.job.reminder).toMatchObject({ note: "x", due: null });
  await tasks.setJobStatus("a", "dismissed");
  expect((await store.job("a"))?.job.reminder).toBeNull();
});

test("titles that only look like software are not read", () => {
  for (const title of [
    "Licensing Coordinator (Contractor)",
    "Paid Media Specialist",
    "Retail Lead",
  ])
    expect(ROLE.test(title)).toBe(false);
  for (const title of [
    "Tech Lead",
    "Pessoa Desenvolvedora Backend",
    "ML Researcher",
    "Founding AI",
  ])
    expect(ROLE.test(title)).toBe(true);
});

test("a hiring post's link is followed once, to find where to send the application", async () => {
  const post = (id: string, how: string | null, more = {}) =>
    store.saveJob(
      { id, source: "linkedin-posts", url: `https://www.linkedin.com/feed/update/${id}`, title: "Engineer", company: "Acme", status: "drafted", emails: [], flags: [], foundAt: now, how, ...more } as unknown as Parameters<Store["saveJob"]>[0], // prettier-ignore
      "We are hiring",
    );
  await post("mail", "Apply at https://lnkd.in/mail");
  await post("gone", "Apply at https://lnkd.in/gone");
  await post("busy", "Apply at https://lnkd.in/busy");
  await post("comment", "Comment ENGINEER");
  await post("known", "Apply at https://lnkd.in/known", { emails: ["ana@acme.com"] });
  const followed: string[] = [];
  const { tasks } = scanner(() => ({}), {
    followLink: async (address: string) => {
      followed.push(address.slice(-4));
      if (address.endsWith("busy")) throw new Error("503");
      if (address.endsWith("gone")) return null;
      return { url: "https://acme.com/1", title: "Engineer", company: "Acme", text: "Send your CV to jobs@acme.com", emails: ["jobs@acme.com"], how: "Send your CV to jobs@acme.com", form: false }; // prettier-ignore
    },
  });
  await tasks.readApplyLinks();
  expect(followed.sort()).toEqual(["busy", "gone", "mail"]);
  const mail = await store.job("mail");
  expect(mail?.job).toMatchObject({
    status: "drafted",
    emails: ["jobs@acme.com"],
    applyPage: "email",
    form: { url: "https://acme.com/1" },
  });
  expect(mail?.description).toContain("We are hiring\n\nSend your CV");
  await tasks.readApplyLinks();
  expect(followed).toHaveLength(4);
});

const POST_URL = "https://www.linkedin.com/posts/ana_hiring-activity-7538288395073028096-Z71D";
const readsPost = (text: string, more: object = {}) => ({
  readPost: async () => ({
    author: "Ana Lima",
    authorUrl: "https://www.linkedin.com/in/ana",
    url: POST_URL,
    text,
    title: null,
    comments: 2,
    likes: 5,
    publishedAt: now,
    links: [],
    newsletter: null,
    discussion: [
      { author: "Someone Else", text: "Write to me instead: other@elsewhere.com" },
      { author: "Ana Lima", text: "CVs to jobs@acme.com" },
    ],
    ...more,
  }),
});
const reading = (more: object = {}) => ({
  results: [
    { number: 1, hiring: true, title: "Engineer", company: "Acme", location: "", remote: true, salary: null, score: 20, fit: "", lang: "en", applyTo: "made-up@acme.com", how: "Send your CV", signs: [], equity: null, people: null, ...more }, // prettier-ignore
  ],
});

test("a post you paste becomes a job, with the address its author gives and no other", async () => {
  const { tasks, prompts } = scanner(() => reading(), readsPost("We are hiring an engineer"));
  const { job, description } = await tasks.jobFromPost("https://www.linkedin.com/posts/shared");
  // You picked it, so a low score does not hide it.
  expect(job).toMatchObject({
    id: "linkedin-posts:7538288395073028096",
    url: POST_URL,
    status: "new",
    emails: ["jobs@acme.com"],
    poster: { name: "Ana Lima", url: "https://www.linkedin.com/in/ana" },
  });
  expect(description).not.toContain("elsewhere");
  // Pasted again it is the same job, not read twice, and back if it was hidden.
  await store.saveJob({ ...job, status: "dismissed", hiddenAt: now });
  expect((await tasks.jobFromPost(POST_URL)).job).toMatchObject({ status: "new", hiddenAt: null });
  expect(prompts).toHaveLength(1);
  await store.saveJob({ ...job, status: "sent" });
  await expect(tasks.jobFromPost(POST_URL)).rejects.toThrow("already applied");
});

test("a post with no job, or that nobody can see, says so and adds nothing", async () => {
  const chat = scanner(() => reading({ hiring: false }), readsPost("Ten lessons on Postgres"));
  await expect(chat.tasks.jobFromPost(POST_URL)).rejects.toThrow("no job to apply to");
  const hidden = scanner(() => reading(), { readPost: async () => null });
  await expect(hidden.tasks.jobFromPost(POST_URL)).rejects.toThrow("only for members");
  expect(await store.jobsWith("new", "dismissed")).toEqual([]);
});
