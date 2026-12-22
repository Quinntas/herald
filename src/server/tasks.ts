import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type {
  ActivityItem,
  Card,
  Engagement,
  EngageKind,
  FormAnswer,
  Job,
  Post,
  PostImage,
  PostStyle,
  PostTopic,
  PostVariant,
  PrivacyFlag,
  Progress,
  Run,
  Settings,
  StriderForm,
  Target,
  TaskName,
  TaskState,
} from "../core/types.ts";
import { pageName } from "../core/follow.ts";
import {
  answered,
  answerProblems,
  carryAnswers,
  EMPTY_ANSWER,
  formProblem,
  questionKey,
  sameQuestions,
  TEXT_LIMIT,
} from "../core/form.ts";
import { NOTE_MAX, STYLES } from "../core/types.ts";
import { collectActivity } from "./activity.ts";
import { BrowserError, type Browsers, type Reader } from "./browser.ts";
import { Checkpoint } from "./checkpoint.ts";
import { CARD_HEIGHT, CARD_WIDTH, cardHtml } from "./cards/index.ts";
import { CV_DIR, cvText } from "./cv.ts";
import { DATA_DIR } from "./db/client.ts";
import { discover, opening } from "./discover.ts";
import { readDiscussion } from "./discussion.ts";
import type { Google } from "./google.ts";
import { FEED_URL, looksHiring, postRank, postSearchUrl, type FeedPost } from "./hiring.ts";
import {
  extractEmails,
  FETCHERS,
  linkedin as linkedinJobs,
  relevance,
  shortlist,
  toJob,
  type Found,
  type ListingProgress,
} from "./jobs.ts";
import { NeedsBrowser, type LinkedIn } from "./linkedin.ts";
import type { Llm } from "./llm.ts";
import { LinkedInBusy, type Listed } from "./pages.ts";
import { scanText } from "./privacy.ts";
import { photoDataUri } from "./profile.ts";
import {
  applicationsPrompt,
  applicationsSchema,
  commentForPrompt,
  commentSchema,
  formPrompt,
  formSchema,
  hiringPostsPrompt,
  hiringPostsSchema,
  hiringReadPrompt,
  hiringReadSchema,
  pickPrompt,
  pickSchema,
  postPrompt,
  postSchemaFor,
  restylePrompt,
  restyleSchemaFor,
  rewritePrompt,
  scorePrompt,
  scoreSchema,
  takeawayPrompt,
  takeawaySchema,
  type PostDraft,
} from "./prompts.ts";
import { TASKS, type Store } from "./store.ts";
import {
  invitationUrl,
  listInvitations,
  readInvitation,
  readProfile,
  StriderChanged,
  StriderSignedOut,
  submitForm,
  type Invitation,
  type StriderProfile,
} from "./strider.ts";

/** Postings and hiring posts Claude reads per scan. The rest wait for the next one. */
const MOST_SCORED = 240;
const MOST_POSTS = 90;

export const MEDIA_DIR = join(DATA_DIR, "media");
mkdirSync(MEDIA_DIR, { recursive: true });
mkdirSync(CV_DIR, { recursive: true });

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
/** The reason, not the wrapper: a failed query says which one, and its cause says why. */
const errorText = (error: unknown): string =>
  !(error instanceof Error)
    ? String(error)
    : error.cause instanceof Error
      ? errorText(error.cause)
      : error.message;

export class TaskError extends Error {
  override name = "TaskError";
}

/** The next time the clock shows `hour`, at least `after` from now. Weekends skipped if asked. */
export function nextSlot(from: number, hour: number, weekdaysOnly: boolean): number {
  const date = new Date(from);
  date.setMinutes(0, 0, 0);
  date.setHours(hour);
  if (date.getTime() <= from) date.setDate(date.getDate() + 1);
  while (weekdaysOnly && (date.getDay() === 0 || date.getDay() === 6))
    date.setDate(date.getDate() + 1);
  return date.getTime();
}

function trimCard(card: Card): Card {
  const kicker = clip(card.kicker.toUpperCase(), 40);
  const lines = (from: string[], most: number, length: number) =>
    from
      .filter((line) => line.trim())
      .slice(0, most)
      .map((line) => clip(line, length));
  switch (card.template) {
    case "insight":
      return {
        ...card,
        kicker,
        title: clip(card.title, 110),
        points: lines(card.points, 4, 130),
      };
    case "code":
      return {
        ...card,
        kicker,
        title: clip(card.title, 90),
        code: card.code.split("\n").slice(0, 20).join("\n"),
      };
    case "flow":
      return { ...card, kicker, title: clip(card.title, 90), steps: lines(card.steps, 5, 80) };
    case "compare":
      return { ...card, kicker, title: clip(card.title, 90), note: clip(card.note, 160) };
    case "terminal":
      return { ...card, kicker, title: clip(card.title, 90), lines: lines(card.lines, 14, 80) };
    case "essay":
      return {
        ...card,
        kicker,
        title: clip(card.title, 90),
        deck: clip(card.deck, 180),
        quote: clip(card.quote, 200),
      };
    case "poster":
      return {
        ...card,
        kicker,
        title: clip(card.title, 110),
        lines: lines(card.lines, 5, 26),
        note: clip(card.note, 140),
      };
    case "diagram":
      return {
        ...card,
        kicker,
        title: clip(card.title, 90),
        lines: lines(card.lines, 5, 110),
        note: clip(card.note, 150),
      };
    case "sketch":
      return {
        ...card,
        kicker,
        title: clip(card.title, 80),
        lines: lines(card.lines, 4, 80),
        note: clip(card.note, 120),
      };
    case "stat":
      return {
        ...card,
        kicker,
        title: clip(card.title, 110),
        value: clip(card.value, 10),
        lines: lines(card.lines, 4, 60),
        note: clip(card.note, 160),
      };
    case "dialogue":
      return { ...card, kicker, title: clip(card.title, 90), lines: lines(card.lines, 4, 150) };
  }
}

/** Every word on the card, for the privacy check. */
const cardText = (card: Card): string =>
  Object.entries(card)
    .filter(([key]) => key !== "template")
    .flatMap(([, value]) =>
      typeof value === "string" ? value : Array.isArray(value) ? value : Object.values(value),
    )
    .join("\n");

const cleanTag = (tag: string) => tag.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
const tagsFrom = (tags: string[]) => [...new Set(tags.map(cleanTag).filter(Boolean))].slice(0, 5);

export interface Deps {
  store: Store;
  llm: Llm;
  linkedin: LinkedIn;
  google: Google;
  browsers: Browsers;
  appUrl: string;
}

const targetFrom = (item: Listed, why: string): Target => ({
  url: item.url,
  author: item.author || pageName(item.url),
  headline: item.person ? "" : "Company page",
  title: clip(item.text.split("\n").find((line) => line.trim()) ?? "", 160),
  excerpt: clip(item.text, 900),
  postedAt: item.postedAt ? new Date(item.postedAt).toISOString() : null,
  why,
  comments: item.comments,
  likes: item.likes,
});

type Report = (done: number, step: string) => void;

/**
 * Keeps the bar moving while Claude writes, which says nothing until it is done: closer and closer
 * to `to`, never past it, at a pace that covers most of the way in `usually` milliseconds.
 */
async function during<T>(
  report: Report,
  [from, to]: [number, number],
  step: string,
  usually: number,
  work: Promise<T>,
): Promise<T> {
  const started = Date.now();
  const move = () =>
    report(from + (to - from) * (1 - Math.exp((-2 * (Date.now() - started)) / usually)), step);
  move();
  const timer = setInterval(move, 1_000);
  try {
    return await work;
  } finally {
    clearInterval(timer);
  }
}

/** The result of a piece of a scan: from before a restart when it was done then, or new. */
async function kept<T>(checkpoint: Checkpoint, part: string, work: () => Promise<T>): Promise<T> {
  const before = checkpoint.get<T>(part);
  if (before !== undefined) return before;
  const result = await work();
  checkpoint.set(part, result);
  return result;
}

/** What decides the results of a scan. With any of it changed, half a scan is of no use. */
const scanKey = ({ jobs }: Settings) =>
  JSON.stringify([
    // Strider has a task of its own.
    { ...jobs.sources, strider: undefined },
    jobs.queries,
    jobs.searches,
    jobs.postSearches,
    jobs.locations,
    jobs.remoteOnly,
    jobs.maxAgeWeeks,
    jobs.exclude,
  ]);

/** How long before a deadline Herald says it once more. */
const REMIND = 12 * HOUR;
/** Answers of yours kept for later forms. The oldest go first. */
const MOST_ANSWERS = 80;
/** Strider jobs that can still be filled in. */
const FILLING = new Set<Job["status"]>(["new", "drafted", "failed"]);

const deadlineText = (deadline: number | null) =>
  deadline === null
    ? "no deadline"
    : `answer by ${new Date(deadline).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" })}`;

/** A text over the limit ends at its last whole sentence, or is left as it is for you to cut. */
function fitText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max).match(/^[\s\S]*[.!?](?=\s|$)/)?.[0];
  return cut && cut.length > max / 2 ? cut : text;
}

const COMMENT_KIND: Partial<Record<TaskName, EngageKind>> = {
  "comment-post": "post",
  "comment-article": "article",
};
/** Tasks that leave a draft for you. They wait while the last one is unread, and retry sooner. */
const DRAFTING = new Set<TaskName>(["post", "comment-post", "comment-article"]);

/**
 * Everything Herald does on its own, and everything that happens after you approve. Drafting
 * runs on a schedule; sending happens only for items you approved, at the time they were given.
 */
