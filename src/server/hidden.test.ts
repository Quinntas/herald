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
