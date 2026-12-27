import { and, desc, eq, gt, inArray, lt, ne, or, sql } from "drizzle-orm";
import type {
  ActivityItem,
  Connections,
  EngageKind,
  Engagement,
  EngageSettings,
  FillSession,
  Job,
  OutreachItem,
  PeopleList,
  Post,
  Poster,
  Run,
  Settings,
  Snapshot,
  Target,
  TaskName,
  TaskState,
} from "../core/types.ts";
import { NO_HABITS, WINDOW_DAYS, type SsiState } from "../core/ssi.ts";
import { STYLE_NAMES } from "../core/types.ts";
import type { Db } from "./db/client.ts";
import * as t from "./db/schema.ts";

const TOPICS = [
  "LLM inference optimization",
  "AI agents in production",
  "LLM evaluation",
  "Model Context Protocol",
  "AI-assisted software engineering",
];
const AVOID = ["hiring", "job opening", "open to work", "we are hiring", "recruiting"];

export const DEFAULT_SETTINGS: Settings = {
  autoLockMinutes: 60,
  profile: {
    name: "",
    headline: "",
    about: "",
    voice: "",
    signature: "",
    contact: { email: "", phone: "", location: "", links: [] },
    photo: null,
  },
  cadence: { postDays: 3, jobsHours: 24, draftHour: 8 },
  publish: { mode: "slot", slotHour: 9, weekdaysOnly: true },
  privacy: { blockedTerms: [] },
  sources: {
    repos: [],
    github: "",
    authors: [],
    lookbackDays: 3,
    t3: { enabled: true, path: "" },
  },
  posts: { styles: STYLE_NAMES },
  engage: {
    post: {
      everyDays: 6,
      topics: TOPICS,
      avoid: AVOID,
      minComments: 5,
      maxAgeDays: 14,
      // Public pages, each checked to be busy: LinkedIn shows their latest posts to anyone.
      follow: [
        "top-content/artificial-intelligence/ai-in-coding-and-development",
        "top-content/artificial-intelligence/developing-ai-agents",
        "top-content/artificial-intelligence/ai-evaluation-methods",
        "company/anthropicresearch",
        "company/openai",
        "company/nvidia-ai",
        "company/huggingface",
        "company/langchain",
        "company/llamaindex",
        "company/mistralai",
        "company/github",
        "company/databricks",
        "company/deeplearningai",
        "company/vercel",
        "company/cloudflare",
        "company/supabase",
        "company/togethercomputer",
        "company/baseten",
      ],
    },
    article: {
      everyDays: 6,
      topics: TOPICS,
      avoid: AVOID,
      minComments: 5,
      maxAgeDays: 45,
      follow: [
        "newsletters/context-chaos-6861008883754774528",
        "newsletters/the-agentic-edge-7425930220735483904",
        "newsletters/diary-of-an-ai-architect-7519234640365350914",
        "newsletters/technology-bytes-6917367985808506880",
        "newsletters/digital-davincis-7072742577908690944",
      ],
    },
  },
  jobs: {
    queries: ["Senior AI Engineer", "Senior Software Engineer LLM", "Senior Backend Engineer"],
    // LinkedIn's Boolean syntax: AND, OR, NOT in capitals, "quotes" for phrases, (parentheses).
    searches: [
      'senior AND (ai OR llm OR "machine learning" OR genai) NOT (intern OR junior)',
      'senior AND ("backend" OR "back-end" OR "full stack" OR fullstack) AND (python OR typescript OR node)',
      "(staff OR lead OR principal) AND (ai OR llm) AND engineer",
      '"founding engineer" AND (ai OR llm)',
      "(senior OR sênior) AND (engenheiro OR desenvolvedor) AND (ia OR python OR backend)",
    ],
    postSearches: [
      "hiring AI engineer LATAM remote",
      "hiring senior software engineer LATAM remote",
      "hiring full stack engineer Brazil remote",
      "hiring backend engineer python LATAM",
      "vaga engenheiro de software",
      "vaga backend senior remoto",
      "vaga desenvolvedor remoto",
      "vaga backend PJ",
    ],
    maxAgeWeeks: 3,
    linkedinMinutes: 1.5,
    locations: ["Worldwide", "Brazil", "European Union"],
    remoteOnly: true,
    minScore: 60,
    autoDraft: 5,
    exclude: ["intern", "junior", "on-site only"],
    startups: true,
    small: true,
    readMail: true,
    sources: {
      linkedin: true,
      "linkedin-posts": true,
      hn: true,
      remotive: true,
      remoteok: true,
      himalayas: true,
      jobicy: true,
      weworkremotely: true,
      workingnomads: true,
      getonbrd: true,
      arbeitnow: false,
      yc: true,
      micro1: true,
      mercor: true,
      arc: true,
      alignerr: true,
      braintrust: true,
      // Does nothing until Herald's Firefox is signed in there.
      strider: true,
    },
  },
  strider: { everyHours: 4, answers: [] },
  fill: { auto: false, invent: false },
  cvs: [],
  llm: { model: "claude-opus-5-6", effort: "medium" },
  notifyByEmail: true,
  browserVisible: false,
};

