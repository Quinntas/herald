import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_TAGS } from "../core/tags.ts";
import type { Job, Reminder, ReplyKind } from "../core/types.ts";
import { openDb } from "./db/client.ts";
import { FollowUps, isPerson } from "./followups.ts";
import {
  jobsFor,
  mailSearches,
  readMail,
  saysAccepted,
  stageOf,
  type GmailMessage,
} from "./mail.ts";
import { DEFAULT_SETTINGS, Store } from "./store.ts";

const DAY = 86_400_000;
const now = Date.now();
let folder: string;
let store: Store;

const job = (id: string, more: Partial<Job> = {}): Job => ({
  id,
  source: "himalayas",
  title: "Backend Engineer",
  company: "Acme",
  location: "Remote",
  remote: true,
  url: `https://himalayas.app/${id}`,
  salary: null,
  emails: [],
  postedAt: null,
  foundAt: now - DAY,
  score: 80,
  fit: "",
  lang: "en",
  status: "sent",
  sentAt: now - DAY,
  excerpt: "",
  flags: [],
  tags: NO_TAGS,
  email: null,
  error: null,
  ...more,
});
const message = (
  id: string,
  from: string,
  subject: string,
  text: string,
  at = now,
): GmailMessage => ({
  id,
  threadId: `t-${id}`,
  internalDate: String(at),
  payload: {
    headers: [
      { name: "From", value: from },
      { name: "Subject", value: subject },
    ],
    mimeType: "multipart/alternative",
    parts: [{ mimeType: "text/plain", body: { data: Buffer.from(text).toString("base64url") } }],
  },
});

/** A mailbox that gives every search everything, a list of connections, and what Claude says. */
let inbox: GmailMessage[];
let connections: { name: string; url: string }[];
let says: { number: number; job: number | null; kind: ReplyKind | "unrelated"; summary: string }[];
let asked: string[];
let notes: { subject: string; text: string }[];
let down: boolean;
let follow: FollowUps;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "herald-follow-"));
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
  await store.saveSettings(DEFAULT_SETTINGS);
  inbox = [];
  connections = [];
  says = [];
  asked = [];
  notes = [];
  down = false;
  follow = new FollowUps({
    store,
    appUrl: "http://localhost:4620",
    google: {
      canRead: async () => true,
      searchMail: async () => inbox.map(({ id }) => id),
      mail: async (id: string) => inbox.find((item) => item.id === id),
    },
    browsers: {
      signedIn: true,
      read: async (work: (reader: unknown) => unknown) =>
        work({ connections: async () => connections }),
    },
    llm: {
      mode: "cli",
      ask: async ({ prompt }: { prompt: string }) => {
        if (down) throw new Error("Claude is away");
        asked.push(prompt);
        return { emails: says };
      },
    },
    notify: async (_: unknown, subject: string, text: string) => void notes.push({ subject, text }),
  } as unknown as ConstructorParameters<typeof FollowUps>[0]);
});
const saved = async (id: string) => (await store.job(id))?.job as Job;
const waiting = (more: Partial<Reminder>): Reminder => ({
  note: "",
  at: null,
  accept: null,
  setAt: now - DAY,
  due: null,
  ...more,
});
const ana = { name: "Ana Souza", url: "https://www.linkedin.com/in/ana-souza/" };

test("a reminder is said once, when its time comes and not before", async () => {
  await store.saveJob(
    job("a", { reminder: waiting({ at: now + 1000, note: "Ask about pay" }) }),
    "",
  );
  await follow.remind(now);
  expect(notes).toEqual([]);
  await follow.remind(now + 2000);
  await follow.remind(now + 3000);
  expect(notes).toHaveLength(1);
  expect(notes[0]?.text).toContain("Ask about pay");
  expect((await saved("a")).reminder?.due?.why).toBe("time");
});

test("tells you when the person you wait for is in your connections, and only then", async () => {
  await store.saveJob(
    job("a", {
      status: "drafted",
      reminder: waiting({ accept: ana }),
      message: { note: "Hi", body: "Hello Ana, about the role" } as Job["message"],
    }),
    "",
  );
  connections = [{ name: "Ana Souza", url: "https://www.linkedin.com/in/ana-souza-42/" }];
  await follow.checkConnections();
  expect(notes).toEqual([]);
  connections.push({ name: "Ana S.", url: "https://linkedin.com/in/Ana-Souza?x=1" });
  await follow.checkConnections();
  await follow.checkConnections();
  expect(notes.map(({ subject }) => subject)).toEqual(["Ana Souza accepted your connection"]);
  expect(notes[0]?.text).toContain("Hello Ana, about the role");
  expect(await follow.watching()).toBe(false);
});

