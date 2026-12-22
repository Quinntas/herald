import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Connections, Job } from "../core/types.ts";
import { openDb } from "./db/client.ts";
import { toJob } from "./jobs.ts";
import { Store } from "./store.ts";
import { Tasks } from "./tasks.ts";

const folder = mkdtempSync(join(tmpdir(), "herald-hidden-"));
let db: Awaited<ReturnType<typeof openDb>>;
let store: Store;
let tasks: Tasks;

const save = (externalId: string, over: Partial<Job>) =>
  store.saveJob({
    ...toJob({
      source: "hn",
      externalId,
      title: "Engineer",
      company: "Acme",
      location: "",
      remote: true,
      url: "",
      description: "",
      postedAt: null,
      salary: null,
    }),
    ...over,
  });
const shown = async () =>
  Object.fromEntries((await store.snapshot()).jobs.map((job) => [job.id, job.status]));

beforeAll(async () => {
  db = await openDb({ url: join(folder, "test.db") });
  store = new Store(db);
  store.connections = async () => ({}) as Connections;
  tasks = new Tasks({ store } as ConstructorParameters<typeof Tasks>[0]);
  store.tasks = () => tasks.states;
});
afterAll(() => {
  db.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});

test("a job you hide can be brought back, with its draft; one Herald turned down stays out", async () => {
  await save("plain", { score: 70 });
  await save("written", {
    score: 80,
    status: "drafted",
    email: { to: "jobs@acme.io", subject: "Hi", body: "Edited by hand", cvId: null },
  });
  await save("low", { score: 10, status: "dismissed" });

  await tasks.setJobStatus("hn:plain", "dismissed");
  await tasks.setJobStatus("hn:written", "dismissed");
  expect(await shown()).toEqual({ "hn:plain": "dismissed", "hn:written": "dismissed" });

  await tasks.setJobStatus("hn:plain", "new");
  await tasks.setJobStatus("hn:written", "new");
  expect(await shown()).toEqual({ "hn:plain": "new", "hn:written": "drafted" });
  expect((await store.job("hn:written"))?.job.email?.body).toBe("Edited by hand");
});

test("takes the accommodations address off jobs found before, with the draft written to it", async () => {
  const wrong = "reasonableaccommodations@acme.com";
  const mail = (to: string) => ({ to, subject: "Hi", body: "Hello", cvId: null });
  const drafted = { score: 70, status: "drafted" as const };
  await save("only", { ...drafted, emails: [wrong], email: mail(wrong) });
  await save("both", {
    ...drafted,
    emails: ["jobs@acme.com", wrong],
    email: mail("jobs@acme.com"),
  });
  await save("sent", { status: "sent", emails: [wrong], email: mail(wrong) });
  const clean = () =>
    (tasks as unknown as { dropWrongMailboxes: () => Promise<void> }).dropWrongMailboxes();
  await clean();
  const job = async (id: string) => (await store.job(`hn:${id}`))?.job;
  expect(await job("only")).toMatchObject({ emails: [], email: null, status: "new" });
  expect(await job("both")).toMatchObject({ emails: ["jobs@acme.com"], status: "drafted" });
  expect((await job("both"))?.email?.to).toBe("jobs@acme.com");
  // What went out is history, and stays as it was.
  expect(await job("sent")).toMatchObject({ emails: [wrong], status: "sent" });
});

test("an application is never sent to an address that is not for applying", async () => {
  const sent: string[] = [];
  const google = {
    session: async () => ({}),
    send: async ({ to }: { to: string }) => (sent.push(to), { threadId: "t" }),
  };
  const sender = new Tasks({ store, google } as unknown as ConstructorParameters<typeof Tasks>[0]);
  const wait = async (id: string, status: string) => {
    for (let i = 0; i < 100 && (await store.job(id))?.job.status !== status; i += 1)
      await Bun.sleep(20);
    return (await store.job(id))?.job;
  };
  const put = (id: string, to: string, status: Job["status"], description = "") =>
    save(id, { status, emails: [], email: { to, subject: "Hi", body: "Hello", cvId: null } }).then(
      async () => store.saveJob((await store.job(`hn:${id}`))!.job, description),
    );

  // Typed in by hand, in any spelling, or beside a good one.
  for (const to of [
    "ReasonableAccommodations@acme.com",
    "Hiring <privacy-dpo@acme.com>, accessibility@acme.com",
    "jobs@acme.com, eeo@acme.com",
  ]) {
    await put("typed", to, "drafted");
    await expect(sender.approveApplication("hn:typed")).rejects.toThrow("not for applications");
    expect((await store.job("hn:typed"))?.job.status).toBe("drafted");
  }
  // A plain name, but the posting says what it is for.
  await put("told", "people@acme.com", "drafted", "For a disability accommodation, write to people@acme.com"); // prettier-ignore
  await expect(sender.approveApplication("hn:told")).rejects.toThrow("not for applications");

  // Approved before there was a guard: stopped on its way out.
  await put("queued", "accommodations@acme.com", "scheduled");
  await sender.sendDue();
  expect(await wait("hn:queued", "failed")).toMatchObject({
    status: "failed",
    error: expect.stringContaining("not for applications"),
  });
  expect(sent).toEqual([]);

  await put("fine", "jobs@acme.com", "drafted");
  await sender.approveApplication("hn:fine");
  expect(await wait("hn:fine", "sent")).toMatchObject({ status: "sent" });
  expect(sent).toEqual(["jobs@acme.com"]);
});