export const TASKS: TaskName[] = [
  "post",
  "comment-post",
  "comment-article",
  "jobs",
  "applications",
  "strider",
  "mail",
  "connections",
  "tags",
  "ssi",
  "people",
  "activity",
];

/** Posts and articles used to share one set of options; both start from what was saved then. */
export function engageSettings(saved: Partial<Settings>): Settings["engage"] {
  const d = DEFAULT_SETTINGS.engage;
  const old = (saved.engage ?? {}) as Partial<Settings["engage"]> & Partial<EngageSettings>;
  const shared: Partial<EngageSettings> = {};
  if (old.topics) shared.topics = old.topics;
  if (old.avoid) shared.avoid = old.avoid;
  if (old.minComments !== undefined) shared.minComments = old.minComments;
  const days = (saved.cadence as { engageDays?: number } | undefined)?.engageDays;
  if (days) shared.everyDays = days;
  return {
    post: { ...d.post, ...shared, ...old.post },
    article: { ...d.article, ...shared, ...old.article },
  };
}

/**
 * LinkedIn used to be read for 20 minutes a scan. The same is now done in a minute and a half, so
 * a time saved back then, never changed from the default, becomes the new default.
 */
const scanTime = (saved: Partial<Settings["jobs"]> | undefined) =>
  saved?.linkedinMinutes === 20 && saved.startups === undefined
    ? { linkedinMinutes: DEFAULT_SETTINGS.jobs.linkedinMinutes }
    : {};

const IDLE: TaskState = { last: null, next: null, running: false, message: null, ok: null };

const DAY = 86_400_000;

const MOST_CONVERSATIONS = 60;
/** Nobody answers in a conversation that ended long ago, so an old one is not offered any more. */
const freshOnes = (targets: Target[], maxAgeDays: number, now = Date.now()) =>
  targets.filter(
    ({ postedAt }) =>
      !postedAt || Date.parse(postedAt) > now - Math.max(30, maxAgeDays) * 86_400_000,
  );

type Table = typeof t.posts | typeof t.engagements;

/**
 * The one place that reads and writes the database. Every write calls `changed()`, which tells
 * open tabs to pull a fresh snapshot.
 */
export class Store {
  private listeners = new Set<() => void>();
  private watchers = new Set<(tasks: string) => void>();
  private body: Promise<string> | null = null;
  /** Filled in by main.ts: the parts of the snapshot that live outside the database. */
  connections: () => Promise<Connections> = async () => {
    throw new Error("connections not wired");
  };
  filling: () => FillSession | null = () => null;
  tasks: () => Record<TaskName, TaskState> = () =>
    Object.fromEntries(TASKS.map((task) => [task, IDLE])) as Record<TaskName, TaskState>;

  constructor(readonly db: Db) {}

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  changed() {
    this.body = null;
    for (const listener of this.listeners) listener();
  }

  /** Progress is sent on its own, a few hundred bytes, not with everything else again. */
  onProgress(watcher: (tasks: string) => void) {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  }

  progressed() {
    this.body = null;
    if (!this.watchers.size) return;
    const tasks = JSON.stringify(this.tasks());
    for (const watcher of this.watchers) watcher(tasks);
  }

  async getMeta<T>(key: string): Promise<T | null> {
    const [row] = await this.db.select().from(t.meta).where(eq(t.meta.key, key));
    return row ? (row.value as T) : null;
  }

  async setMeta(key: string, value: unknown) {
    await this.db
      .insert(t.meta)
      .values({ key, value })
      .onConflictDoUpdate({ target: t.meta.key, set: { value } });
  }