test("a person linked by LinkedIn's internal code is known by their full name", () => {
  const coded = { name: "Ana Souza", url: "https://www.linkedin.com/in/ACoAABcd12/" };
  expect(isPerson(coded, { ...ana, name: "Ána  Souza" })).toBe(true);
  expect(isPerson(coded, { ...ana, name: "Ana Sousa" })).toBe(false);
  expect(isPerson({ name: "Ana", url: "" }, { name: "Ana", url: "" })).toBe(false);
});

test("LinkedIn's own email about an acceptance counts, another sender's does not", async () => {
  const mail = (from: string, subject: string) => ({ from, subject });
  expect(saysAccepted(mail("x@linkedin.com", "Ana Souza accepted your invitation"), "Ana Souza")).toBe(true); // prettier-ignore
  expect(saysAccepted(mail("x@e.linkedin.com", "Ana Souza aceitou seu convite"), "Ana Souza")).toBe(true); // prettier-ignore
  expect(saysAccepted(mail("x@notlinkedin.com", "Ana Souza accepted"), "Ana Souza")).toBe(false);
  expect(saysAccepted(mail("x@linkedin.com", "Mariana Souza accepted"), "Ana Souza")).toBe(false);
});

test("an answer moves the application it is about, once", async () => {
  await store.saveJob(job("a", { emails: ["jobs@acme.com"] }), "");
  await store.saveJob(job("b", { company: "Globex" }), "");
  inbox = [message("m1", "Bo <bo@acme.com>", "Next steps", "Can we talk on Monday?")];
  says = [{ number: 1, job: 1, kind: "interview", summary: "They want to talk on Monday" }];
  await follow.checkMail(() => {});
  await follow.checkMail(() => {});
  expect(asked).toHaveLength(1);
  const changed = await saved("a");
  expect(changed.stage).toBe("interview");
  expect(changed.replies?.map(({ summary, seen }) => [summary, seen])).toEqual([
    ["They want to talk on Monday", false],
  ]);
  expect((await saved("b")).replies ?? []).toEqual([]);
});

test("a confirmation for a job you applied to elsewhere marks it as applied", async () => {
  await store.saveJob(job("a", { status: "new", sentAt: null }), "");
  inbox = [message("m1", "no-reply@greenhouse.io", "Thank you for applying to Acme", "Received.")];
  says = [{ number: 1, job: 1, kind: "received", summary: "Acme has your application" }];
  await follow.checkMail(() => {});
  expect(await saved("a")).toMatchObject({ status: "applied", stage: "received", sentAt: now });
});

test("mail about nothing you applied to never reaches Claude", async () => {
  await store.saveJob(job("a"), "");
  inbox = [message("m1", "bank@example.com", "Your statement", "Balance: 10")];
  await follow.checkMail(() => {});
  expect(asked).toEqual([]);
});

test("emails Claude could not read are read at the next check", async () => {
  await store.saveJob(job("a"), "");
  inbox = [message("m1", "hr@acme.com", "Acme: your application", "We chose someone else.")];
  says = [{ number: 1, job: 1, kind: "rejected", summary: "They chose someone else" }];
  down = true;
  await expect(follow.checkMail(() => {})).rejects.toThrow("Claude is away");
  down = false;
  await follow.checkMail(() => {});
  expect((await saved("a")).stage).toBe("rejected");
});

test("what you wrote yourself under a reply is left out", () => {
  const mail = readMail(message("m", "a@b.co", "Re", "Thanks!\n\nOn Mon, Ana wrote:\n> an offer"));
  expect(mail.text).toBe("Thanks!");
});

test("a later receipt does not take back an interview", () => {
  const reply = (kind: ReplyKind, at: number) =>
    ({
      id: String(at),
      threadId: "",
      from: "",
      subject: "",
      at,
      kind,
      summary: "",
      seen: true,
    }) as const;
  expect(stageOf([reply("interview", 1), reply("received", 2)])).toBe("interview");
  expect(stageOf([reply("interview", 1), reply("rejected", 2)])).toBe("rejected");
});

test("companies are matched by whole names, and shared mailboxes never by domain", () => {
  const jobs = [
    job("a", { company: "Arc", emails: ["ana@gmail.com"] }),
    job("b", { company: "Globex, Inc.", emails: ["x@globex.com"] }),
  ];
  const about = (from: string, subject: string) =>
    jobsFor(readMail(message("m", from, subject, "")), jobs).jobs.map(({ id }) => id);
  expect(about("bo@gmail.com", "Research search")).toEqual([]);
  expect(about("ana@gmail.com", "Hi")).toEqual(["a"]);
  expect(about("hr@mail.globex.com", "Hi")).toEqual(["b"]);
  expect(about("no-reply@lever.co", "Globex received your application")).toEqual(["b"]);
  const searches = mailSearches(jobs, now).join("\n");
  expect(searches).toContain("from:globex.com");
  expect(searches).not.toMatch(/from:gmail\.com/);
});
