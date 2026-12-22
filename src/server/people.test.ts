import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_TAGS } from "../core/tags.ts";
import { NOTE_MAX, type Job, type OutreachKind, type Poster } from "../core/types.ts";
import { openDb } from "./db/client.ts";
import type { FeedPost } from "./hiring.ts";
import { fitNote, People, plainNote } from "./people.ts";
import { DEFAULT_SETTINGS, Store } from "./store.ts";

const DAY = 86_400_000;
const start = new Date(2026, 11, 22, 8).getTime();
let folder: string;
let store: Store;
let now: number;

const poster = (name: string, degree: Poster["degree"] = 2): Poster => ({
  name,
  headline: "Engineering Manager",
  url: `https://www.linkedin.com/in/${name.toLowerCase().replaceAll(" ", "-")}`,
  degree,
});
const job = (id: string, score: number, who: Poster | null, more: Partial<Job> = {}): Job => ({
  id,
  source: "linkedin-posts",
  title: `Backend Engineer ${id}`,
  company: "Acme",
  location: "Remote",
  remote: true,
  url: `https://www.linkedin.com/posts/${id}`,
  salary: null,
  emails: [],
  postedAt: null,
  foundAt: start - DAY,
  score,
  fit: "",
  lang: "en",
  status: "new",
  sentAt: null,
  excerpt: "We need a backend engineer",
  flags: [],
  tags: NO_TAGS,
  email: null,
  error: null,
  poster: who,
  ...more,
});
const post = (id: string, who: Poster, text: string, age = 0): FeedPost => ({
  id,
  url: `https://www.linkedin.com/feed/update/urn:li:activity:${id}`,
  text,
  postedAt: now - age * DAY,
  poster: who,
  comments: 3,
  likes: 10,
  article: null,
});

/** What Claude answers, what it was asked, your connections, and how often they were opened. */
let says: (prompt: string) => unknown;
let prompts: string[];
let connections: { name: string; url: string }[];
let opened: number;
let people: People;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "herald-people-"));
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
  for (const table of ["jobs", "meta", "people"]) await store.db.run(`delete from ${table}`);
  await store.saveSettings({
    ...DEFAULT_SETTINGS,
    profile: { ...DEFAULT_SETTINGS.profile, name: "Rui Lima" },
  });
  // Ticks are stamped with the real clock, so the days of a test end today.
  now = Date.now();
  prompts = [];
  connections = [];
  opened = 0;
  says = () => ({ notes: [], messages: [], posts: [], endorsement: null });
  people = new People({
    store,
    cv: async () => "Six years of Python",
    llm: {
      mode: "cli",
      ask: async ({ prompt }: { prompt: string }) => {
        prompts.push(prompt);
        return says(prompt);
      },
    },
    browsers: {
      checkSession: async () => true,
      read: async (work: (reader: unknown) => unknown) => {
        opened += 1;
        return work({ connections: async () => connections });
      },
    },
  } as unknown as ConstructorParameters<typeof People>[0]);
});

const refresh = (at = now) => people.refresh(() => {}, at);
const list = async (kind: OutreachKind) =>
  (await store.peopleList()).items.filter(
    (item) => item.kind === kind && item.status !== "skipped",
  );
const names = async (kind: OutreachKind) => (await list(kind)).map(({ person }) => person?.name);