  async deleteMeta(key: string) {
    await this.db.delete(t.meta).where(eq(t.meta.key, key));
  }

  async settings(): Promise<Settings> {
    const saved = (await this.getMeta<Partial<Settings>>("settings")) ?? {};
    const d = DEFAULT_SETTINGS;
    return {
      ...d,
      ...saved,
      profile: {
        ...d.profile,
        ...saved.profile,
        contact: { ...d.profile.contact, ...saved.profile?.contact },
      },
      cadence: { ...d.cadence, ...saved.cadence },
      publish: { ...d.publish, ...saved.publish },
      privacy: { ...d.privacy, ...saved.privacy },
      sources: { ...d.sources, ...saved.sources, t3: { ...d.sources.t3, ...saved.sources?.t3 } },
      posts: { ...d.posts, ...saved.posts },
      engage: engageSettings(saved),
      jobs: {
        ...d.jobs,
        ...saved.jobs,
        ...scanTime(saved.jobs),
        sources: { ...d.jobs.sources, ...saved.jobs?.sources },
      },
      strider: { ...d.strider, ...saved.strider },
      fill: { ...d.fill, ...saved.fill },
      llm: { ...d.llm, ...saved.llm },
    };
  }

  async saveSettings(settings: Settings) {
    await this.setMeta("settings", settings);
    this.changed();
  }

  async ssi(): Promise<SsiState> {
    const saved = await this.getMeta<Partial<SsiState>>("ssi");
    return {
      reading: saved?.reading ?? null,
      habits: { ...NO_HABITS, ...saved?.habits },
      real: saved?.real ?? null,
    };
  }

  async saveSsi(patch: Partial<SsiState>) {
    await this.setMeta("ssi", { ...(await this.ssi()), ...patch });
    this.changed();
  }

  // Posts and engagements share a shape: id, status, created time and the JSON record.

  private async saveRow<T extends Post | Engagement>(table: Table, item: T) {
    const row = { id: item.id, status: item.status, createdAt: item.createdAt, data: item };
    await this.db
      .insert(table)
      .values(row as never)
      .onConflictDoUpdate({ target: table.id, set: { status: item.status, data: item } as never });
    this.changed();
    return item;
  }

  async post(id: string): Promise<Post | null> {
    const [row] = await this.db.select().from(t.posts).where(eq(t.posts.id, id));
    return row?.data ?? null;
  }

  savePost(post: Post) {
    return this.saveRow(t.posts, { ...post, updatedAt: Date.now() });
  }

  async postsWith(...statuses: Post["status"][]): Promise<Post[]> {
    const rows = await this.db.select().from(t.posts).where(inArray(t.posts.status, statuses));
    return rows.map((row) => row.data);
  }

  async engagement(id: string): Promise<Engagement | null> {
    const [row] = await this.db.select().from(t.engagements).where(eq(t.engagements.id, id));
    return row?.data ?? null;
  }

  saveEngagement(item: Engagement) {
    return this.saveRow(t.engagements, { ...item, updatedAt: Date.now() });
  }

  async conversations(kind: EngageKind): Promise<Target[]> {
    const saved = (await this.getMeta<Target[]>(`conversations:${kind}`)) ?? [];
    const { maxAgeDays } = (await this.settings()).engage[kind];
    return freshOnes(saved, maxAgeDays);
  }

  saveConversations(kind: EngageKind, targets: Target[]) {
    return this.setMeta(`conversations:${kind}`, targets.slice(0, MOST_CONVERSATIONS));
  }

  async engagementsWith(...statuses: Engagement["status"][]): Promise<Engagement[]> {
    const rows = await this.db
      .select()
      .from(t.engagements)
      .where(inArray(t.engagements.status, statuses));
    return rows.map((row) => row.data);
  }

  async job(id: string): Promise<{ job: Job; description: string } | null> {
    const [row] = await this.db.select().from(t.jobs).where(eq(t.jobs.id, id));
    return row ? { job: row.data, description: row.description } : null;
  }

  async saveJob(job: Job, description?: string) {
    await this.db
      .insert(t.jobs)
      .values({
        id: job.id,
        status: job.status,
        foundAt: job.foundAt,
        data: job,
        description: description ?? "",
      })
      .onConflictDoUpdate({
        target: t.jobs.id,
        set: {
          status: job.status,
          data: job,
          ...(description === undefined ? {} : { description }),
        },
      });
    this.changed();
    return job;
  }

