import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connections, Engagement, Job, Target } from "../core/types.ts";
import { openDb } from "./db/client.ts";
import { Store } from "./store.ts";
import { Tasks } from "./tasks.ts";

let folder: string;
let db: Awaited<ReturnType<typeof openDb>>;
let store: Store;
let tasks: Tasks;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "herald-conversations-"));
  db = await openDb({ url: join(folder, "test.db") });
});
afterAll(() => {
  db.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});
beforeEach(async () => {
  for (const table of ["jobs", "meta", "engagements"]) await db.run(`delete from ${table}`);
  store = new Store(db);
  store.connections = async () => ({}) as Connections;
  tasks = new Tasks({
    store,
    llm: { mode: "cli", ask: async () => ({ comment: "Well put." }) },
    browsers: { checkSession: async () => false },
  } as unknown as ConstructorParameters<typeof Tasks>[0]);
  // Stands in for LinkedIn's page.
  Object.assign(tasks, { freshTarget: async (target: Target) => ({ ...target, comments: 40 }) });
});

const DAY = 86_400_000;
const target = (name: string, daysAgo = 1): Target => ({
  url: `https://www.linkedin.com/posts/${name}`,
  author: name,
  headline: "",
  title: `${name} on evals`,
  excerpt: `${name} on evals and what they miss`,
  postedAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
  why: "",
  comments: 12,
});
const saved = async () => (await store.conversations("post")).map(({ author }) => author);
const { url: ana } = target("ana");

test("a saved conversation is answered without a search, and is then off the list", async () => {
  await store.saveConversations("post", [target("ana"), target("bia"), target("old", 90)]);
  // Nobody answers in one that ended months ago.
  expect(await saved()).toEqual(["ana", "bia"]);
  const draft = await tasks.startComment("post", ana);
  expect(draft).toMatchObject({ kind: "post", status: "pending", body: "Well put.", target: { author: "ana", comments: 40 } }); // prettier-ignore
  expect(await saved()).toEqual(["bia"]);
  expect((await store.snapshot()).conversations.post.map(({ author }) => author)).toEqual(["bia"]);
  await expect(tasks.startComment("post", ana)).rejects.toThrow("no longer saved");
});

test("switching a draft to another keeps the one it had", async () => {
  await store.saveConversations("post", [target("ana"), target("bia")]);
  const { id } = await tasks.startComment("post", ana);
  await tasks.switchTarget(id, target("bia").url);
  expect((await store.engagement(id))?.target.author).toBe("bia");
  expect(await saved()).toEqual(["ana"]);
});

test("one you skip stays away", async () => {
  await store.saveConversations("post", [target("ana"), target("bia")]);
  await tasks.skipConversation("post", ana);
  expect(await saved()).toEqual(["bia"]);
  expect(await store.getMeta("skipped:post")).toMatchObject([{ url: ana }]);
});

test("what earlier searches found is brought back once, without the ones you answered", async () => {
  const past = (name: string, at: number, others: string[]) =>
    store.saveEngagement({ id: name, kind: "post", status: "done", target: target(name), alternatives: others.map((it) => target(it)), body: "x", flags: [], scheduledFor: null, doneAt: at, via: null, error: null, createdAt: at, updatedAt: at } as Engagement); // prettier-ignore
  await past("ana", 1, ["bia", "caio"]);
  await past("bia", 2, ["davi", "ana", "caio"]);
  const start = () =>
    (tasks as unknown as { saveAlternatives(): Promise<void> }).saveAlternatives();
  await start();
  expect(await saved()).toEqual(["davi", "caio"]);
  await tasks.skipConversation("post", target("caio").url);
  await start();
  expect(await saved()).toEqual(["davi"]);
});

test("addresses that take no applications come off the jobs already found", async () => {
  const job = (id: string, over: Partial<Job>) =>
    ({ id, source: "linkedin", title: id, company: "Acme", emails: [], url: "", excerpt: "", status: "new", foundAt: 1, score: 80, email: null, flags: [], error: null, ...over }) as Job; // prettier-ignore
  const draft = { to: "and@scale.we", subject: "", body: "Hi", cvId: null };
  await store.saveJob(job("glued", { emails: ["and@scale.we"], email: draft, status: "drafted" }), "Fast and at scale.We build"); // prettier-ignore
  await store.saveJob(job("real", { emails: ["jobs@acme.com"] }), "Send your CV to jobs@acme.com");
  await store.saveJob(job("post", { source: "linkedin-posts", emails: ["ana@acme.com"] }), "We grow! ana@acme.com"); // prettier-ignore
  await store.saveJob(job("page", { emails: ["cv@acme.com"], applyPage: "email" }), "Read there");
  await (tasks as unknown as { dropWrongMailboxes(): Promise<void> }).dropWrongMailboxes();
  const now = async (id: string) => (await store.job(id))?.job;
  expect(await now("glued")).toMatchObject({ emails: [], email: null, status: "new" });
  expect((await now("real"))?.emails).toEqual(["jobs@acme.com"]);
  expect((await now("post"))?.emails).toEqual(["ana@acme.com"]);
  expect((await now("page"))?.emails).toEqual(["cv@acme.com"]);
});