export class Tasks {
  private state = Object.fromEntries(
    TASKS.map((name): [TaskName, TaskState] => [
      name,
      { last: null, next: null, running: false, message: null, ok: null, progress: null },
    ]),
  ) as Record<TaskName, TaskState>;
  /** After a failure, when to try again. */
  private retryAt: Partial<Record<TaskName, number>> = {};
  /** A job scan was cut short when Herald last stopped, and goes on as soon as it can. */
  private unfinished = false;
  private checkpoint: Checkpoint | null = null;
  private lastReport = 0;
  private sending = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: Deps) {}

  get states() {
    return this.state;
  }

  // ———————————————————————————————————————— scheduling

  async start() {
    const cut = await this.deps.store.closeRuns();
    const scan = Checkpoint.state();
    this.unfinished =
      scan === "waiting" ||
      (scan === "none" &&
        cut.some((run) => run.task === "jobs" && Date.now() - run.startedAt < DAY));
    const saved = await this.deps.store.getMeta<Partial<Record<TaskName, number>>>("lastRuns");
    for (const name of TASKS) {
      this.state[name].last = saved?.[name] ?? null;
      // Posts and articles were once a single task; the last comment drafted says when each ran.
      const kind = COMMENT_KIND[name];
      if (kind && !saved?.[name]) {
        const drafted = (
          await this.deps.store.engagementsWith("pending", "scheduled", "done", "failed")
        ).filter((item) => item.kind === kind);
        this.state[name].last = drafted.length
          ? Math.max(...drafted.map((item) => item.createdAt))
          : null;
      }
    }
    // Cut short while going out. You approved them, and Strider is asked first whether it has them.
    for (const job of await this.deps.store.jobsWith("sending"))
      if (job.strider) await this.deps.store.saveJob({ ...job, status: "scheduled" });
    await this.plan();
    this.timer = setInterval(() => void this.tick(), 30_000);
    setTimeout(() => void this.tick(), 5_000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.checkpoint?.freeze();
  }

  /** When each task runs next, from its last run and your cadence. Drafts are ready by morning. */
  async plan() {
    const settings = await this.deps.store.settings();
    const now = Date.now();
    const { cadence } = settings;
    const draftAt = (last: number | null, days: number) =>
      last === null
        ? nextSlot(now, cadence.draftHour, false)
        : nextSlot(last + days * DAY - 12 * HOUR, cadence.draftHour, false);
    this.state.post.next = draftAt(this.state.post.last, cadence.postDays);
    for (const [name, kind] of Object.entries(COMMENT_KIND) as [TaskName, EngageKind][])
      this.state[name].next = draftAt(this.state[name].last, settings.engage[kind].everyDays);
    this.state.jobs.next =
      (this.state.jobs.last ?? now - cadence.jobsHours * HOUR + 2 * 60_000) +
      cadence.jobsHours * HOUR;
    if (this.unfinished) this.state.jobs.next = now;
    const everyStrider = settings.strider.everyHours * HOUR;
    this.state.strider.next =
      settings.jobs.sources.strider && this.deps.browsers.strider.signedIn
        ? (this.state.strider.last ?? now - everyStrider + 60_000) + everyStrider
        : null;
    this.state.activity.next = (this.state.activity.last ?? now - 6 * HOUR + 30_000) + 6 * HOUR;
    for (const name of TASKS) {
      const retry = this.retryAt[name];
      if (retry && retry > now) this.state[name].next = retry;
    }
    this.deps.store.changed();
  }

  private async tick() {
    const now = Date.now();
    for (const name of TASKS) {
      const task = this.state[name];
      if (!task.running && task.next !== null && task.next <= now)
        void this.run(name).catch(() => {});
    }
    await this.sendDue().catch((error: unknown) => console.error("[herald] sending failed", error));
  }

  private async log(run: Run) {
    await this.deps.store.saveRun(run).catch(() => {});
  }

  /** Says how far a task is. Open tabs hear about it a few times a second at most. */
  private report(name: TaskName, progress: Progress) {
    this.state[name].progress = progress;
    const now = Date.now();
    if (now - this.lastReport < 200) return;
    this.lastReport = now;
    this.deps.store.progressed();
  }

  /** Runs a task now. A run already in progress is joined, not repeated. */
  async run(
    name: TaskName,
    options: {
      topic?: PostTopic | null;
      style?: PostStyle | null;
      hint?: string | null;
      manual?: boolean;
    } = {},
  ) {
    const task = this.state[name];
    if (task.running) throw new TaskError("That is already running");
    // On schedule, a draft still waiting for you holds the next one back; it checks again later.
    const kind = COMMENT_KIND[name];
    if (!options.manual && DRAFTING.has(name)) {
      const waiting = kind
        ? (await this.deps.store.engagementsWith("pending")).some((item) => item.kind === kind)
        : (await this.deps.store.postsWith("pending")).length > 0;
      if (waiting) {
        task.message = "Waiting for you to review the last draft";
        task.next = this.retryAt[name] = Date.now() + 6 * HOUR;
        this.deps.store.changed();
        return;
      }
    }
    task.running = true;
    if (name === "jobs") this.unfinished = false;
    task.message = null;
    task.progress = { done: 0, total: 100, step: "Starting" };
    this.deps.store.changed();
    const run: Run = {
      id: crypto.randomUUID(),
      task: name,
      startedAt: Date.now(),
      finishedAt: null,
      ok: null,
      message: "Running",
    };
    await this.log(run);
    try {
      const report: Report = (done, step) => this.report(name, { done, total: 100, step });
      const message = kind
        ? await this.draftEngagement(kind, report)
        : name === "post"
          ? await this.draftPost(options, report)
          : name === "jobs"
            ? await this.scanJobs(report)
            : name === "applications"
              ? await this.draftApplications(report)
              : name === "strider"
                ? await this.checkStrider(report)
                : await this.refreshActivity(undefined, report);
      delete this.retryAt[name];
      Object.assign(task, { ok: true, message, last: Date.now() });
      Object.assign(run, { ok: true, message });
    } catch (error) {
      const message = errorText(error);
      Object.assign(task, { ok: false, message });
      // A search that found nothing is not the comment for this week: it tries again today.
      if (DRAFTING.has(name)) this.retryAt[name] = Date.now() + 6 * HOUR;
      else task.last = Date.now();
      Object.assign(run, { ok: false, message });
      console.error(`[herald] ${name} failed:`, message);
      throw error;
    } finally {
      task.running = false;
      task.progress = null;
      const lastRuns = Object.fromEntries(
        Object.entries(this.state).map(([key, value]) => [key, value.last]),
      );
      await this.deps.store.setMeta("lastRuns", lastRuns);
      run.finishedAt = Date.now();
      await this.log(run);
      await this.plan();
    }
  }

  // ———————————————————————————————————————— activity

  async refreshActivity(days?: number, report: Report = () => {}): Promise<string> {
    const settings = await this.deps.store.settings();
    const window = days ?? Math.max(14, settings.sources.lookbackDays);
    report(4, "Reading commits, pull requests and agent threads");
    const { items, errors } = await collectActivity(settings, window);
    report(45, "Reading your agent threads for lessons");
    await this.deps.store.saveActivity(items);
    const lessons = await this.extractTakeaways(settings, (part, step) =>
      report(45 + part * 55, step),
    ).catch((error: unknown) => {
      errors.push(`takeaways: ${errorText(error)}`);
      return 0;
    });
    const threads = items.filter((item) => item.kind === "thread").length;
    const note = errors.length ? ` (${errors.length} sources failed: ${errors[0]})` : "";
    const code = items.length - threads;
    return `Read ${code} commits and pull requests${threads ? ` and ${threads} T3 threads` : ""} from the last ${window} days${lessons ? `, found ${lessons} new takeaways` : ""}${note}`;
  }

  /**
   * Reads new or changed agent threads and keeps what is worth telling, in a sentence or two.
   * Up to 30 threads a run, newest first, so a busy week does not turn into one huge request.
   */
  async extractTakeaways(settings: Settings, report: Report = () => {}): Promise<number> {
    const { store, llm } = this.deps;
    if (llm.mode === "none") return 0;
    const pending = (await store.activitySince(Date.now() - 30 * DAY))
      .filter((item) => item.kind === "thread" && !item.checked)
      .slice(0, 30);
    let found = 0;
    for (let at = 0; at < pending.length; at += 10) {
      const group = pending.slice(at, at + 10);
      report(at / pending.length, `Finding lessons in ${pending.length} agent threads`);
      const ask = takeawayPrompt(
        settings,
        group.map((item) => ({
          id: item.id,
          title: item.title,
          project: item.repo,
          digest: item.detail,
        })),
      );
      const result = await llm.ask({
        ...ask,
        schema: takeawaySchema,
        model: settings.llm.model,
        effort: "low",
        label: "thread takeaways",
      });
      const byId = new Map(result.results.map((row) => [row.id, row.takeaway?.trim() || null]));
      const updated = group.map((item) => ({
        ...item,
        takeaway: byId.get(item.id) ?? null,
        checked: true,
      }));
      found += updated.filter((item) => item.takeaway).length;
      await store.saveActivity(updated);
    }
    return found;
  }

  /** Work sent by `bun run sync` from your computer, for when Herald runs on a server. */
  async ingest(items: ActivityItem[]): Promise<number> {
    const clean = items
      .filter((item) => item.kind === "commit" || item.kind === "pr" || item.kind === "thread")
      .map((item) => ({ ...item, usedBy: null }));
    await this.deps.store.saveActivity(clean);
    const settings = await this.deps.store.settings();
    void this.extractTakeaways(settings)
      .then(() => this.deps.store.changed())
      .catch((error: unknown) => console.error("[herald] takeaways failed", errorText(error)));
    return clean.length;
  }

  // ———————————————————————————————————————— posts

  private async material(
    settings: Settings,
    report: Report,
  ): Promise<{ items: ActivityItem[]; days: number }> {
    await this.refreshActivity(Math.max(settings.sources.lookbackDays, 3), (done, step) =>
      report(done * 0.25, step),
    ).catch(() => {});
    // Fresh work first. When the last days were quiet, reach further back for work never used.
    for (const days of [settings.sources.lookbackDays, 14, 45, 120, 365]) {
      if (days > 14) {
        report(26, `A quiet stretch, looking ${days} days back`);
        await this.refreshActivity(days).catch(() => {});
      }
      const items = (await this.deps.store.activitySince(Date.now() - days * DAY)).filter(
        (item) => item.usedBy === null || days === settings.sources.lookbackDays,
      );
      // Threads count through their takeaway: the lesson, with the conversation as background.
      const useful = items
        .filter((item) =>
          item.kind === "thread"
            ? Boolean(item.takeaway)
            : item.kind !== "commit" || item.title.length > 12,
        )
        .map((item) =>
          item.kind === "thread"
            ? {
                ...item,
                title: item.takeaway ?? item.title,
                detail: `From an agent conversation, "${item.title}":\n${item.detail}`,
              }
            : item,
        );
      if (useful.length >= 3) return { items: useful, days };
    }
    return { items: [], days: settings.sources.lookbackDays };
  }

  private async drawCard(card: Card, settings: Settings): Promise<PostImage> {
    const id = `${crypto.randomUUID()}.png`;
    const bytes = await this.deps.browsers.render(
      cardHtml(card, {
        name: settings.profile.name || "Herald",
        headline: settings.profile.headline,
        photo: await photoDataUri(settings.profile.photo),
      }),
      CARD_WIDTH,
      CARD_HEIGHT,
    );
    await Bun.write(join(MEDIA_DIR, id), bytes);
    return {
      id,
      alt: card.title.replaceAll("**", ""),
      source: "card",
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
    };
  }

  private postFlags(
    post: Pick<Post, "body" | "hashtags" | "card">,
    settings: Settings,
  ): PrivacyFlag[] {
    const text = [post.body, post.hashtags.join(" "), post.card ? cardText(post.card) : ""].join(
      "\n",
    );
    return scanText(text, settings.privacy.blockedTerms);
  }

  /** Styles take turns, so two posts in a row never look or read alike. */
  private nextStyle(settings: Settings, posts: Post[]): PostStyle {
    const styles = settings.posts.styles.length ? settings.posts.styles : (["signal"] as const);
    const lastUsed = (name: PostStyle) =>
      Math.max(
        0,
        ...posts.filter((post) => (post.style ?? "signal") === name).map((post) => post.createdAt),
      );
    return [...styles].sort((a, b) => lastUsed(a) - lastUsed(b))[0] ?? "signal";
  }

  async draftPost(
    options: { topic?: PostTopic | null; style?: PostStyle | null; hint?: string | null },
    report: Report,
  ): Promise<string> {
    const { store, llm } = this.deps;
    const settings = await store.settings();
    const { items, days } = await this.material(settings, report);
    const recent = (await store.postsWith("done", "scheduled", "pending")).sort(
      (a, b) => b.createdAt - a.createdAt,
    );
    // Topics take turns: the one used longest ago goes next. Your own work needs some activity.
    const topics: PostTopic[] = items.length ? ["built", "learned", "awareness"] : ["awareness"];
    const lastUsed = (name: PostTopic) =>
      recent.find((post) => post.topic === name)?.createdAt ?? 0;
    const topic =
      options.topic ?? [...topics].sort((a, b) => lastUsed(a) - lastUsed(b))[0] ?? "awareness";
    const style = options.style ?? this.nextStyle(settings, recent);
    const schema = postSchemaFor(style);
    const ask = postPrompt({
      settings,
      topic,
      style,
      hint: options.hint ?? null,
      activity: items,
      recent,
      windowDays: days,
    });
    const voice = STYLES[style].name.toLowerCase();
    let draft = await during(
      report,
      [30, 78],
      ask.web ? "Reading the news and writing the post" : `Writing the post, ${voice} style`,
      ask.web ? 120_000 : 45_000,
      llm.ask({
        ...ask,
        schema,
        model: settings.llm.model,
        effort: settings.llm.effort,
        label: "post draft",
      }),
    );
    let flags = this.postFlags(draft, settings);
    if (flags.length) {
      const rewrite = rewritePrompt(
        draft,
        flags.map((flag) => `${flag.note}: "${flag.match}"`),
        settings,
        style,
      );
      draft = await during(
        report,
        [78, 88],
        "Taking private details out",
        30_000,
        llm
          .ask({
            ...rewrite,
            schema,
            model: settings.llm.model,
            effort: "low",
            label: "privacy rewrite",
          })
          .catch(() => draft),
      );
      flags = this.postFlags(draft, settings);
    }
    report(90, "Drawing the image");
    const post = await this.savePostDraft(draft, style, flags, settings, items);
    await this.notify(
      settings,
      `A ${draft.topic === "awareness" ? "news" : "new"} post is ready: ${post.headline}`,
      `${post.body}\n\nReview it: ${this.deps.appUrl}/posts?id=${post.id}`,
    );
    return `Drafted “${post.headline}”`;
  }

  private async savePostDraft(
    draft: PostDraft,
    style: PostStyle,
    flags: PrivacyFlag[],
    settings: Settings,
    items: ActivityItem[],
  ) {
    const card = trimCard(draft.card);
    const image = await this.drawCard(card, settings);
    image.alt = clip(draft.alt || image.alt, 240);
    const used = new Set(draft.sourceIds);
    const now = Date.now();
    const post: Post = {
      id: crypto.randomUUID(),
      status: "pending",
      topic: draft.topic,
      headline: clip(draft.headline, 140),
      body: draft.body.trim(),
      hashtags: tagsFrom(draft.hashtags),
      images: [image],
      card,
      style,
      angle: draft.angle,
      sources: items
        .filter((item) => used.has(item.id))
        .map((item) => ({ id: item.id, title: item.title, repo: item.repo, url: item.url })),
      flags,
      scheduledFor: null,
      doneAt: null,
      url: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.store.savePost(post);
    return post;
  }

  async updatePost(
    id: string,
    patch: Partial<Pick<Post, "body" | "hashtags" | "headline" | "images">>,
  ) {
    const post = await this.mustPost(id);
    if (post.status === "done" || post.status === "sending")
      throw new TaskError("That post is already out");
    const settings = await this.deps.store.settings();
    const next = { ...post, ...patch };
    if (patch.hashtags)
      next.hashtags = [...new Set(patch.hashtags.map(cleanTag).filter(Boolean))].slice(0, 8);
    next.flags = this.postFlags(next, settings);
    if (next.status === "failed") next.status = "pending";
    return this.deps.store.savePost(next);
  }

  async redrawCard(id: string, card: Card) {
    const post = await this.mustPost(id);
    const settings = await this.deps.store.settings();
    const trimmed = trimCard(card);
    const image = await this.drawCard(trimmed, settings);
    const images = post.images.filter((item) => item.source !== "card");
    const next = { ...post, card: trimmed, images: [image, ...images] };
    next.flags = this.postFlags(next, settings);
    return this.deps.store.savePost(next);
  }

  /**
   * The same post in another style: new words, new typeface, new picture. The version you had is
   * kept, with your edits, so going back to it is instant.
   */
  async restylePost(id: string, style: PostStyle) {
    const before = await this.mustPost(id);
    if (before.status === "done" || before.status === "sending")
      throw new TaskError("That post is already out");
    const settings = await this.deps.store.settings();
    if ((before.style ?? "signal") === style) return before;
    let next: PostVariant | undefined = before.variants?.[style];
    if (!next) {
      const draft = await this.deps.llm.ask({
        ...restylePrompt(before, style, settings),
        schema: restyleSchemaFor(style),
        model: settings.llm.model,
        effort: settings.llm.effort,
        label: `${style} rewrite`,
      });
      const card = trimCard(draft.card);
      const image = await this.drawCard(card, settings);
      image.alt = clip(draft.alt || image.alt, 240);
      next = {
        headline: clip(draft.headline, 140),
        body: draft.body.trim(),
        hashtags: tagsFrom(draft.hashtags),
        images: [image],
        card,
      };
    }
    // Read again: the post may have been edited while Claude was writing.
    const post = await this.mustPost(id);
    if (post.status === "done" || post.status === "sending")
      throw new TaskError("That post is already out");
    const current = post.style ?? "signal";
    const variants = { ...post.variants };
    const { headline, body, hashtags, images, card } = post;
    variants[current] = { headline, body, hashtags, images, card };
    delete variants[style];
    const uploads = post.images.filter((image) => image.source === "upload");
    const drawn = next.images.filter((image) => image.source === "card");
    const restyled: Post = { ...post, ...next, images: [...drawn, ...uploads], style, variants };
    restyled.flags = this.postFlags(restyled, settings);
    if (restyled.status === "failed") restyled.status = "pending";
    return this.deps.store.savePost(restyled);
  }

  async addImage(id: string, bytes: Uint8Array, type: string, alt: string) {
    const post = await this.mustPost(id);
    const ext = type === "image/jpeg" ? "jpg" : type === "image/gif" ? "gif" : "png";
    const file = `${crypto.randomUUID()}.${ext}`;
    await Bun.write(join(MEDIA_DIR, file), bytes);
    const image: PostImage = { id: file, alt, source: "upload", width: 0, height: 0 };
    return this.deps.store.savePost({ ...post, images: [...post.images, image].slice(0, 9) });
  }

  private async mustPost(id: string): Promise<Post> {
    const post = await this.deps.store.post(id);
    if (!post) throw new TaskError("That post no longer exists");
    return post;
  }

  async approvePost(id: string, when: "now" | "slot" | number) {
    const post = await this.mustPost(id);
    if (!post.images.length) throw new TaskError("Every post needs at least one image");
    if (!post.body.trim()) throw new TaskError("The post is empty");
    if (!(await this.deps.linkedin.session()))
      throw new TaskError("Connect LinkedIn in Settings first");
    const settings = await this.deps.store.settings();
    const at =
      typeof when === "number"
        ? when
        : when === "now"
          ? Date.now()
          : nextSlot(Date.now(), settings.publish.slotHour, settings.publish.weekdaysOnly);
    await this.deps.store.savePost({ ...post, status: "scheduled", scheduledFor: at, error: null });
    if (at <= Date.now()) void this.sendDue();
  }

  async unschedulePost(id: string) {
    const post = await this.mustPost(id);
    if (post.status !== "scheduled") return;
    await this.deps.store.savePost({ ...post, status: "pending", scheduledFor: null });
  }

  async discardPost(id: string) {
    const post = await this.mustPost(id);
    if (post.status === "done") throw new TaskError("That post is already published");
    await this.deps.store.savePost({ ...post, status: "discarded" });
  }

  private async publishPost(post: Post) {
    const { store, linkedin, google } = this.deps;
    await store.savePost({ ...post, status: "sending" });
    try {
      const text =
        `${post.body.trim()}\n\n${post.hashtags.map((tag) => `#${tag}`).join(" ")}`.trim();
      const images = [];
      for (const image of post.images) {
        const file = Bun.file(join(MEDIA_DIR, image.id));
        if (!(await file.exists()))
          throw new TaskError("An image of this post is missing; redraw it");
        images.push({ bytes: await file.bytes(), alt: image.alt, title: post.headline });
      }
      const { url } = await linkedin.publish(text, images);
      await store.savePost({ ...post, status: "done", doneAt: Date.now(), url, error: null });
      await store.markUsed(
        post.sources.map((source) => source.id),
        post.id,
      );
      await this.log({
        id: crypto.randomUUID(),
        task: "publish",
        startedAt: Date.now(),
        finishedAt: Date.now(),
        ok: true,
        message: `Published “${post.headline}”`,
      });
      // A copy in Drive, so your posts live somewhere you own. Best effort.
      if (await google.session()) {
        const day = new Date().toISOString().slice(0, 10);
        await google
          .upload({
            name: `${day} ${post.headline}`,
            type: "text/plain",
            bytes: new TextEncoder().encode(`${text}\n\n${url}`),
            convertTo: "application/vnd.google-apps.document",
          })
          .catch(() => {});
        const first = post.images[0];
        if (first) {
          await google
            .upload({
              name: `${day} ${post.headline}.${first.id.split(".").pop()}`,
              type: first.id.endsWith("jpg") ? "image/jpeg" : "image/png",
              bytes: await Bun.file(join(MEDIA_DIR, first.id)).bytes(),
            })
            .catch(() => {});
        }
      }
    } catch (error) {
      await store.savePost({ ...post, status: "failed", error: errorText(error) });
      await this.log({
        id: crypto.randomUUID(),
        task: "publish",
        startedAt: Date.now(),
        finishedAt: Date.now(),
        ok: false,
        message: `Post failed: ${errorText(error)}`,
      });
    }
  }

  // ———————————————————————————————————————— comments

  /**
   * Finds conversations by reading LinkedIn's public pages, lets Claude choose where you have
   * something to add, then writes the comment against the discussion as it stands right now.
   */
  private async draftEngagement(kind: EngageKind, report: Report): Promise<string> {
    const { store, llm } = this.deps;
    const settings = await store.settings();
    const options = settings.engage[kind];
    const past = await store.engagementsWith(
      "pending",
      "scheduled",
      "done",
      "failed",
      "discarded",
      "sending",
    );
    const learnedKey = `learned:${kind}`;
    const learned = (await store.getMeta<string[]>(learnedKey)) ?? [];
    report(0, "Opening LinkedIn");
    const search = await this.withReader((reader) =>
      discover({
        kind,
        settings: options,
        skip: new Set(past.map((item) => item.target.url)),
        skipTexts: new Set(past.map((item) => opening(item.target.excerpt))),
        learned,
        reader,
        report: (done, total, step) => report(Math.min(1, done / total) * 60, step),
      }),
    );
    await store.setMeta(
      learnedKey,
      [...new Set([...search.learned, ...learned])]
        .filter((page) => !options.follow.includes(page))
        .slice(0, 24),
    );
    if (!search.found.length) {
      if (search.busy)
        throw new TaskError(
          "LinkedIn asked Herald to slow down before it found a conversation. It tries again in a few hours",
        );
      if (!search.seen)
        throw new TaskError(
          `None of the pages you follow showed any ${kind}s. Check the list in this page's settings`,
        );
      throw new TaskError(
        `Read ${search.seen} ${kind}s from the last ${options.maxAgeDays} days and none you have not seen had ${options.minComments} or more comments (the most was ${search.most}). Lower the minimum, look further back, or follow more pages in this page's settings`,
      );
    }

    // At most two by the same author, so the choice is between people, not one busy account.
    const perAuthor = new Map<string, number>();
    const shortlist = search.found
      .filter((item) => {
        const count = (perAuthor.get(item.author) ?? 0) + 1;
        perAuthor.set(item.author, count);
        return count <= 2;
      })
      .slice(0, 40);
    const chosen = await during(
      report,
      [62, 74],
      `Choosing among ${shortlist.length} busy ${kind}s`,
      20_000,
      llm.ask({
        ...pickPrompt(settings, kind, shortlist),
        schema: pickSchema,
        model: settings.llm.model,
        effort: settings.llm.effort,
        label: `${kind} choice`,
      }),
    );
    const picks = new Map<Listed, string>();
    for (const pick of chosen.picks) {
      const item = shortlist[pick.number - 1];
      if (item) picks.set(item, clip(pick.why, 240));
    }
    // You decide in the end, so when Claude likes none, the closest to your topics is offered.
    if (!picks.size)
      for (const item of shortlist.slice(0, 5)) picks.set(item, "Closest to your topics");

    const targets = [...picks].slice(0, 8).map(([item, why]) => targetFrom(item, why));
    const target: Target | null = await this.withReader(async (reader) => {
      for (const candidate of targets.slice(0, 4)) {
        report(76, `Reading the comments on ${candidate.author}'s ${kind}`);
        const facts = await readDiscussion(candidate.url, reader?.visit);
        if (!facts) continue;
        return {
          ...candidate,
          author: facts.author || candidate.author,
          title: facts.title || candidate.title,
          excerpt: clip(facts.text || candidate.excerpt, kind === "article" ? 2400 : 1500),
          comments: Math.max(facts.comments, candidate.comments ?? 0),
          likes: Math.max(facts.likes, candidate.likes ?? 0),
          discussion: facts.discussion,
        };
      }
      return null;
    });
    if (!target)
      throw new TaskError(
        `Found ${search.found.length} busy ${kind}s, but LinkedIn did not open the best ones. It tries again in a few hours`,
      );
    const body = await during(
      report,
      [80, 98],
      "Writing your comment",
      20_000,
      this.writeComment(settings, target),
    );
    const now = Date.now();
    const item: Engagement = {
      id: crypto.randomUUID(),
      kind,
      status: "pending",
      target,
      alternatives: targets.filter((other) => other.url !== target.url),
      body,
      flags: scanText(body, settings.privacy.blockedTerms),
      scheduledFor: null,
      doneAt: null,
      via: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    await store.saveEngagement(item);
    await this.notify(
      settings,
      `A comment is ready on ${target.author}'s ${kind}`,
      `${target.title}\n\n${body}\n\nReview it: ${this.deps.appUrl}/comments/${kind}s?id=${item.id}`,
    );
    return `Drafted a comment on ${target.author}'s ${kind}, picked from ${search.found.length} with ${options.minComments}+ comments`;
  }

  /** Reads LinkedIn through Herald's Firefox when it is signed in, and as a visitor otherwise. */
  private async withReader<T>(work: (reader: Reader | null) => Promise<T>): Promise<T> {
    const { browsers } = this.deps;
    if (!(await browsers.checkSession().catch(() => false))) return work(null);
    return browsers.read(work).catch((error: unknown) => {
      if (!(error instanceof BrowserError)) throw error;
      return work(null);
    });
  }

  /** The discussion as it is now: a rewrite or a switch a day later sees the newer comments. */
  private async freshTarget(target: Target): Promise<Target> {
    const facts = await this.withReader((reader) =>
      readDiscussion(target.url, reader?.visit),
    ).catch((error: unknown) => {
      if (error instanceof LinkedInBusy && !target.discussion)
        throw new TaskError("LinkedIn asked Herald to slow down. Try again in a few minutes");
      return null;
    });
    return facts
      ? {
          ...target,
          excerpt: clip(facts.text || target.excerpt, 2400),
          comments: Math.max(facts.comments, target.comments ?? 0),
          likes: Math.max(facts.likes, target.likes ?? 0),
          discussion: facts.discussion,
        }
      : target;
  }

  private async writeComment(settings: Settings, target: Target): Promise<string> {
    const ask = commentForPrompt(settings, target);
    const result = await this.deps.llm.ask({
      ...ask,
      schema: commentSchema,
      model: settings.llm.model,
      effort: settings.llm.effort,
      label: "comment",
    });
    return result.comment.trim();
  }

  private async mustEngagement(id: string): Promise<Engagement> {
    const item = await this.deps.store.engagement(id);
    if (!item) throw new TaskError("That comment no longer exists");
    return item;
  }

  async updateEngagement(id: string, body: string) {
    const item = await this.mustEngagement(id);
    if (item.status === "done" || item.status === "sending")
      throw new TaskError("That comment is already out");
    const settings = await this.deps.store.settings();
    return this.deps.store.saveEngagement({
      ...item,
      body,
      flags: scanText(body, settings.privacy.blockedTerms),
      status: item.status === "failed" ? "pending" : item.status,
    });
  }

  /** Switches to another post the search found and writes a fresh comment for it. */
  async switchTarget(id: string, url: string) {
    const item = await this.mustEngagement(id);
    const listed = item.alternatives.find((other) => other.url === url);
    if (!listed) throw new TaskError("That post is not among the alternatives");
    const target = await this.freshTarget(listed);
    const settings = await this.deps.store.settings();
    const body = await this.writeComment(settings, target);
    return this.deps.store.saveEngagement({
      ...item,
      target,
      alternatives: [item.target, ...item.alternatives.filter((other) => other.url !== url)],
      body,
      flags: scanText(body, settings.privacy.blockedTerms),
      status: "pending",
      error: null,
    });
  }

  async rewriteComment(id: string) {
    const item = await this.mustEngagement(id);
    const settings = await this.deps.store.settings();
    const target = await this.freshTarget(item.target);
    const body = await this.writeComment(settings, target);
    return this.deps.store.saveEngagement({
      ...item,
      target,
      body,
      flags: scanText(body, settings.privacy.blockedTerms),
      status: "pending",
      error: null,
    });
  }

  async approveEngagement(id: string, when: "now" | "slot") {
    const item = await this.mustEngagement(id);
    if (!item.body.trim()) throw new TaskError("The comment is empty");
    const settings = await this.deps.store.settings();
    const at =
      when === "now"
        ? Date.now()
        : nextSlot(Date.now(), settings.publish.slotHour, settings.publish.weekdaysOnly);
    await this.deps.store.saveEngagement({
      ...item,
      status: "scheduled",
      scheduledFor: at,
      error: null,
    });
    if (at <= Date.now()) void this.sendDue();
  }

  async unscheduleEngagement(id: string) {
    const item = await this.mustEngagement(id);
    if (item.status !== "scheduled") return;
    await this.deps.store.saveEngagement({ ...item, status: "pending", scheduledFor: null });
  }

  async discardEngagement(id: string) {
    const item = await this.mustEngagement(id);
    await this.deps.store.saveEngagement({ ...item, status: "discarded" });
  }

  async markEngagementDone(id: string) {
    const item = await this.mustEngagement(id);
    await this.deps.store.saveEngagement({
      ...item,
      status: "done",
      doneAt: Date.now(),
      via: "browser",
      error: null,
    });
  }

  private async postComment(item: Engagement) {
    const { store, linkedin, browsers } = this.deps;
    await store.saveEngagement({ ...item, status: "sending" });
    const settings = await store.settings();
    let via: Engagement["via"] = "api";
    try {
      try {
        await linkedin.comment(item.target.url, item.body.trim());
      } catch (error) {
        if (!(error instanceof NeedsBrowser)) throw error;
        via = "browser";
        await browsers.comment(item.target.url, item.body.trim(), settings.browserVisible);
      }
      await store.saveEngagement({ ...item, status: "done", doneAt: Date.now(), via, error: null });
      await this.log({
        id: crypto.randomUUID(),
        task: "publish",
        startedAt: Date.now(),
        finishedAt: Date.now(),
        ok: true,
        message: `Commented on ${item.target.author}'s ${item.kind}`,
      });
    } catch (error) {
      const message =
        error instanceof BrowserError || error instanceof Error ? error.message : String(error);
      await store.saveEngagement({ ...item, status: "failed", via, error: message });
      await this.log({
        id: crypto.randomUUID(),
        task: "publish",
        startedAt: Date.now(),
        finishedAt: Date.now(),
        ok: false,
        message: `Comment failed: ${message}`,
      });
    }
  }

  // ———————————————————————————————————————— jobs

  async scanJobs(report: Report): Promise<string> {
    const { store, llm } = this.deps;
    const settings = await store.settings();
    const errors: string[] = [];
    // Every scan looks at the whole window; what was seen before is skipped by id, so a missed
    // day or a new search still catches up.
    const maxAgeDays = settings.jobs.maxAgeWeeks * 7;
    const known = await this.knownIds();
    const checkpoint = Checkpoint.open(scanKey(settings));
    this.checkpoint = checkpoint;
    if (checkpoint.resumed) report(0, "Picking up where the last scan stopped");
    // LinkedIn takes minutes and the others seconds, so its own pace is most of this stretch.
    const { sources, linkedinMinutes } = settings.jobs;
    const wanted = Object.keys(FETCHERS).filter(
      (source) => source !== "linkedin" && sources[source as keyof typeof FETCHERS],
    );
    const slow = (sources.linkedin || sources["linkedin-posts"]) && linkedinMinutes > 0;
    let linkedinPart = 0;
    let linkedinStep = "";
    let boards = 0;
    const boardsReport = () => {
      const others = wanted.length ? boards / wanted.length : 1;
      report(
        55 * (slow ? 0.12 * others + 0.88 * linkedinPart : others),
        linkedinStep || `Reading job boards, ${boards} of ${wanted.length} done`,
      );
    };
    boardsReport();
    const fromLinkedin = slow
      ? this.readLinkedin(settings, known, maxAgeDays, errors, checkpoint, (part, step) => {
          linkedinPart = part;
          linkedinStep = step;
          boardsReport();
        }).finally(() => {
          linkedinPart = 1;
          linkedinStep = "";
        })
      : Promise.resolve({ jobs: [] as Found[], posts: null });
    const batches = await Promise.all(
      (
        Object.entries(FETCHERS) as [
          keyof typeof FETCHERS,
          NonNullable<(typeof FETCHERS)[keyof typeof FETCHERS]>,
        ][]
      )
        .filter(([source]) => wanted.includes(source))
        .map(([source, fetcher]) =>
          kept(checkpoint, `board-${source}`, () => fetcher(settings, known, maxAgeDays))
            .catch((error: unknown) => {
              errors.push(`${source}: ${errorText(error)}`);
              return [] as Found[];
            })
            .finally(() => {
              boards += 1;
              boardsReport();
            }),
        ),
    );
    const { jobs: listings, posts } = await fromLinkedin;
    batches.push(listings);
    let postsWaiting = 0;
    if (posts) {
      postsWaiting = await this.matchPosts(settings, posts, errors, checkpoint, (part, step) =>
        report(55 + part * 0.07, step),
      );
    } else if (sources["linkedin-posts"] && llm.mode !== "none") {
      // Signed out, the feed is closed. A web search finds a few of the posts that name an email.
      batches.push(
        await kept(checkpoint, "web-posts", () =>
          this.searchHiringPosts(settings, known, report),
        ).catch((error: unknown) => {
          errors.push(`LinkedIn posts: ${errorText(error)}`);
          return [];
        }),
      );
    }

    // The same role often shows up on several boards. Keep the copy with an email, else the first.
    const byRole = new Map<string, Found>();
    const oldest = Date.now() - maxAgeDays * DAY;
    const all = batches.flat().filter((found) => !found.postedAt || found.postedAt >= oldest);
    for (const found of all) {
      const key = `${found.company}|${found.title}`.toLowerCase().replace(/[^a-z0-9|]/g, "");
      const current = byRole.get(key);
      const hasEmail = (item: Found) => (item.emails ?? extractEmails(item.description)).length > 0;
      if (!current || (!hasEmail(current) && hasEmail(found))) byRole.set(key, found);
    }
    const ranked = [...byRole.values()]
      .map((found) => ({ found, rank: relevance(found, settings) }))
      .sort((a, b) => b.rank - a.rank);

    // Not a match: remembered as dismissed, so it is never fetched or read again.
    for (const { found } of ranked.filter((item) => item.rank === 0)) {
      if (found.source !== "linkedin") continue;
      await store.saveJob(
        { ...toJob(found), status: "dismissed", fit: "Filtered out by your search settings" },
        "",
      );
    }
    // Claude reads the most promising, 20 at a time; the rest wait for the next scan. The choice is
    // kept, so a scan that goes on scores what is left of it and no more.
    const promising = ranked.filter((item) => item.rank > 0);
    const idOf = (found: Found) => `${found.source}:${found.externalId}`;
    const picked = await kept(checkpoint, "picked", async () => {
      const ids = shortlist(promising, MOST_SCORED).map(({ found }) => idOf(found));
      return { ids, waiting: promising.length - ids.length + postsWaiting };
    });
    const { waiting } = picked;
    const chosen = new Set(picked.ids);
    const scoredBefore = await this.knownIds();
    const worth = promising.filter(
      ({ found }) => chosen.has(idOf(found)) && !scoredBefore.has(idOf(found)),
    );
    const cv = await this.cvForScoring(settings);
    let added = (await this.scanTally(checkpoint.startedAt)).matched;
    for (let at = 0; at < worth.length; at += 20) {
      const group = worth.slice(at, at + 20).map(({ found }) => ({ found, job: toJob(found) }));
      const share = (count: number) => 62 + (26 * Math.min(count, worth.length)) / worth.length;
      const ask = scorePrompt(
        settings,
        group.map(({ job, found }) => ({
          id: job.id,
          title: job.title,
          company: job.company,
          location: job.location,
          text: found.description.slice(0, 1800),
        })),
        cv,
      );
      const scored = await during(
        report,
        [share(at), share(at + 20)],
        `Matching ${worth.length} jobs to your profile, ${added} good so far`,
        25_000,
        llm.ask({
          ...ask,
          schema: scoreSchema,
          model: settings.llm.model,
          effort: "low",
          label: "job scoring",
        }),
      ).catch((error: unknown) => {
        errors.push(`scoring: ${errorText(error)}`);
        return { results: [] };
      });
      const byId = new Map(scored.results.map((result) => [result.id, result]));
      for (const { job, found } of group) {
        const result = byId.get(job.id);
        if (!result) continue;
        const applyTo = result.applyTo ? extractEmails(result.applyTo)[0] : undefined;
        const emails = applyTo
          ? [applyTo, ...job.emails.filter((email) => email !== applyTo)]
          : job.emails;
        const score = Math.max(0, Math.min(100, Math.round(result.score)));
        await store.saveJob(
          {
            ...job,
            emails,
            score,
            fit: clip(result.fit, 200),
            lang: result.lang,
            status: score < 35 ? "dismissed" : "new",
          },
          found.description.slice(0, 20_000),
        );
        if (score >= 35) added += 1;
      }
    }

    // Emails come last, together: the CV is sent to Claude once for all of them.
    const toDraft = await kept(checkpoint, "to-draft", () =>
      this.bestToDraft(settings, settings.jobs.autoDraft),
    );
    const drafted = await this.draftLeft(settings, toDraft, (done, step) =>
      report(88 + done * 0.12, step),
    ).catch((error: unknown) => {
      errors.push(`drafting: ${errorText(error)}`);
      return 0;
    });
    if (added || drafted) {
      await this.notify(
        settings,
        `${added} new jobs${drafted ? `, ${drafted} applications to review` : ""}`,
        `Herald found ${added} new matching jobs${drafted ? ` and drafted ${drafted} ${drafted === 1 ? "application" : "applications"}` : ""}.\n\nReview them: ${this.deps.appUrl}/jobs`,
      );
    }
    const failed = errors.length
      ? ` ${errors.length} problems: ${errors.slice(0, 2).join("; ")}`
      : "";
    const linkedinCount = all.filter((found) => found.source === "linkedin").length;
    const { posts: postCount } = await this.scanTally(checkpoint.startedAt);
    checkpoint.clear();
    this.checkpoint = null;
    return `Read ${all.length + (posts ? postCount : 0)} new openings (${linkedinCount} from LinkedIn Jobs, ${postCount} hiring posts), ${added} match, drafted ${drafted} ${drafted === 1 ? "application" : "applications"}.${waiting ? ` ${waiting} more wait for the next scan.` : ""}${failed}`;
  }

  /**
   * LinkedIn through Herald's signed-in Firefox: hiring posts from your feed and from searches,
   * then LinkedIn Jobs. Without a session, only the jobs, slower, as a visitor.
   * `posts` is null when they could not be read.
   */
  private async readLinkedin(
    settings: Settings,
    known: Set<string>,
    maxAgeDays: number,
    errors: string[],
    checkpoint: Checkpoint,
    report: (part: number, step: string) => void,
  ): Promise<{ jobs: Found[]; posts: FeedPost[] | null }> {
    const { browsers, llm } = this.deps;
    const { sources, linkedinMinutes: minutes, postSearches } = settings.jobs;
    const wantsPosts = sources["linkedin-posts"] && llm.mode !== "none";
    report(0, "Opening LinkedIn");
    const signedIn = await browsers.checkSession().catch(() => false);
    // Pages of posts read before a restart, and the time they took.
    const before = checkpoint.get<{ urls: string[]; posts: FeedPost[]; spent: number }>("posts");
    let posts: FeedPost[] | null = checkpoint.get<FeedPost[]>("posts-done") ?? null;
    if (!posts && signedIn && wantsPosts) {
      // Posts get up to 40% of the time, or all of it when the listings are off.
      const share = sources.linkedin ? 0.4 : 1;
      posts = await browsers
        .read(async (reader) => {
          const started = Date.now() - (before?.spent ?? 0);
          const until = started + minutes * 60_000 * share;
          const read = new Set(before?.urls);
          const pages = [
            { url: FEED_URL, name: "your feed", most: 80 },
            ...postSearches
              .map((search) => search.trim())
              .filter(Boolean)
              .map((search) => ({ url: postSearchUrl(search), name: `“${search}”`, most: 45 })),
          ];
          const found = new Map(before?.posts.map((post) => [post.id, post]));
          for (const [index, page] of pages.entries()) {
            if (Date.now() > until) break;
            if (read.has(page.url)) continue;
            const step = (count: number) =>
              report(
                ((index + Math.min(1, count / page.most)) / pages.length) * share,
                `Reading posts in ${page.name}, ${found.size + count} so far`,
              );
            step(0);
            const batch = await reader
              .posts(page.url, { most: page.most, until, onCount: step })
              .catch((error: unknown) => {
                if (error instanceof BrowserError) throw error;
                errors.push(`posts in ${page.name}: ${errorText(error)}`);
                return null;
              });
            if (!batch) continue;
            for (const post of batch) found.set(post.id, post);
            read.add(page.url);
            checkpoint.set("posts", {
              urls: [...read],
              posts: [...found.values()],
              spent: Date.now() - started,
            });
          }
          const all = [...found.values()];
          checkpoint.set("posts-done", all);
          return all;
        })
        .catch((error: unknown) => {
          errors.push(`LinkedIn posts: ${errorText(error)}`);
          return null;
        });
    }
    if (!sources.linkedin) return { jobs: [], posts };
    const listed = checkpoint.get<Found[]>("board-linkedin");
    if (listed) return { jobs: listed, posts };
    const from = posts ? 0.4 : 0;
    const step = (part: number, what: string) => report(from + part * (1 - from), what);
    const time = minutes * (1 - from);
    let saved = Date.now();
    const options = {
      minutes: time,
      from: checkpoint.get<ListingProgress>("linkedin"),
      // Every few seconds is enough; a restart costs the pages in between.
      save: (progress: () => ListingProgress) => {
        if (Date.now() - saved < 8_000) return;
        saved = Date.now();
        checkpoint.set("linkedin", progress());
      },
    };
    const asVisitor = () => linkedinJobs(settings, known, maxAgeDays, step, options);
    const jobs = await (
      signedIn
        ? browsers
            .read((reader) =>
              linkedinJobs(settings, known, maxAgeDays, step, { ...options, read: reader.get }),
            )
            .catch((error: unknown) => {
              if (!(error instanceof BrowserError)) throw error;
              return asVisitor();
            })
        : asVisitor()
    )
      .then((found) => {
        checkpoint.set("board-linkedin", found);
        return found;
      })
      .catch((error: unknown) => {
        errors.push(`linkedin: ${errorText(error)}`);
        return [] as Found[];
      });
    return { jobs, posts };
  }

  /**
   * Claude reads the posts that may be openings, 15 at a time, and scores the ones that are.
   * Returns how many wait for the next scan.
   */
  private async matchPosts(
    settings: Settings,
    posts: FeedPost[],
    errors: string[],
    checkpoint: Checkpoint,
    report: Report,
  ): Promise<number> {
    const { store, llm } = this.deps;
    const oldest = Date.now() - settings.jobs.maxAgeWeeks * 7 * DAY;
    const jobId = (post: FeedPost) => `linkedin-posts:${post.id}`;
    const known = await store.knownJobIds(posts.map(jobId));
    // Posts Claude already found not to be openings, so they are not paid for twice.
    const read = new Set(await store.getMeta<string[]>("postsRead"));
    const open = posts
      .filter((post) => !known.has(jobId(post)) && !read.has(post.id))
      .filter((post) => (post.postedAt ?? Date.now()) >= oldest && looksHiring(post.text))
      .sort((a, b) => postRank(b, settings) - postRank(a, settings));
    const picked = await kept(checkpoint, "picked-posts", async () => ({
      ids: open.slice(0, MOST_POSTS).map((post) => post.id),
      waiting: Math.max(0, open.length - MOST_POSTS),
    }));
    const ids = new Set(picked.ids);
    const chosen = open.filter((post) => ids.has(post.id));
    const cv = await this.cvForScoring(settings);
    let { matched } = await this.scanTally(checkpoint.startedAt);
    for (let at = 0; at < chosen.length; at += 15) {
      const group = chosen.slice(at, at + 15);
      const { results } = await during(
        report,
        [(at / chosen.length) * 100, (Math.min(chosen.length, at + 15) / chosen.length) * 100],
        `Matching ${chosen.length} hiring posts to your profile, ${matched} good so far`,
        25_000,
        llm.ask({
          ...hiringReadPrompt(settings, group, cv),
          schema: hiringReadSchema,
          model: settings.llm.model,
          effort: "low",
          label: "hiring posts",
        }),
      ).catch((error: unknown) => {
        errors.push(`hiring posts: ${errorText(error)}`);
        return { results: [] };
      });
      for (const result of results) {
        const post = group[result.number - 1];
        if (!post) continue;
        if (!result.hiring) {
          read.add(post.id);
          continue;
        }
        // An address counts only when the post itself has it.
        const inPost = extractEmails(post.text);
        const applyTo = extractEmails(result.applyTo ?? "").find((email) => inPost.includes(email));
        const score = Math.max(0, Math.min(100, Math.round(result.score)));
        const job = toJob({
          source: "linkedin-posts",
          externalId: post.id,
          title: clip(result.title, 140),
          company: clip(result.company || post.poster.name, 100),
          location: clip(result.location, 120),
          remote: result.remote,
          url: post.url,
          description: post.text,
          postedAt: post.postedAt,
          salary: result.salary,
          emails: applyTo ? [applyTo, ...inPost.filter((email) => email !== applyTo)] : inPost,
          poster: post.poster,
          how: result.how.trim() || null,
        });
        await store.saveJob(
          {
            ...job,
            score,
            fit: clip(result.fit, 200),
            lang: result.lang,
            status: score < 35 ? "dismissed" : "new",
          },
          post.text,
        );
        if (score >= 35) matched += 1;
      }
      await store.setMeta("postsRead", [...read].slice(-3000));
    }
    return picked.waiting;
  }

  /** The way without a session: Claude searches the web for posts that name an email. */
  private async searchHiringPosts(
    settings: Settings,
    known: Set<string>,
    report: Report,
  ): Promise<Found[]> {
    const result = await during(
      report,
      [55, 62],
      "Looking for hiring posts with an email",
      90_000,
      this.deps.llm.ask({
        ...hiringPostsPrompt(settings),
        schema: hiringPostsSchema,
        web: true,
        model: settings.llm.model,
        effort: "low",
        label: "hiring posts",
      }),
    );
    return result.posts
      .filter((post) => /linkedin\.com\//.test(post.url) && extractEmails(post.email).length)
      .map((post) => ({
        source: "linkedin-posts" as const,
        externalId: post.url.replace(/[?#].*$/, ""),
        title: post.title,
        company: post.company,
        location: post.location,
        remote: /remote|remoto/i.test(`${post.location} ${post.excerpt}`),
        url: post.url,
        description: post.excerpt,
        postedAt: post.postedAt ? Date.parse(post.postedAt) || null : null,
        salary: null,
        emails: extractEmails(post.email),
      }))
      .filter((post) => !known.has(`linkedin-posts:${post.externalId}`));
  }

  private allJobs(): Promise<Job[]> {
    return this.deps.store.jobsWith(
      "new",
      "drafted",
      "scheduled",
      "sending",
      "sent",
      "applied",
      "dismissed",
      "failed",
    );
  }

  private async knownIds(): Promise<Set<string>> {
    return new Set((await this.allJobs()).map((job) => job.id));
  }

  /** What a scan has found since it first started, restarts included. */
  private async scanTally(since: number) {
    const found = (await this.allJobs()).filter((job) => job.foundAt >= since && !job.strider);
    return {
      matched: found.filter((job) => (job.score ?? 0) >= 35).length,
      posts: found.filter((job) => job.source === "linkedin-posts").length,
    };
  }

  /** The best open matches with someone to write to. */
  private async bestToDraft(settings: Settings, most: number): Promise<string[]> {
    const open = (await this.deps.store.jobsWith("new"))
      .filter(
        (job) => (job.emails.length || job.poster) && (job.score ?? 0) >= settings.jobs.minScore,
      )
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, most);
    return open.map((job) => job.id);
  }

  /** Writes to the ones in the list not written to yet. Returns how many of them have a draft. */
  private async draftLeft(settings: Settings, ids: string[], report: Report): Promise<number> {
    const open = new Set((await this.deps.store.jobsWith("new")).map((job) => job.id));
    const left = ids.filter((id) => open.has(id));
    return ids.length - left.length + (await this.writeApplications(left, settings, report));
  }

  /** Emails and messages for the best open matches, up to 20, when you ask for them. */
  async draftApplications(report: Report): Promise<string> {
    const settings = await this.deps.store.settings();
    const drafted = await this.draftLeft(settings, await this.bestToDraft(settings, 20), report);
    return drafted
      ? `Drafted ${drafted} ${drafted === 1 ? "application" : "applications"}`
      : "No open match has someone to write to";
  }

  private async cvForScoring(settings: Settings): Promise<string> {
    const cv = this.pickCv(settings, "en");
    return cv ? cvText(cv).catch(() => "") : "";
  }

  private pickCv(settings: Settings, lang: "en" | "pt") {
    return settings.cvs.find((cv) => cv.lang === lang) ?? settings.cvs[0] ?? null;
  }

  /** Writes what the posting allows: an email, a LinkedIn message, or both. `only` picks one. */
  async draftApplication(id: string, only?: "email" | "message") {
    const found = await this.deps.store.job(id);
    if (!found) throw new TaskError("That job no longer exists");
    if (only !== "message" && !found.job.emails.length && !found.job.poster)
      throw new TaskError("This posting has no email to apply to");
    if (only === "email" && !found.job.emails.length)
      throw new TaskError("This posting has no email to apply to");
    const settings = await this.deps.store.settings();
    const drafted = await this.writeApplications([id], settings, () => {}, only);
    if (!drafted) throw new TaskError("Claude did not write this one. Try again");
  }

  /** Five postings to a request. The CV and your details are read once for each five. */
  private async writeApplications(
    ids: string[],
    settings: Settings,
    report: Report,
    only?: "email" | "message",
  ): Promise<number> {
    const { store, llm } = this.deps;
    const cvs = (
      await Promise.all(settings.cvs.map(async (cv) => ({ lang: cv.lang, text: await cvText(cv) })))
    ).filter((cv) => cv.text);
    const openings = (await store.jobsWith("sent", "scheduled", "drafted"))
      .filter((job) => (job.email ?? job.message) && !ids.includes(job.id))
      .sort((a, b) => b.foundAt - a.foundAt)
      .slice(0, 6)
      .map((job) => clip((job.email?.body ?? job.message?.body ?? "").replace(/\s+/g, " "), 140));
    let drafted = 0;
    let failure: unknown = null;
    for (let at = 0; at < ids.length; at += 5) {
      const group = (await Promise.all(ids.slice(at, at + 5).map((id) => store.job(id)))).filter(
        (item) => item !== null,
      );
      if (!group.length) continue;
      const result = await during(
        report,
        [(at / ids.length) * 100, (Math.min(ids.length, at + 5) / ids.length) * 100],
        `Writing ${ids.length} ${ids.length === 1 ? "application" : "applications"}, ${drafted} done`,
        15_000 + group.length * 12_000,
        llm.ask({
          ...applicationsPrompt(
            settings,
            cvs,
            group.map(({ job, description }) => ({
              job,
              description: description || job.excerpt,
              email: only ? only === "email" : job.emails.length > 0,
              message: only ? only === "message" : Boolean(job.poster),
            })),
            openings,
          ),
          schema: applicationsSchema,
          model: settings.llm.model,
          effort: settings.llm.effort,
          label: `${group.length} ${group.length === 1 ? "application" : "applications"}`,
        }),
      ).catch((error: unknown) => {
        failure = error;
        console.error("[herald] application drafts failed", errorText(error));
        return { emails: [] };
      });
      for (const draft of result.emails) {
        const picked = group[draft.number - 1];
        if (!picked) continue;
        // Claude takes a while; keep what changed on the job meanwhile, and leave a sent one alone.
        const job = (await store.job(picked.job.id))?.job;
        if (!job) continue;
        const reviewing = ["new", "drafted", "failed"].includes(job.status);
        const withEmail =
          only !== "message" && reviewing && job.emails.length > 0 && Boolean(draft.body.trim());
        const withMessage =
          only !== "email" && (only || job.poster) && Boolean(draft.message.trim());
        if (!withEmail && !withMessage) continue;
        const signature = settings.profile.signature.trim();
        const asks = draft.missing.map((item) => clip(item, 90)).slice(0, 4);
        openings.push(clip((draft.body || draft.message).replace(/\s+/g, " "), 140));
        const next: Job = {
          ...job,
          lang: draft.lang,
          status: reviewing ? "drafted" : job.status,
          email: withEmail
            ? {
                to: extractEmails(draft.to)[0] ?? job.emails[0] ?? "",
                subject: clip(draft.subject, 160),
                body: `${draft.body.trim()}${signature ? `\n\n${signature}` : ""}`,
                cvId: this.pickCv(settings, draft.lang)?.id ?? null,
                asks,
              }
            : job.email,
          message: withMessage
            ? {
                body: draft.message.trim(),
                note: clip(draft.note.trim(), NOTE_MAX),
                asks,
                sentAt: null,
              }
            : (job.message ?? null),
          error: reviewing ? null : job.error,
        };
        await store.saveJob({ ...next, flags: this.jobFlags(next, settings) });
        drafted += 1;
      }
    }
    if (!drafted && failure) throw failure;
    return drafted;
  }

  /** Applications name past employers and your own details on purpose; secrets still count. */
  private jobFlags(job: Job, { profile }: Settings): PrivacyFlag[] {
    const { contact, signature } = profile;
    const text = [
      job.email?.body.replace(signature.trim(), ""),
      job.message?.body,
      job.message?.note,
    ];
    return scanText(
      text.filter(Boolean).join("\n"),
      [],
      [...job.emails, contact.email, contact.phone, ...contact.links],
    );
  }

  async updateMessage(id: string, message: { body: string; note: string }) {
    const found = await this.deps.store.job(id);
    if (!found?.job.message) throw new TaskError("Write the message first");
    const job = { ...found.job, message: { ...found.job.message, ...message } };
    const flags = this.jobFlags(job, await this.deps.store.settings());
    return this.deps.store.saveJob({ ...job, flags });
  }

  /** You sent the message on LinkedIn yourself. That counts as applying. */
  async markMessaged(id: string) {
    const found = await this.deps.store.job(id);
    if (!found?.job.message) throw new TaskError("Write the message first");
    const { job } = found;
    const now = Date.now();
    // An email on its way, or already sent, keeps its own status.
    const byEmail = ["scheduled", "sending", "sent"].includes(job.status);
    return this.deps.store.saveJob({
      ...job,
      message: { ...found.job.message, sentAt: now },
      ...(byEmail ? {} : { status: "applied" as const, sentAt: now }),
    });
  }

  async updateApplication(
    id: string,
    email: { to: string; subject: string; body: string; cvId: string | null },
  ) {
    const found = await this.deps.store.job(id);
    if (!found) throw new TaskError("That job no longer exists");
    const settings = await this.deps.store.settings();
    const status =
      found.job.status === "failed" || found.job.status === "new" ? "drafted" : found.job.status;
    const asks = found.job.email?.asks ?? [];
    const job = { ...found.job, email: { ...email, asks }, status };
    return this.deps.store.saveJob({ ...job, flags: this.jobFlags(job, settings) });
  }

  async setJobStatus(id: string, status: "new" | "applied" | "dismissed") {
    const found = await this.deps.store.job(id);
    if (!found) throw new TaskError("That job no longer exists");
    if (found.job.status === "sent" && status !== "applied")
      throw new TaskError("That application was already sent");
    // One brought back with something written goes on as a draft, or the next batch would rewrite it.
    const written = Boolean(
      found.job.email || found.job.message || found.job.strider?.answers.some(answered),
    );
    return this.deps.store.saveJob({
      ...found.job,
      status: status === "new" && written ? "drafted" : status,
      hiddenAt: status === "dismissed" ? Date.now() : null,
      ...(status === "applied" ? { sentAt: Date.now() } : {}),
    });
  }

  async approveApplication(id: string) {
    const found = await this.deps.store.job(id);
    if (!found?.job.email) throw new TaskError("Draft the email first");
    if (!(await this.deps.google.session()))
      throw new TaskError("Connect Google in Settings first");
    if (!extractEmails(found.job.email.to).length)
      throw new TaskError("The recipient is not a valid email");
    await this.deps.store.saveJob({ ...found.job, status: "scheduled", error: null });
    void this.sendDue();
  }

  // ———————————————————————————————————————— Strider

  /**
   * Reads your invitations and brings Herald's copies up to date: new ones come in and get a draft,
   * ones you answered or that closed leave the list. It only reads; sending is submitStrider.
   */
  async checkStrider(report: Report): Promise<string> {
    const { store, browsers, llm } = this.deps;
    report(3, "Opening Strider");
    const before = (await this.allJobs()).filter((job) => job.strider);
    const wasSignedIn = browsers.strider.signedIn === true;
    const { profile, found } = await browsers
      .askStrider(async (call) => {
        const profile = await readProfile(call);
        const list = await listInvitations(call, profile);
        const known = new Map(before.map((job) => [job.strider?.invitation, job]));
        // The open ones, and those Herald still shows as open, to learn how they ended.
        const wanted = list.filter((item) => {
          const job = known.get(item.id);
          return job ? FILLING.has(job.status) : item.open;
        });
        const found: Invitation[] = [];
        for (const [index, item] of wanted.entries()) {
          report(10 + (30 * index) / wanted.length, `Reading invitation ${index + 1}`);
          found.push(await readInvitation(call, profile, item.id));
        }
        return { profile, found };
      })
      .catch(async (error: unknown) => {
        // Said once: from here on it counts as signed out, and is not checked until you sign in.
        if (error instanceof StriderSignedOut && wasSignedIn)
          await this.notify(
            await store.settings(),
            "Sign in to Strider again",
            `Herald cannot see your Strider invitations until you do: ${this.deps.appUrl}/settings#connections`,
          );
        throw error;
      });

    const settings = await store.settings();
    const toDraft: string[] = [];
    const fresh = new Set<string>();
    for (const invitation of found) {
      const id = `strider:${invitation.id}`;
      // Read again: you may have changed or approved it while Strider was answering.
      const job = (await store.job(id))?.job;
      if (job && !FILLING.has(job.status)) continue;
      const next = this.fromInvitation(invitation, profile, job);
      if (!next) continue;
      await store.saveJob(next, invitation.description);
      if (!job) fresh.add(id);
      const undrafted = !job || job.status === "new";
      const asksMore = Boolean(
        job?.strider && !sameQuestions(job.strider.questions, invitation.questions),
      );
      if (FILLING.has(next.status) && (undrafted || asksMore)) toDraft.push(id);
    }

    // Gone from Strider's list with its deadline behind it: nothing left to do here.
    for (const { id } of before) {
      const job = (await store.job(id))?.job;
      const deadline = job?.strider?.deadline;
      if (job && FILLING.has(job.status) && deadline && deadline <= Date.now())
        await store.saveJob(this.closed(job));
    }

    let failure = "";
    for (const [index, id] of toDraft.entries()) {
      if (llm.mode === "none") break;
      const share = (count: number) => 40 + (58 * count) / toDraft.length;
      await during(
        report,
        [share(index), share(index + 1)],
        `Filling in form ${index + 1} of ${toDraft.length}`,
        45_000,
        this.fillForm(id, settings),
      ).catch((error: unknown) => {
        // It stays in the list with its questions, and is drafted at the next check.
        failure = errorText(error);
        console.error("[herald] Strider draft failed", failure);
      });
    }

    await this.tellAboutStrider(settings, fresh);
    const ended = found.filter((item) => !item.open).length;
    return `${fresh.size ? `${fresh.size} new ${fresh.size === 1 ? "invitation" : "invitations"}` : "No new invitations"}${ended ? `, ${ended} answered or closed` : ""}.${failure ? ` Not every form was drafted: ${failure}` : ""}`;
  }

  /** Herald's copy of an invitation as it is now, with the answers so far. Null: not worth keeping. */
  private fromInvitation(
    invitation: Invitation,
    profile: StriderProfile,
    job: Job | undefined,
  ): Job | null {
    const now = Date.now();
    if (!job && !invitation.open) return null;
    const { questions } = invitation;
    const old = job?.strider;
    const moved = Boolean(old && !sameQuestions(old.questions, questions));
    const form: StriderForm = {
      invitation: invitation.id,
      deadline: invitation.deadline,
      questions,
      answers: old ? carryAnswers(old, questions) : questions.map(() => EMPTY_ANSWER),
      experiences: profile.experiences,
      blocked: invitation.blocked,
      note: invitation.note,
      remindedAt: old?.remindedAt ?? null,
    };
    const base: Job = {
      ...(job ??
        toJob({
          source: "strider",
          externalId: invitation.id,
          title: invitation.title,
          company: invitation.company || "Company on Strider",
          location: "",
          remote: true,
          url: invitationUrl(invitation.id),
          description: invitation.description,
          postedAt: invitation.createdAt,
          salary: null,
        })),
      // An address in the text is not a way to apply here.
      emails: [],
      strider: form,
    };
    if (invitation.submitted)
      return { ...base, status: "applied", sentAt: base.sentAt ?? now, error: null };
    const over = !invitation.open || (form.deadline !== null && form.deadline <= now);
    if (over) return this.closed(base);
    return moved && base.status === "failed" ? { ...base, status: "drafted" } : base;
  }

  /** Kept under Hidden, so you can see what became of it. */
  private closed(job: Job): Job {
    return {
      ...job,
      status: "dismissed",
      hiddenAt: Date.now(),
      error: null,
      strider: job.strider && {
        ...job.strider,
        blocked: "This invitation closed before it was answered.",
      },
    };
  }

  /** Claude answers what you have not answered yourself. */
  private async fillForm(id: string, settings: Settings) {
    const { store, llm } = this.deps;
    const start = await store.job(id);
    if (!start?.job.strider) throw new TaskError("That invitation no longer exists");
    const { questions, answers, experiences } = start.job.strider;
    const open = new Set(
      questions.flatMap((_, index) => (answers[index]?.from === "you" ? [] : [index])),
    );
    const cvs = (
      await Promise.all(settings.cvs.map(async (cv) => ({ lang: cv.lang, text: await cvText(cv) })))
    ).filter((cv) => cv.text);
    const draft = await llm.ask({
      ...formPrompt(settings, cvs, start.job, start.description, { questions, experiences }, open),
      schema: formSchema,
      model: settings.llm.model,
      effort: settings.llm.effort,
      label: "Strider form",
    });
    // Claude takes a while. What you wrote meanwhile wins, and a form that moved on is left alone.
    const job = (await store.job(id))?.job;
    if (!job?.strider || !FILLING.has(job.status)) return;
    if (!sameQuestions(job.strider.questions, questions)) return;
    const byNumber = new Map(draft.answers.map((answer) => [answer.number - 1, answer]));
    const filled = questions.map((question, index): FormAnswer => {
      const current = job.strider?.answers[index] ?? EMPTY_ANSWER;
      if (current.from === "you") return current;
      const answer = byNumber.get(index);
      if (!answer) return EMPTY_ANSWER;
      const why = clip(answer.why.trim(), 400);
      const text = answer.value.trim();
      const limit = TEXT_LIMIT[question.type];
      const value =
        !answer.known || !answer.source.trim() || !text
          ? null
          : question.type === "boolean"
            ? /^(yes|no)$/i.test(text)
              ? text.toLowerCase()
              : null
            : question.type === "numeric"
              ? /^\d+(\.\d+)?$/.test(text)
                ? Number(text)
                : null
              : fitText(text, limit ?? text.length);
      if (value === null) return { ...EMPTY_ANSWER, basis: why };
      const before = /answered before/i.test(answer.source);
      return {
        value,
        experiences: question.needsExperience
          ? [...new Set(answer.experiences)].flatMap((number) => experiences[number - 1]?.id ?? [])
          : [],
        from: before ? "saved" : "cv",
        basis: why,
      };
    });
    const next: Job = {
      ...job,
      score: Math.max(0, Math.min(100, Math.round(draft.score))),
      fit: clip(draft.fit, 200),
      status: "drafted",
      error: null,
      strider: { ...job.strider, answers: filled },
    };
    await store.saveJob({ ...next, flags: this.formFlags(next, settings) });
  }

  private formFlags(job: Job, { profile: { contact } }: Settings): PrivacyFlag[] {
    const texts = (job.strider?.answers ?? []).map(({ value }) => value);
    return scanText(
      texts.filter((value) => typeof value === "string").join("\n"),
      [],
      [contact.email, contact.phone, ...contact.links],
    );
  }

  /** One email for what is new, and one more for each form whose deadline is close. */
  private async tellAboutStrider(settings: Settings, fresh: Set<string>) {
    const { store, appUrl } = this.deps;
    const now = Date.now();
    const waiting = (await store.jobsWith("new", "drafted", "failed")).filter((job) => job.strider);
    const line = (job: Job) => {
      const form = job.strider as StriderForm;
      const left = answerProblems(form).filter(Boolean).length;
      return `${job.title}, ${job.company}: ${deadlineText(form.deadline)}. ${
        form.blocked ??
        (left
          ? `${left} ${left === 1 ? "question needs" : "questions need"} you.`
          : "Ready to approve.")
      }\n${appUrl}/jobs?id=${encodeURIComponent(job.id)}`;
    };
    const soon = waiting.filter(
      ({ id, strider }) =>
        !fresh.has(id) &&
        strider?.deadline &&
        !strider.remindedAt &&
        strider.deadline - now < REMIND,
    );
    const arrived = waiting.filter((job) => fresh.has(job.id));
    for (const job of [...soon, ...arrived]) {
      // A new one with little time left was just announced with its deadline.
      if (!job.strider?.deadline || job.strider.deadline - now >= REMIND) continue;
      await store.saveJob({ ...job, strider: { ...job.strider, remindedAt: now } });
    }
    if (arrived.length)
      await this.notify(
        settings,
        arrived.length === 1
          ? `Strider invitation, ${deadlineText(arrived[0]?.strider?.deadline ?? null)}`
          : `${arrived.length} Strider invitations`,
        `${arrived.map(line).join("\n\n")}\n\nNothing is sent until you approve it.`,
      );
    if (soon.length)
      await this.notify(
        settings,
        `Strider deadline soon: ${soon.map((job) => job.title).join(", ")}`,
        `Still waiting for you:\n\n${soon.map(line).join("\n\n")}`,
      );
  }

  private async mustForm(id: string): Promise<{ job: Job; form: StriderForm }> {
    const job = (await this.deps.store.job(id))?.job;
    if (!job?.strider) throw new TaskError("That invitation no longer exists");
    if (!FILLING.has(job.status))
      throw new TaskError(
        job.status === "dismissed"
          ? "Bring this one back first"
          : "This application already went out",
      );
    return { job, form: job.strider };
  }

  /** Writes the answers again, except the ones you gave yourself. */
  async draftStrider(id: string) {
    await this.mustForm(id);
    await this.fillForm(id, await this.deps.store.settings());
  }

  /**
   * Your edits, only the answers you touched, so typing in one never undoes what Claude is writing
   * in another. An answer you changed counts as yours from then on.
   */
  async updateStrider(
    id: string,
    changes: ({ index: number; question: string } & Pick<FormAnswer, "value" | "experiences">)[],
  ) {
    const { job, form } = await this.mustForm(id);
    if (changes.some(({ index, question }) => form.questions[index]?.title !== question))
      throw new TaskError("The questions changed. Look at them again");
    const answers = form.questions.map((_, index) => form.answers[index] ?? EMPTY_ANSWER);
    for (const { index, value, experiences } of changes) {
      const old = answers[index] ?? EMPTY_ANSWER;
      const clean = typeof value === "string" && !value.trim() ? null : value;
      answers[index] =
        clean === old.value
          ? { ...old, experiences }
          : { value: clean, experiences, from: clean === null ? null : "you", basis: "" };
    }
    const next: Job = {
      ...job,
      status: answers.some(answered) ? "drafted" : job.status,
      error: null,
      strider: { ...form, answers },
    };
    return this.deps.store.saveJob({
      ...next,
      flags: this.formFlags(next, await this.deps.store.settings()),
    });
  }

  /**
   * You approved the form you were looking at. `seen` is that form: if anything changed since, the
   * approval does not count, because it was for something else.
   */
  async approveStrider(
    id: string,
    seen: { questions: string[]; answers: Pick<FormAnswer, "value" | "experiences">[] },
  ) {
    const { store } = this.deps;
    const { job, form } = await this.mustForm(id);
    const plain = (questions: string[], answers: Pick<FormAnswer, "value" | "experiences">[]) =>
      JSON.stringify([
        questions,
        answers.map(({ value, experiences }) => [answered({ value }) ? value : null, experiences]),
      ]);
    if (
      plain(seen.questions, seen.answers) !==
      plain(
        form.questions.map((question) => question.title),
        form.answers,
      )
    )
      throw new TaskError("This form changed while you were looking at it. Check it again");
    const problem = formProblem(form, Date.now());
    if (problem) throw new TaskError(problem);

    const settings = await store.settings();
    const yours = form.questions.flatMap((question, index) => {
      const answer = form.answers[index];
      return answer?.from === "you" && answer.value !== null
        ? [{ question: question.title, value: answer.value }]
        : [];
    });
    if (yours.length) {
      const again = new Set(yours.map((item) => questionKey(item.question)));
      const answers = [
        ...settings.strider.answers.filter((item) => !again.has(questionKey(item.question))),
        ...yours,
      ].slice(-MOST_ANSWERS);
      await store.saveSettings({ ...settings, strider: { ...settings.strider, answers } });
    }
    await store.saveJob({ ...job, status: "scheduled", error: null });
    void this.sendDue();
  }

  /** Sends one approved form. Anything unexpected stops it and comes back to you with the reason. */
  private async submitStrider(id: string) {
    const { store, browsers } = this.deps;
    // Read now: you may have hidden it while the one before was going out.
    const job = (await store.job(id))?.job;
    if (!job?.strider || job.status !== "scheduled") return;
    const form = job.strider;
    const startedAt = Date.now();
    await store.saveJob({ ...job, status: "sending" });
    const log = (ok: boolean, message: string) =>
      this.log({
        id: crypto.randomUUID(),
        task: "publish",
        startedAt,
        finishedAt: Date.now(),
        ok,
        message,
      });
    try {
      // The same check as at approval: the deadline may have passed since.
      const problem = formProblem(form, startedAt);
      if (problem) throw new TaskError(problem);
      const result = await browsers.askStrider((call) => submitForm(call, form));
      await store.saveJob({ ...job, status: "sent", sentAt: Date.now(), error: null });
      await log(
        true,
        result === "sent"
          ? `Applied to ${job.title} on Strider`
          : `${job.title} was already answered on Strider`,
      );
    } catch (error) {
      const reason =
        error instanceof StriderSignedOut
          ? "Sign in to Strider again in Settings, then approve once more"
          : errorText(error);
      const changed = error instanceof StriderChanged ? error.invitation : null;
      await store.saveJob({
        ...job,
        status: "failed",
        error: reason,
        strider: changed
          ? {
              ...form,
              questions: changed.questions,
              answers: carryAnswers(form, changed.questions),
              deadline: changed.deadline,
              blocked: changed.blocked,
            }
          : form,
      });
      await log(false, `Strider application for ${job.title} failed: ${reason}`);
      await this.notify(
        await store.settings(),
        `Strider application not sent: ${job.title}`,
        `${reason}\n\nIt waits for you, ${deadlineText(form.deadline)}: ${this.deps.appUrl}/jobs?id=${encodeURIComponent(id)}`,
      );
    }
  }

  async jobDescription(id: string) {
    const found = await this.deps.store.job(id);
    if (!found) throw new TaskError("That job no longer exists");
    return found.description || found.job.excerpt;
  }

  private async sendApplication(job: Job) {
    const { store, google } = this.deps;
    const email = job.email;
    if (!email) return;
    await store.saveJob({ ...job, status: "sending" });
    try {
      const settings = await store.settings();
      const cv = settings.cvs.find((item) => item.id === email.cvId);
      const attachments = [];
      if (cv) {
        const file = Bun.file(join(CV_DIR, cv.file));
        if (!(await file.exists())) throw new TaskError(`The CV file ${cv.file} is missing`);
        attachments.push({
          name: cv.file.replace(/^[0-9a-f-]{36}-/, ""),
          type: cv.file.endsWith(".pdf")
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          bytes: await file.bytes(),
        });
      }
      await google.send({ to: email.to, subject: email.subject, text: email.body, attachments });
      await store.saveJob({ ...job, status: "sent", sentAt: Date.now(), error: null });
      await this.log({
        id: crypto.randomUUID(),
        task: "publish",
        startedAt: Date.now(),
        finishedAt: Date.now(),
        ok: true,
        message: `Applied to ${job.title} at ${job.company}`,
      });
    } catch (error) {
      await store.saveJob({ ...job, status: "failed", error: errorText(error) });
      await this.log({
        id: crypto.randomUUID(),
        task: "publish",
        startedAt: Date.now(),
        finishedAt: Date.now(),
        ok: false,
        message: `Application to ${job.company} failed: ${errorText(error)}`,
      });
    }
  }

  // ———————————————————————————————————————— sending what you approved

  /** Sends everything approved whose time has come, one at a time, a little apart. */
  async sendDue() {
    if (this.sending) return;
    this.sending = true;
    try {
      const { store } = this.deps;
      const now = Date.now();
      for (const post of await store.postsWith("scheduled")) {
        if ((post.scheduledFor ?? 0) <= now) await this.publishPost(post);
      }
      const comments = (await store.engagementsWith("scheduled")).filter(
        (item) => (item.scheduledFor ?? 0) <= now,
      );
      for (const [index, item] of comments.entries()) {
        if (index) await new Promise((resolve) => setTimeout(resolve, 20_000));
        await this.postComment(item);
      }
      const emails = await store.jobsWith("scheduled");
      for (const [index, job] of emails.entries()) {
        if (index) await new Promise((resolve) => setTimeout(resolve, 8_000));
        if (job.strider) await this.submitStrider(job.id);
        else await this.sendApplication(job);
      }
    } finally {
      this.sending = false;
    }
  }

  /** A short email to yourself when something waits for approval. Quiet when Gmail is off. */
  private async notify(settings: Settings, subject: string, text: string) {
    if (!settings.notifyByEmail) return;
    const session = await this.deps.google.session();
    if (!session) return;
    await this.deps.google
      .send({ to: session.email, subject: `Herald: ${subject}`, text, attachments: [] })
      .catch((error: unknown) => console.error("[herald] notification failed", errorText(error)));
  }

  async checkLinkedInExpiry() {
    const session = await this.deps.linkedin.session();
    if (!session) return;
    const left = session.expiresAt - Date.now();
    const warned = await this.deps.store.getMeta<number>("linkedinWarnedFor");
    if (left < 7 * DAY && warned !== session.expiresAt) {
      const settings = await this.deps.store.settings();
      await this.notify(
        settings,
        "Reconnect LinkedIn this week",
        `Your LinkedIn connection ends on ${new Date(session.expiresAt).toDateString()}. Reconnect in ${this.deps.appUrl}/settings so posts keep going out.`,
      );
      await this.deps.store.setMeta("linkedinWarnedFor", session.expiresAt);
    }
  }

  mediaExists(id: string) {
    return /^[0-9a-f-]{36}\.(png|jpg|gif)$/.test(id) && existsSync(join(MEDIA_DIR, id));
  }
}