  async knownJobIds(ids: string[]): Promise<Set<string>> {
    const known = new Set<string>();
    for (let at = 0; at < ids.length; at += 400) {
      const rows = await this.db
        .select({ id: t.jobs.id })
        .from(t.jobs)
        .where(inArray(t.jobs.id, ids.slice(at, at + 400)));
      for (const row of rows) known.add(row.id);
    }
    return known;
  }

  async jobsWith(...statuses: Job["status"][]): Promise<Job[]> {
    const rows = await this.db.select().from(t.jobs).where(inArray(t.jobs.status, statuses));
    return rows.map((row) => row.data);
  }

  /** Jobs with a reminder on them, whatever their status. */
  async jobsToRemind(): Promise<Job[]> {
    const rows = await this.db
      .select({ data: t.jobs.data })
      .from(t.jobs)
      .where(sql`json_type(${t.jobs.data}, '$.reminder') = 'object'`);
    return rows.map((row) => row.data);
  }

  /** Jobs whose tags are missing, or came from the words alone, with their descriptions. */
  async jobsToTag(by: "missing" | "rules"): Promise<{ job: Job; description: string }[]> {
    const rows = await this.db
      .select()
      .from(t.jobs)
      .where(
        by === "missing"
          ? sql`json_type(${t.jobs.data}, '$.tags') is null`
          : sql`json_extract(${t.jobs.data}, '$.tags.by') = 'rules' and ${t.jobs.status} <> 'dismissed'`,
      );
    return rows.map((row) => ({ job: row.data, description: row.description }));
  }

  /** Many jobs at once, in one go, so open tabs hear about it a single time. */
  async saveJobs(jobs: Job[]) {
    if (!jobs.length) return;
    await this.db.transaction(async (tx) => {
      for (const job of jobs)
        await tx.update(t.jobs).set({ data: job }).where(eq(t.jobs.id, job.id));
    });
    this.changed();
  }

  /** Everyone and everything ever listed. */
  async outreach(): Promise<OutreachItem[]> {
    const rows = await this.db.select({ data: t.people.data }).from(t.people);
    return rows.map((row) => row.data);
  }

  async outreachItem(id: string): Promise<OutreachItem | null> {
    const [row] = await this.db.select().from(t.people).where(eq(t.people.id, id));
    return row?.data ?? null;
  }

  async saveOutreach(items: OutreachItem[]) {
    if (items.length)
      await this.db.transaction(async (tx) => {
        for (const data of items) {
          const { id, kind, status, day, doneAt } = data;
          const row = { kind, status, day, doneAt, data };
          await tx
            .insert(t.people)
            .values({ id, ...row })
            .onConflictDoUpdate({ target: t.people.id, set: row });
        }
      });
    this.changed();
  }

  async peopleList(): Promise<PeopleList> {
    const day = await this.getMeta<string>("peopleDay");
    const [items, ticks] = await Promise.all([
      this.db
        .select({ data: t.people.data })
        .from(t.people)
        .where(eq(t.people.day, day ?? "")),
      this.db
        .select({ kind: t.people.kind, at: t.people.doneAt })
        .from(t.people)
        .where(
          and(
            eq(t.people.status, "done"),
            or(eq(t.people.kind, "group"), gt(t.people.doneAt, Date.now() - WINDOW_DAYS * DAY)),
          ),
        ),
    ]);
    return {
      day,
      items: items.map((row) => row.data).sort((a, b) => a.createdAt - b.createdAt),
      ticks: ticks.map(({ kind, at }) => ({ kind, at: at ?? 0 })),
    };
  }

  /** People seen in your list of connections, and when it was last opened. */
  async connectionsSeen(): Promise<{ at: number; people: Pick<Poster, "name" | "url">[] }> {
    return (await this.getMeta("connections")) ?? { at: 0, people: [] };
  }

  /** The list is read from the top, so what earlier readings saw is kept. */
  async sawConnections(people: Pick<Poster, "name" | "url">[]) {
    const all = new Map(
      [...people, ...(await this.connectionsSeen()).people].map((person) => [person.url, person]),
    );
    await this.setMeta("connections", { at: Date.now(), people: [...all.values()].slice(0, 5000) });
  }