test("the people behind the best jobs come first, five a day and nobody twice", async () => {
  await store.sawConnections([{ name: "Lia Prado", url: poster("Lia Prado").url }]);
  const all = [
    job("a", 70, poster("Ana Souza")),
    job("b", 90, poster("Bia Reis")),
    // The same person again, someone connected by degree, one by your list, a company and you.
    job("c", 95, poster("Bia Reis")),
    job("d", 99, poster("Davi Melo", 1)),
    job("e", 98, poster("Lia Prado")),
    job("f", 97, { ...poster("Acme"), url: "https://www.linkedin.com/company/acme" }),
    job("g", 96, { ...poster("Rui Lima"), url: "https://www.linkedin.com/in/ACoAAB12" }),
    // Hidden, and one you already wrote to.
    job("h", 94, poster("Hugo Paz"), { status: "dismissed" }),
    job("i", 93, poster("Ivo Cruz"), { message: { body: "Hi", note: "", asks: [], sentAt: 1 } }),
    ...["Davi Um", "Davi Dois", "Davi Tres", "Davi Quatro"].map((name, at) => job(`z${at}`, 60 - at, poster(name))), // prettier-ignore
  ];
  for (const one of all) await store.saveJob({ ...one, foundAt: now - DAY }, "");
  await refresh();
  expect(await names("connect")).toEqual(["Bia Reis", "Ana Souza", "Davi Um", "Davi Dois", "Davi Tres"]); // prettier-ignore

  const [bia, ana] = await list("connect");
  await people.mark(bia!.id, "done");
  await people.mark(ana!.id, "skipped");
  // The same day: the done one keeps its place, the skipped one makes room.
  await refresh(now + 1000);
  expect(await names("connect")).toEqual(["Bia Reis", "Davi Um", "Davi Dois", "Davi Tres", "Davi Quatro"]); // prettier-ignore
  // The next day: what is open stays, and nobody done or skipped comes back.
  await refresh(now + DAY);
  expect(await names("connect")).toEqual(["Davi Um", "Davi Dois", "Davi Tres", "Davi Quatro"]);
  // A week later the ones never touched make room too.
  await refresh(now + 8 * DAY);
  expect(await names("connect")).toEqual([]);
});

test("every note fits LinkedIn's limit, with or without Claude", async () => {
  await store.saveJob(
    job("a", 90, poster("Ana Souza"), { title: "T".repeat(300), lang: "pt" }),
    "",
  );
  await store.saveJob(job("b", 80, poster("Bia Reis")), "");
  await store.saveJob(
    job("c", 70, poster("Davi Um"), { message: { body: "Hi", note: "The note of the job.", asks: [], sentAt: null } }), // prettier-ignore
    "",
  );
  says = (prompt) => {
    expect(prompt).not.toContain("Davi Um");
    return {
      notes: [
        { number: 1, text: "x".repeat(400) },
        { number: 2, text: "Hi Bia, six years of Python here." },
      ],
      messages: [],
      posts: [],
      endorsement: null,
    };
  };
  await refresh();
  const notes = (await list("connect")).map(({ text }) => text);
  expect(notes[0]).toStartWith("Oi Ana, vi a vaga");
  expect(notes.slice(1)).toEqual(["Hi Bia, six years of Python here.", "The note of the job."]);
  for (const note of notes) expect(note.length).toBeLessThanOrEqual(NOTE_MAX);
  expect(plainNote("Ana ".repeat(3), null).length).toBeLessThanOrEqual(NOTE_MAX);
  const whole = `${"A fact about the work. ".repeat(6).trim()} ${"b".repeat(100)}`;
  expect(fitNote(whole, "plain")).toEndWith("work.");
});

test("posts are on your topics, from others, and never about jobs", async () => {
  const topic = "What we learned running AI agents in production";
  await store.saveJob(job("7", 10, null, { id: "linkedin-posts:7", status: "dismissed" }), "");
  await people.keepPosts([
    post("1", poster("Ana Souza"), topic),
    post("2", poster("Bia Reis"), `${topic}. We're hiring a backend engineer!`),
    post("3", poster("Davi Um"), `${topic}. Vaga para desenvolvedor, envie seu currículo`),
    post("4", poster("Davi Melo"), "My holiday in the mountains"),
    post("5", poster("Rui Lima"), topic),
    post("6", poster("Eva Reis"), topic, 9),
    post("7", poster("Hugo Paz"), topic),
    post("8", poster("Ivo Cruz"), "LLM evaluation is mostly about the data"),
    { ...post("9", poster("Lia Prado"), topic), postedAt: null },
  ]);
  says = (prompt) => {
    expect(prompt).toContain("[2] Ivo Cruz");
    return { notes: [], messages: [], posts: [{ number: 2, why: "Data first" }, { number: 9, why: "" }], endorsement: null }; // prettier-ignore
  };
  await refresh();
  expect((await list("react")).map(({ url, about }) => [url, about])).toEqual([
    ["https://www.linkedin.com/feed/update/urn:li:activity:8", "Data first"],
  ]);
  // Without Claude the closest ones stand in, and one already listed never returns.
  says = () => {
    throw new Error("down");
  };
  expect(await refresh(now + DAY)).toContain("plain ones");
  expect(await names("react")).toEqual(["Ana Souza"]);
});