  async saveActivity(items: ActivityItem[]) {
    if (!items.length) return;
    // A note or a used item keeps its link to the post that used it.
    const existing = await this.db
      .select()
      .from(t.activity)
      .where(
        inArray(
          t.activity.id,
          items.map((item) => item.id),
        ),
      );
    const before = new Map(existing.map((row) => [row.id, row.data]));
    for (let at = 0; at < items.length; at += 200) {
      const rows = items.slice(at, at + 200).map((item) => {
        const old = before.get(item.id);
        const data = { ...item, usedBy: old?.usedBy ?? item.usedBy };
        // A thread keeps its takeaway until it changes; a thread that moved on is read again.
        if (item.kind === "thread" && old?.checked && old.at === item.at) {
          data.takeaway = old.takeaway ?? null;
          data.checked = true;
        }
        return { id: item.id, at: item.at, data };
      });
      await this.db
        .insert(t.activity)
        .values(rows)
        .onConflictDoUpdate({
          target: t.activity.id,
          set: { at: sql`excluded.at`, data: sql`excluded.data` },
        });
    }
    this.changed();
  }

  async activitySince(since: number): Promise<ActivityItem[]> {
    const rows = await this.db
      .select()
      .from(t.activity)
      .where(sql`${t.activity.at} >= ${since}`)
      .orderBy(desc(t.activity.at));
    return rows.map((row) => row.data);
  }

  async markUsed(ids: string[], postId: string) {
    if (!ids.length) return;
    const rows = await this.db.select().from(t.activity).where(inArray(t.activity.id, ids));
    for (const row of rows) {
      await this.db
        .update(t.activity)
        .set({ data: { ...row.data, usedBy: postId } })
        .where(eq(t.activity.id, row.id));
    }
  }

  async saveRun(run: Run) {
    await this.db
      .insert(t.runs)
      .values({ id: run.id, startedAt: run.startedAt, data: run })
      .onConflictDoUpdate({ target: t.runs.id, set: { data: run } });
    // A short history is enough to see what ran and why something failed.
    const old = Date.now() - 45 * 86_400_000;
    await this.db.delete(t.runs).where(lt(t.runs.startedAt, old));
    this.changed();
  }

  /** Work that was under way when Herald last stopped did not finish; the history should say so. */
  async closeRuns(): Promise<Run[]> {
    const open: Run[] = [];
    for (const { data: run } of await this.db.select().from(t.runs)) {
      if (run.ok !== null) continue;
      open.push(run);
      await this.saveRun({
        ...run,
        ok: false,
        message: "Stopped before it finished, because Herald closed",
      });
    }
    return open;
  }

  async snapshot(): Promise<Snapshot> {
    const { db } = this;
    const [
      settings,
      posts,
      engagements,
      jobs,
      runs,
      connections,
      ssi,
      people,
      savedPosts,
      savedArticles,
    ] = await Promise.all([
      this.settings(),
      db.select().from(t.posts).orderBy(desc(t.posts.createdAt)).limit(120),
      db.select().from(t.engagements).orderBy(desc(t.engagements.createdAt)).limit(80),
      db
        .select({ data: t.jobs.data })
        .from(t.jobs)
        // The ones you hid can be brought back. The many Herald turned down never leave the server.
        .where(
          or(
            ne(t.jobs.status, "dismissed"),
            sql`json_extract(${t.jobs.data}, '$.hiddenAt') is not null`,
          ),
        )
        .orderBy(desc(t.jobs.foundAt))
        .limit(800),
      db.select().from(t.runs).orderBy(desc(t.runs.startedAt)).limit(60),
      this.connections(),
      this.ssi(),
      this.peopleList(),
      this.conversations("post"),
      this.conversations("article"),
    ]);
    return {
      settings,
      posts: posts.map((row) => row.data),
      engagements: engagements.map((row) => row.data),
      conversations: { post: savedPosts, article: savedArticles },
      jobs: jobs.map((row) => row.data),
      runs: runs.map((row) => row.data),
      tasks: this.tasks(),
      connections,
      ssi,
      people,
      filling: this.filling(),
    };
  }

  /** The snapshot as JSON, built once per change and shared by every tab that asks. */
  json(): Promise<string> {
    this.body ??= this.snapshot().then((snapshot) => JSON.stringify(snapshot));
    const body = this.body;
    body.catch(() => {
      if (this.body === body) this.body = null;
    });
    return body;
  }
}