test("who accepted gets a message, and your connections are opened once a day only while you wait", async () => {
  await store.saveJob(job("a", 90, poster("Ana Souza"), { foundAt: now - DAY }), "");
  await store.saveJob(
    job("b", 80, poster("Bia Reis"), {
      foundAt: now - DAY,
      status: "drafted",
      message: { body: "Hi Bia, about the role.", note: "n", asks: [], sentAt: null },
    }),
    "",
  );
  await refresh();
  expect(opened).toBe(0);
  for (const { id } of await list("connect")) await people.mark(id, "done");
  connections = [poster("Ana Souza"), poster("Bia Reis"), poster("Someone Else")];
  says = (prompt) => {
    expect(prompt).toContain("Messages to write");
    expect(prompt).not.toContain("Someone Else");
    return { notes: [], messages: [{ number: 1, text: "Hi Ana, how big is the team?" }], posts: [], endorsement: null }; // prettier-ignore
  };
  await refresh(now + DAY);
  await refresh(now + DAY);
  expect(opened).toBe(1);
  const messages = await list("message");
  expect(messages.map(({ person, text }) => [person?.name, text]).sort()).toEqual([
    ["Ana Souza", "Hi Ana, how big is the team?"],
    // Written for the job already, so it is not written twice.
    ["Bia Reis", "Hi Bia, about the role."],
  ]);

  // Ticking that one marks it as sent on the job, and taking it back undoes exactly that.
  const bia = messages.find(({ jobId }) => jobId === "b")!;
  await people.mark(bia.id, "done");
  expect((await store.job("b"))?.job).toMatchObject({ status: "applied", message: { sentAt: expect.any(Number) } }); // prettier-ignore
  await people.mark(bia.id, "open");
  expect((await store.job("b"))?.job).toMatchObject({ status: "drafted", sentAt: null, message: { sentAt: null } }); // prettier-ignore
});

test("one group and one endorsement a week", async () => {
  await people.keepPosts([post("1", poster("Ana Souza", 1), "LLM evaluation in practice")]);
  says = (prompt) => ({
    notes: [],
    messages: [],
    posts: [],
    endorsement: prompt.includes("endorsement") ? { number: 1, skill: "Python", text: "Hi Ana" } : null, // prettier-ignore
  });
  await refresh();
  expect(await list("endorse")).toMatchObject([{ about: "Python", text: "Hi Ana" }]);
  const [group] = await list("group");
  await people.mark(group!.id, "done");
  await refresh(now + 3 * DAY);
  expect(await list("group")).toEqual([]);
  await refresh(now + 7 * DAY);
  const [next] = await list("group");
  expect(next?.about).not.toBe(group?.about);
  expect(await list("endorse")).toEqual([]);
  expect((await store.peopleList()).ticks).toEqual([{ kind: "group", at: expect.any(Number) }]);
});

test("a tick made while Claude writes is kept", async () => {
  await store.saveJob(job("a", 90, poster("Ana Souza")), "");
  await refresh();
  const [ana] = await list("connect");
  await store.saveJob(job("b", 90, poster("Bia Reis")), "");
  let write: (answer: unknown) => void = () => {};
  const asked = new Promise<void>((resolve) => {
    says = () => {
      resolve();
      return new Promise((answer) => (write = answer));
    };
  });
  const making = refresh(now + DAY);
  await asked;
  await people.mark(ana!.id, "done");
  write({ notes: [], messages: [], posts: [], endorsement: null });
  await making;
  expect(await names("connect")).toEqual(["Bia Reis"]);
  expect((await store.outreachItem(ana!.id))?.status).toBe("done");
});
