import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type {
  ActivityItem,
  Card,
  Engagement,
  EngageKind,
  FormAnswer,
  Job,
  JobTags,
  OutreachItem,
  Post,
  PostImage,
  PostStyle,
  PostTopic,
  PostVariant,
  PrivacyFlag,
  Progress,
  Reminder,
  ReplyKind,
  Run,
  Settings,
  StriderForm,
  Target,
  TaskName,
  TaskState,
} from "../core/types.ts";
import { pageName } from "../core/follow.ts";
import { homeOf, reachOf, type Home } from "../core/places.ts";
import { applyAddress } from "../core/apply.ts";
import { recipientProblem, wrongMailbox } from "../core/mailbox.ts";
import { formIn, NO_TAGS, SMALL, tagsFrom as signsIn } from "../core/tags.ts";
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
import { NOTE_MAX, SOURCE_LABEL, STYLES, TALENT } from "../core/types.ts";
import { collectActivity } from "./activity.ts";
import { companyPage } from "./apply-link.ts";
import { readApplyPage, withPage, type ApplyPage } from "./apply-page.ts";
import { BrowserError, type Browsers, type Reader } from "./browser.ts";
import { Checkpoint } from "./checkpoint.ts";
import { CARD_HEIGHT, CARD_WIDTH, cardHtml } from "./cards/index.ts";
import { CV_DIR, cvText } from "./cv.ts";
import { DATA_DIR } from "./db/client.ts";
import { discover, opening } from "./discover.ts";
import { TaskError } from "./errors.ts";
import { readDiscussion } from "./discussion.ts";
import { FollowUps, profileKey } from "./followups.ts";
import type { Google } from "./google.ts";
import {
  FEED_URL,
  looksHiring,
  postRank,
  postSearchUrl,
  SMALL_POSTS,
  STARTUP_POSTS,
  type FeedPost,
} from "./hiring.ts";
import {
  applyEmails,
  askedEmails,
  emailsOf,
  extractEmails,
  FETCHERS,
  linkedin as linkedinJobs,
  relevance,
  toJob,
  whyNot,
  type Found,
  type LinkedinResult,
  type ListingProgress,
} from "./jobs.ts";
import { NeedsBrowser, type LinkedIn } from "./linkedin.ts";
import { People } from "./people.ts";
import type { Llm } from "./llm.ts";
import { LinkedInBusy, type Listed } from "./pages.ts";
import { limiter, pool } from "./pool.ts";
import { scanText } from "./privacy.ts";
import { knownRepos, searchWork } from "./research.ts";
import { photoDataUri } from "./profile.ts";
import {
  applicationsPrompt,
  applicationsSchema,
  commentForPrompt,
  commentSchema,
  formPrompt,
  formSchema,
  gist,
  hiringPostsPrompt,
  hiringPostsSchema,
  hiringReadPrompt,
  hiringReadSchema,
  type PostRead,
  pickPrompt,
  pickSchema,
  postPrompt,
  postSchemaFor,
  restylePrompt,
  restyleSchemaFor,
  rewritePrompt,
  scorePrompt,
  searchPrompt,
  searchSchema,
  scoreSchema,
  takeawayPrompt,
  takeawaySchema,
  tagsPrompt,
  tagsSchema,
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
import { toReading } from "./ssi.ts";
import { readTalent } from "./talent.ts";
import { workAtAStartup } from "./waas.ts";

/** Founding roles, startups and small companies hire the most, so Claude reads those first. */
export function headStart(found: Found, { jobs }: Settings): number {
  const tags = { ...signsIn(found), ...found.tags };
  const small = tags.people !== null && tags.people <= SMALL;
  return (jobs.startups && tags.founding ? 8 : 0) + (jobs.startups && tags.startup ? 8 : 0) + (jobs.small && small ? 6 : 0); // prettier-ignore
}

/** Postings and hiring posts Claude reads per scan. The rest wait for the next one. */
const MOST_SCORED = { boards: 150, talent: 80, linkedin: 90, yc: 60 };
const MOST_POSTS = 75;
/** Postings to a request, and requests at the same time. */
const PER_ASK = 12;
const ASKS = 5;
/** Links in hiring posts followed per scan. */
const MOST_LINKS = 40;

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

export { TaskError };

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
  /** Where a scan keeps what it has done so far. Tests use their own. */
  scanDir?: string;
  /** Reads the page a posting links to. Other than the web itself only in tests. */
  followLink?: (address: string) => Promise<ApplyPage | null>;
  /** Reads a post on LinkedIn. Other than LinkedIn itself only in tests. */
  readPost?: typeof readDiscussion;
}

/** One post has several addresses, so how it begins counts too. */
const sameTarget = (one: Target, other: Target) =>
  one.url === other.url ||
  (one.author === other.author &&
    Boolean(opening(one.excerpt)) &&
    opening(one.excerpt) === opening(other.excerpt));
/** A conversation you took off the list. */
interface Skipped {
  url: string;
  text: string;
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
    jobs.startups,
    jobs.small,
  ]);

/** Threads count through their takeaway: the lesson, with the conversation as background. */
const tellable = (items: ActivityItem[]) =>
  items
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

const idOf = (found: Found) => `${found.source}:${found.externalId}`;

const MAIL_EVERY = 2 * HOUR;
const CONNECTIONS_EVERY = 2 * HOUR;

/** Tabs that read hiring posts at the same time. */
const POST_TABS = 3;

/** Until when LinkedIn was read to the end, with the settings that were used. */
interface Covered {
  key: string;
  jobs: number | null;
  posts: number | null;
}

/** How many days back LinkedIn has to be read, with half a day over for postings that come late. */
export function windows(before: Covered | null, key: string, maxAgeDays: number, now = Date.now()) {
  const since = (at: number | null | undefined) =>
    at && before?.key === key ? Math.min(maxAgeDays, (now - at) / DAY + 0.5) : maxAgeDays;
  return { jobs: since(before?.jobs), posts: since(before?.posts) };
}

/** The company and how the posting starts, to know one that was posted again. Null: too short. */
function sameText({ company, excerpt }: Pick<Job, "company" | "excerpt">): string | null {
  const start = excerpt.replace(/\s+/g, " ").trim().slice(0, 220).toLowerCase();
  return start.length < 160 ? null : `${company.toLowerCase()}|${start}`;
}

/** What Claude read in the posting, over what its words gave away. A job board's own facts stay. */
export function readTags(
  job: Pick<Job, "tags">,
  read: {
    signs: ("equity" | "startup" | "founding")[];
    equity: string | null;
    people: number | null;
  },
): JobTags {
  const words = job.tags ?? NO_TAGS;
  const says = (sign: "equity" | "startup" | "founding") => read.signs.includes(sign);
  const people = read.people && read.people > 0 ? read.people : null;
  // Only a share of the company: asked for equity, postings also answer with the salary.
  const equityText = read.equity && /\d\s?%/.test(read.equity) ? clip(read.equity, 40) : null;
  if (words.by === "site") return { ...words, founding: words.founding || says("founding") };
  return {
    founding: says("founding"),
    // Claude reads the parts that matter; a mention of stock options can be in one left out.
    equity: words.equity || says("equity"),
    equityText: words.equityText ?? equityText,
    startup: says("startup") || says("founding") || words.batch !== null,
    people: people ?? words.people,
    batch: words.batch,
    by: "claude",
  };
}

/** The opening a hiring post is about, from what Claude read in it. */
function jobOfPost(post: FeedPost, read: PostRead): Job {
  // An address counts only when the post itself has it.
  const inPost = applyEmails(post.text);
  const applyTo = extractEmails(read.applyTo ?? "").find((email) => inPost.includes(email));
  const job = toJob({
    source: "linkedin-posts",
    externalId: post.id,
    title: clip(read.title, 140),
    company: clip(read.company || post.poster.name, 100),
    location: clip(read.location, 120),
    remote: read.remote,
    url: post.url,
    description: post.text,
    postedAt: post.postedAt,
    salary: read.salary,
    emails: applyTo ? [applyTo, ...inPost.filter((email) => email !== applyTo)] : inPost,
    poster: post.poster,
    how: read.how.trim() || null,
  });
  return {
    ...job,
    score: Math.max(0, Math.min(100, Math.round(read.score))),
    fit: clip(read.fit, 200),
    lang: read.lang,
    tags: readTags(job, read),
  };
}

/** A job you open to apply to is on the list again, unless you applied already. */
function reopened(job: Job): Job {
  if (["scheduled", "sending", "sent", "applied"].includes(job.status))
    throw new TaskError(`You already applied to this one: ${job.title} at ${job.company}`);
  const status = job.status === "dismissed" ? (job.email ? "drafted" : "new") : job.status;
  return { ...job, status, hiddenAt: null };
}

const reachOfPost = (post: FeedPost, { home, settings }: Scan) =>
  reachOf({ title: "", location: "", description: post.text }, home, settings.jobs.remoteOnly);

/** What the parts of one scan share. */
interface Scan {
  settings: Settings;
  errors: string[];
  checkpoint: Checkpoint;
  report: Report;
  /** Jobs that were here before the scan. */
  known: Set<string>;
  cv: string;
  home: Home | null;
  /** Company and title of what is being scored, and whether that copy has an email. */
  roles: Map<string, boolean>;
  /** Postings already here, by how they start. */
  texts: Set<string>;
  matched: number;
  waiting: number;
  progress: ScanProgress;
}

/**
 * One bar for things that happen at the same time: how much is read, and how much of that Claude
 * has answered. It never goes back, though matching adds work while it runs.
 */
class ScanProgress {
  good = 0;
  private readonly parts = new Map<string, { weight: number; done: number }>();
  private readonly asks = new Set<{ size: number; at: number | null; done: boolean }>();
  private readonly turn = limiter(ASKS);
  private step = "Starting";
  private shown = 0;
  private readonly timer = setInterval(() => this.show(), 1_000);

  constructor(private readonly report: Report) {}

  expect(part: string, weight: number) {
    this.parts.set(part, { weight, done: 0 });
  }

  say(step: string) {
    this.step = step;
    this.show();
  }

  read(part: string, done: number, step?: string) {
    const known = this.parts.get(part);
    if (known) known.done = Math.max(known.done, Math.min(1, done));
    if (step) this.step = step;
    this.show();
  }

  /** Waits for a free place, then runs a request to Claude about this many postings. */
  async ask(size: number, work: () => Promise<void>) {
    const ask = { size, at: null as number | null, done: false };
    this.asks.add(ask);
    await this.turn(async () => {
      ask.at = Date.now();
      try {
        await work();
      } finally {
        ask.done = true;
        this.show();
      }
    });
  }

  private show() {
    const parts = [...this.parts.values()];
    const weight = parts.reduce((sum, part) => sum + part.weight, 0);
    const reading = weight ? parts.reduce((sum, p) => sum + p.weight * p.done, 0) / weight : 1;
    const asks = [...this.asks];
    const total = asks.reduce((sum, ask) => sum + ask.size, 0);
    // Claude says nothing until it is done, so a request counts for more the longer it takes.
    const answered = asks.reduce((sum, { size, at, done }) => {
      const part = done ? 1 : at === null ? 0 : 1 - Math.exp((-2 * (Date.now() - at)) / 25_000);
      return sum + size * part;
    }, 0);
    const matching = total ? answered / total : 0;
    this.shown = Math.max(this.shown, 60 * reading + 28 * matching * reading);
    const step =
      reading < 1 || !total
        ? this.step
        : `Matching ${total} openings to your profile, ${this.good} good so far`;
    this.report(this.shown, step);
  }

  stop() {
    clearInterval(this.timer);
  }
}

/** How long before a deadline Herald says it once more. */
const REMIND = 12 * HOUR;
/** Your own LinkedIn pages, for the SSI estimate. */
const SSI_EVERY = 7 * DAY;
/** Answers of yours kept for later forms. The oldest go first. */
export const MOST_ANSWERS = 80;
/** Strider jobs that can still be filled in. */
const FILLING = new Set<Job["status"]>(["new", "drafted", "failed"]);

const deadlineText = (deadline: number | null) =>
  deadline === null
    ? "no deadline"
    : `answer by ${new Date(deadline).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" })}`;

/** A text over the limit ends at its last whole sentence, or is left as it is for you to cut. */
export function fitText(text: string, max: number): string {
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

  private readonly followUps: FollowUps;
  private readonly people: People;
  /** A scan just ended and today's People list has room for what it found. */
  private fillPeople = false;

  constructor(private readonly deps: Deps) {
    this.followUps = new FollowUps({
      ...deps,
      notify: (settings, subject, text) => this.notify(settings, subject, text),
    });
    this.people = new People({ ...deps, cv: (settings) => this.cvForScoring(settings) });
  }

  get states() {
    return this.state;
  }

  // ———————————————————————————————————————— scheduling

  async start() {
    const cut = await this.deps.store.closeRuns();
    const scan = Checkpoint.state(this.deps.scanDir);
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
    await this.tagByRules();
    await this.dropWrongMailboxes();
    await this.saveAlternatives();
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
    const { google } = this.deps;
    this.state.mail.next =
      settings.jobs.readMail && (await google.canRead())
        ? (this.state.mail.last ?? now - MAIL_EVERY + 90_000) + MAIL_EVERY
        : null;
    this.state.connections.next = (await this.followUps.watching())
      ? (this.state.connections.last ?? now - CONNECTIONS_EVERY + 60_000) + CONNECTIONS_EVERY
      : null;
    // Nothing opens your own pages until you ask for it once.
    this.state.ssi.next =
      this.state.ssi.last !== null && this.deps.browsers.signedIn
        ? this.state.ssi.last + SSI_EVERY
        : null;
    const { last } = this.state.people;
    this.state.people.next =
      this.fillPeople || last === null ? now : nextSlot(last, cadence.draftHour, false);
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
    await this.followUps
      .remind(now)
      .catch((error: unknown) => console.error("[herald] reminders failed", error));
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
    if (name === "people") this.fillPeople = false;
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
                : name === "mail"
                  ? await this.followUps.checkMail(report)
                  : name === "connections"
                    ? await this.followUps.checkConnections()
                    : name === "tags"
                      ? await this.tagWithClaude(report)
                      : name === "ssi"
                        ? await this.readSsi(report)
                        : name === "people"
                          ? await this.people.refresh(report)
                          : await this.refreshActivity(undefined, report);
      delete this.retryAt[name];
      if (name === "jobs" || name === "comment-post") this.fillPeople = await this.people.short();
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

  /** Opens your own pages, and nobody else's, for the SSI estimate. */
  private async readSsi(report: Report): Promise<string> {
    const { store, browsers } = this.deps;
    const pages = await browsers.read((reader) => reader.mine(report));
    const reading = toReading(pages, Date.now());
    await store.saveSsi({ reading });
    return `Read your LinkedIn profile, ${reading.connections ?? "your"} connections and the last 90 days of activity`;
  }

  // ———————————————————————————————————————— people

  async markPerson(id: string, status: OutreachItem["status"]) {
    if (!(await this.people.mark(id, status)))
      throw new TaskError("That is no longer on your People list");
  }

  async editPerson(id: string, text: string) {
    if (!(await this.people.edit(id, text)))
      throw new TaskError("That is no longer on your People list");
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

  /**
   * The same material for the answers in an application form: the last three months, used in a post
   * or not. Commits and pull requests are looked up again, unless that takes too long.
   */
  async recentWork(): Promise<ActivityItem[]> {
    const { store } = this.deps;
    const settings = await store.settings();
    const fresh = collectActivity(settings, 14)
      .then(({ items }) => store.saveActivity(items))
      .catch((error: unknown) => console.error("[herald] recent work:", errorText(error)));
    await Promise.race([fresh, Bun.sleep(20_000)]);
    return tellable(await store.activitySince(Date.now() - 90 * DAY));
  }

  /**
   * What you did that answers these questions, from all your repositories and pull requests. Claude
   * says what to look for, and the search itself is git's and GitHub's.
   */
  async findWork(
    job: Pick<Job, "title" | "company">,
    page: string,
    questions: string[],
  ): Promise<ActivityItem[]> {
    const { store, llm } = this.deps;
    const settings = await store.settings();
    const repos = await knownRepos(settings);
    if (!repos.length && !settings.sources.github) return [];
    const search = await llm.ask({
      ...searchPrompt(job, page, questions, repos),
      schema: searchSchema,
      model: settings.llm.model,
      effort: "low",
      label: "work search",
    });
    return searchWork(settings, search, repos, tellable(await store.activitySince(0)));
  }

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
      const useful = tellable(items);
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
    const skipped = (await store.getMeta<Skipped[]>(`skipped:${kind}`)) ?? [];
    const learnedKey = `learned:${kind}`;
    const learned = (await store.getMeta<string[]>(learnedKey)) ?? [];
    report(0, "Opening LinkedIn");
    const search = await this.withReader((reader) =>
      discover({
        kind,
        settings: options,
        skip: new Set([...past.map((item) => item.target), ...skipped].map(({ url }) => url)),
        skipTexts: new Set([
          ...past.map((item) => opening(item.target.excerpt)),
          ...skipped.map(({ text }) => text).filter(Boolean),
        ]),
        learned,
        // Your feed goes by here too, and the People list picks its posts from it.
        reader: reader && {
          ...reader,
          posts: async (url, how) => {
            const posts = await reader.posts(url, how);
            await this.people.keepPosts(posts);
            return posts;
          },
        },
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

    const targets = [...picks].map(([item, why]) => targetFrom(item, why));
    await this.keepConversations(kind, targets);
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
    const item = await this.saveDraft(kind, target, body, settings);
    await this.notify(
      settings,
      `A comment is ready on ${target.author}'s ${kind}`,
      `${target.title}\n\n${body}\n\nReview it: ${this.deps.appUrl}/comments/${kind}s?id=${item.id}`,
    );
    return `Drafted a comment on ${target.author}'s ${kind}, picked from ${search.found.length} with ${options.minComments}+ comments`;
  }

  /** A new draft to review. Its conversation is no longer among the saved ones. */
  private async saveDraft(kind: EngageKind, target: Target, body: string, settings: Settings) {
    const now = Date.now();
    const item: Engagement = {
      id: crypto.randomUUID(),
      kind,
      status: "pending",
      target,
      alternatives: [],
      body,
      flags: scanText(body, settings.privacy.blockedTerms),
      scheduledFor: null,
      doneAt: null,
      via: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.store.saveEngagement(item);
    await this.dropConversation(kind, target);
    return item;
  }

  /** Adds what a search found to the saved conversations, the newest finds first. */
  private async keepConversations(kind: EngageKind, targets: Target[]) {
    const { store } = this.deps;
    const saved = await store.conversations(kind);
    await store.saveConversations(kind, [
      ...targets,
      ...saved.filter((old) => !targets.some((it) => sameTarget(it, old))),
    ]);
  }

  private async dropConversation(kind: EngageKind, target: Target) {
    const { store } = this.deps;
    const saved = await store.conversations(kind);
    await store.saveConversations(
      kind,
      saved.filter((it) => !sameTarget(it, target)),
    );
  }

  private async mustConversation(kind: EngageKind, url: string): Promise<Target> {
    const target = (await this.deps.store.conversations(kind)).find((it) => it.url === url);
    if (!target) throw new TaskError("That conversation is no longer saved");
    return target;
  }

  /** Writes a comment for a saved conversation, against the discussion as it is now. No search. */
  async startComment(kind: EngageKind, url: string): Promise<Engagement> {
    const target = await this.freshTarget(await this.mustConversation(kind, url));
    const settings = await this.deps.store.settings();
    const body = await this.writeComment(settings, target);
    // Pressed twice, or skipped meanwhile: one conversation gets one comment.
    await this.mustConversation(kind, url);
    return this.saveDraft(kind, target, body, settings);
  }

  /** Takes a saved conversation off the list, and searches do not bring it back. */
  async skipConversation(kind: EngageKind, url: string) {
    const { store } = this.deps;
    const target = await this.mustConversation(kind, url);
    const skipped = (await store.getMeta<Skipped[]>(`skipped:${kind}`)) ?? [];
    await store.setMeta(
      `skipped:${kind}`,
      [{ url, text: opening(target.excerpt) }, ...skipped].slice(0, 500),
    );
    await this.dropConversation(kind, target);
  }

  /** Once, at the start: conversations earlier searches found, which were lost with their draft. */
  private async saveAlternatives() {
    const { store } = this.deps;
    if (await store.getMeta("conversationsSaved")) return;
    const past = await store.engagementsWith("pending", "scheduled", "sending", "done", "failed", "discarded"); // prettier-ignore
    past.sort((a, b) => b.createdAt - a.createdAt);
    for (const kind of ["post", "article"] as const) {
      const mine = past.filter((item) => item.kind === kind);
      const open: Target[] = [];
      for (const target of mine.flatMap((item) => item.alternatives))
        if (![...mine.map((item) => item.target), ...open].some((it) => sameTarget(it, target)))
          open.push(target);
      await this.keepConversations(kind, open);
    }
    await store.setMeta("conversationsSaved", Date.now());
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

  /** Switches to a saved conversation and writes a fresh comment. The one it had is saved again. */
  async switchTarget(id: string, url: string) {
    const item = await this.mustEngagement(id);
    const target = await this.freshTarget(await this.mustConversation(item.kind, url));
    const settings = await this.deps.store.settings();
    const body = await this.writeComment(settings, target);
    await this.keepConversations(item.kind, [item.target]);
    await this.dropConversation(item.kind, target);
    return this.deps.store.saveEngagement({
      ...item,
      target,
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

  /**
   * Everything is read at the same time, and Claude starts on each part as soon as it is in: the
   * boards within seconds, the hiring posts and LinkedIn Jobs when their time is up.
   */
  async scanJobs(report: Report): Promise<string> {
    const { store, llm } = this.deps;
    const settings = await store.settings();
    const errors: string[] = [];
    const { sources, linkedinMinutes } = settings.jobs;
    const maxAgeDays = settings.jobs.maxAgeWeeks * 7;
    const checkpoint = Checkpoint.open(scanKey(settings), this.deps.scanDir);
    this.checkpoint = checkpoint;
    const jobs = await this.allJobs();
    const scan: Scan = {
      settings,
      errors,
      checkpoint,
      report,
      known: new Set(jobs.map((job) => job.id)),
      cv: await this.cvForScoring(settings),
      home: homeOf(settings.profile.contact.location),
      roles: new Map(),
      texts: new Set(
        jobs
          .filter((job) => job.foundAt >= Date.now() - maxAgeDays * DAY)
          .map(sameText)
          .filter((text) => text !== null),
      ),
      matched: (await this.scanTally(checkpoint.startedAt)).matched,
      waiting: 0,
      progress: new ScanProgress(report),
    };
    const { progress } = scan;
    if (checkpoint.resumed) progress.say("Picking up where the last scan stopped");
    const boards = (Object.keys(FETCHERS) as (keyof typeof FETCHERS)[]).filter(
      (source) => sources[source],
    );
    const onLinkedin = linkedinMinutes > 0;
    const wantsPosts = sources["linkedin-posts"] && llm.mode !== "none";
    // LinkedIn takes its whole time and the boards a few seconds, which the bar should show.
    if (boards.length) progress.expect("boards", 1);
    const networks = TALENT.filter((source) => sources[source]);
    if (networks.length) progress.expect("talent", 1);
    if (sources.linkedin && onLinkedin) progress.expect("listings", 5);
    const wantsYc =
      sources.yc &&
      (settings.jobs.startups || settings.jobs.small) &&
      this.deps.browsers.yc.signedIn === true;
    if (wantsYc) progress.expect("yc", 2);
    if (wantsPosts && onLinkedin) progress.expect("posts", 4);
    const counts = { all: 0, linkedin: 0 };
    const oldest = Date.now() - maxAgeDays * DAY;
    const take = (found: Found[]) => {
      const recent = found.filter((item) => !item.postedAt || item.postedAt >= oldest);
      counts.all += recent.length;
      return recent;
    };

    const readBoards = async () => {
      let done = 0;
      const batches = await Promise.all(
        boards.map((source) =>
          kept(checkpoint, `board-${source}`, () =>
            // Listed above because it has a fetcher.
            FETCHERS[source]!(settings, scan.known, maxAgeDays),
          )
            .catch((error: unknown) => {
              errors.push(`${source}: ${errorText(error)}`);
              return [] as Found[];
            })
            .finally(() => {
              done += 1;
              progress.read(
                "boards",
                done / boards.length,
                `Reading job boards, ${done} of ${boards.length} done`,
              );
            }),
        ),
      );
      await this.matchJobs(scan, take(batches.flat()), "boards");
    };
    const readNetworks = async () => {
      if (!networks.length) return;
      let done = 0;
      const batches = await Promise.all(
        networks.map((source) =>
          kept(checkpoint, `talent-${source}`, () =>
            readTalent(source, settings, scan.known, maxAgeDays),
          )
            .catch((error: unknown) => {
              errors.push(`${SOURCE_LABEL[source]}: ${errorText(error)}`);
              return [] as Found[];
            })
            .finally(() => {
              done += 1;
              progress.read(
                "talent",
                done / networks.length,
                `Reading talent networks, ${done} of ${networks.length} done`,
              );
            }),
        ),
      );
      await this.matchJobs(scan, take(batches.flat()), "talent");
    };
    // Since when LinkedIn has to be read: all of it the first time, then what is new.
    const covered = await kept(checkpoint, "covered", async () =>
      windows(await store.getMeta<Covered>("linkedinCovered"), scanKey(settings), maxAgeDays),
    );
    const complete = { jobs: false, posts: false };
    const wantsLinkedin = onLinkedin && (sources.linkedin || wantsPosts);
    // Asked before anything holds the browser open, since from then on it repeats what it knew.
    const session = wantsLinkedin
      ? this.deps.browsers.checkSession().catch(() => false)
      : Promise.resolve(false);
    const readYc = async () => {
      if (!wantsYc) return;
      await session;
      const found = await kept(checkpoint, "yc-directory", () =>
        this.deps.browsers.askYc((site) =>
          workAtAStartup(site, settings, scan.known, maxAgeDays, (part, step) =>
            progress.read("yc", part, step),
          ),
        ),
      ).catch((error: unknown) => {
        // YC's public pages, read with the other boards, still bring some of them.
        errors.push(`Work at a Startup: ${errorText(error)}`);
        return [] as Found[];
      });
      progress.read("yc", 1);
      await this.matchJobs(scan, take(found), "yc");
    };
    const readLinkedin = async () => {
      if (!wantsLinkedin) return;
      progress.say("Opening LinkedIn");
      const signedIn = await session;
      await Promise.all([
        (async () => {
          if (!sources.linkedin) return;
          const listed = await this.readListings(scan, signedIn, covered.jobs);
          progress.read("listings", 1);
          complete.jobs = listed.complete;
          counts.linkedin = listed.jobs.length;
          await this.matchJobs(scan, take(listed.jobs), "linkedin");
        })(),
        (async () => {
          if (!wantsPosts) return;
          const posts = signedIn ? await this.readPosts(scan, covered.posts) : null;
          progress.read("posts", 1);
          if (posts) {
            complete.posts = posts.complete;
            await this.matchPosts(scan, posts.posts);
            return;
          }
          // Signed out, the feed is closed. A web search finds a few that name an email.
          const found = await kept(checkpoint, "web-posts", () =>
            this.searchHiringPosts(settings, scan.known),
          ).catch((error: unknown) => {
            errors.push(`LinkedIn posts: ${errorText(error)}`);
            return [];
          });
          await this.matchJobs(scan, take(found), "web-posts");
        })(),
      ]);
    };
    try {
      await Promise.all([readBoards(), readNetworks(), readYc(), readLinkedin()]);
    } finally {
      progress.stop();
    }

    report(87, "Following the links in hiring posts");
    await this.readApplyLinks().catch((error: unknown) =>
      errors.push(`links in posts: ${errorText(error)}`),
    );

    // Emails come last, when it is known which matches are the best.
    const toDraft = await kept(checkpoint, "to-draft", () =>
      this.bestToDraft(settings, settings.jobs.autoDraft),
    );
    const drafted = await this.draftLeft(settings, toDraft, (done, step) =>
      report(88 + done * 0.12, step),
    ).catch((error: unknown) => {
      errors.push(`drafting: ${errorText(error)}`);
      return 0;
    });
    const added = scan.matched;
    if (added || drafted) {
      await this.notify(
        settings,
        `${added} new jobs${drafted ? `, ${drafted} applications to review` : ""}`,
        `Herald found ${added} new matching jobs${drafted ? ` and drafted ${drafted} ${drafted === 1 ? "application" : "applications"}` : ""}.\n\nReview them: ${this.deps.appUrl}/jobs`,
      );
    }
    const before = await store.getMeta<Covered>("linkedinCovered");
    const key = scanKey(settings);
    const since = before?.key === key ? before : null;
    await store.setMeta("linkedinCovered", {
      key,
      jobs: complete.jobs ? checkpoint.startedAt : (since?.jobs ?? null),
      posts: complete.posts ? checkpoint.startedAt : (since?.posts ?? null),
    } satisfies Covered);
    const failed = errors.length
      ? ` ${errors.length} problems: ${errors.slice(0, 2).join("; ")}`
      : "";
    const { posts: postCount } = await this.scanTally(checkpoint.startedAt);
    checkpoint.clear();
    this.checkpoint = null;
    return `Read ${counts.all + postCount} new openings (${counts.linkedin} from LinkedIn Jobs, ${postCount} hiring posts), ${added} match, drafted ${drafted} ${drafted === 1 ? "application" : "applications"}.${scan.waiting ? ` ${scan.waiting} more wait for the next scan.` : ""}${failed}`;
  }

  /**
   * Turns down what cannot be a match, and has Claude score the rest, several groups at a time.
   * Runs once for each part of a scan, with the roles the other parts brought in mind.
   */
  private async matchJobs(
    scan: Scan,
    all: Found[],
    part: "boards" | "talent" | "yc" | "linkedin" | "web-posts",
  ) {
    const { store, llm } = this.deps;
    const { settings, checkpoint, errors, progress } = scan;
    // The same role often shows up on several boards. Keep the copy with an email, else the first.
    const byRole = new Map<string, Found>();
    const hasEmail = (item: Found) => emailsOf(item).length > 0;
    for (const found of all) {
      const key = `${found.company}|${found.title}`.toLowerCase().replace(/[^\p{L}\p{N}|]/gu, "");
      const current = byRole.get(key);
      if (!current || (!hasEmail(current) && hasEmail(found))) byRole.set(key, found);
    }
    const promising: { found: Found; rank: number }[] = [];
    for (const [key, found] of byRole) {
      const same = sameText({ company: found.company, excerpt: found.description });
      const why =
        relevance(found, settings) === 0
          ? "Filtered out by your search settings"
          : (whyNot(found, settings, scan.home, scan.cv) ??
            (scan.roles.has(key) && !(hasEmail(found) && !scan.roles.get(key))
              ? "The same role is on another board"
              : same !== null && scan.texts.has(same) && !hasEmail(found)
                ? "The same posting is already here"
                : null));
      if (why === null) {
        scan.roles.set(key, hasEmail(found));
        if (same !== null) scan.texts.add(same);
        promising.push({ found, rank: relevance(found, settings) + headStart(found, settings) });
      } else if (found.source === "linkedin" && !scan.known.has(idOf(found))) {
        // Remembered as dismissed, so it is never fetched again. Boards send theirs in one go.
        await store.saveJob({ ...toJob(found), status: "dismissed", fit: clip(why, 200) }, "");
      }
    }
    promising.sort((a, b) => b.rank - a.rank);
    // The choice is kept, so a scan that goes on scores what is left of it and no more.
    const picked = await kept(checkpoint, `picked-${part}`, async () => {
      const most = MOST_SCORED[part === "web-posts" ? "boards" : part];
      const ids = promising.slice(0, most).map(({ found }) => idOf(found));
      return { ids, waiting: promising.length - ids.length };
    });
    scan.waiting += picked.waiting;
    const chosen = new Set(picked.ids);
    const worth = promising.filter(
      ({ found }) => chosen.has(idOf(found)) && !scan.known.has(idOf(found)),
    );
    const groups = Array.from({ length: Math.ceil(worth.length / PER_ASK) }, (_, index) =>
      worth
        .slice(index * PER_ASK, (index + 1) * PER_ASK)
        .map(({ found }) => ({ found, job: toJob(found) })),
    );
    await Promise.all(
      groups.map((group) =>
        progress.ask(group.length, async () => {
          const { results } = await llm
            .ask({
              ...scorePrompt(
                settings,
                group.map(({ job, found }) => ({
                  id: job.id,
                  title: job.title,
                  company: job.company,
                  location: job.location,
                  text: gist(found.description),
                })),
                scan.cv,
              ),
              schema: scoreSchema,
              model: settings.llm.model,
              effort: "low",
              label: "job scoring",
            })
            .catch((error: unknown) => {
              errors.push(`scoring: ${errorText(error)}`);
              return { results: [] };
            });
          for (const result of results) {
            const picked = group[result.number - 1];
            if (!picked) continue;
            const { job, found } = picked;
            // An address counts only when the posting itself has it.
            const given = applyEmails(found.description);
            const applyTo = extractEmails(result.applyTo ?? "").find((it) => given.includes(it));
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
                tags: readTags(job, result),
                status: score < 35 ? "dismissed" : "new",
              },
              found.description.slice(0, 20_000),
            );
            if (score >= 35) scan.matched += 1;
          }
          progress.good = scan.matched;
        }),
      ),
    );
  }

  /** Several tabs of Herald's signed-in Firefox read your feed and your post searches at once. */
  private async readPosts(
    { settings, errors, checkpoint, progress }: Scan,
    days: number,
  ): Promise<{ posts: FeedPost[]; complete: boolean } | null> {
    const { browsers } = this.deps;
    const { linkedinMinutes: minutes, postSearches, startups, small } = settings.jobs;
    const done = checkpoint.get<{ posts: FeedPost[]; complete: boolean }>("posts-done");
    if (done) return done;
    // Pages of posts read before a restart, and the time they took.
    const before = checkpoint.get<{ urls: string[]; posts: FeedPost[]; spent: number }>("posts");
    const started = Date.now() - (before?.spent ?? 0);
    const until = started + minutes * 60_000;
    const searches = [
      ...postSearches.map((search) => search.trim()).filter(Boolean),
      ...(startups ? STARTUP_POSTS : []),
      ...(small ? SMALL_POSTS : []),
    ];
    const pages = [
      { url: FEED_URL, name: "your feed", most: 40 },
      ...[...new Set(searches)].map((search) => ({
        url: postSearchUrl(search, days),
        name: `“${search}”`,
        most: 30,
      })),
    ];
    const read = new Set(before?.urls);
    const found = new Map(before?.posts.map((post) => [post.id, post]));
    const queue = pages.filter((page) => !read.has(page.url));
    const say = (name: string) =>
      progress.read(
        "posts",
        Math.max(read.size / pages.length, Math.min(1, (Date.now() - started) / (until - started))),
        `Reading posts in ${name}, ${found.size} so far`,
      );
    const tabs = Array.from({ length: Math.min(POST_TABS, queue.length) }, () =>
      browsers.read(async (reader) => {
        for (let page = queue.shift(); page && Date.now() < until; page = queue.shift()) {
          const { url, name, most } = page;
          say(name);
          const batch = await reader
            .posts(url, { most, until, onCount: () => say(name) })
            .catch((error: unknown) => {
              if (error instanceof BrowserError) throw error;
              errors.push(`posts in ${name}: ${errorText(error)}`);
              return null;
            });
          if (!batch) continue;
          for (const post of batch) found.set(post.id, post);
          if (url === FEED_URL) await this.people.keepPosts(batch);
          read.add(url);
          checkpoint.set("posts", {
            urls: [...read],
            posts: [...found.values()],
            spent: Date.now() - started,
          });
        }
      }),
    );
    const failure = (await Promise.allSettled(tabs)).find((tab) => tab.status === "rejected");
    if (failure) errors.push(`LinkedIn posts: ${errorText(failure.reason)}`);
    // One tab that broke does not take away what the others read.
    if (failure && !found.size) return null;
    const result = { posts: [...found.values()], complete: read.size === pages.length };
    checkpoint.set("posts-done", result);
    return result;
  }

  /** LinkedIn Jobs, through the signed-in Firefox. Without a session, slower, as a visitor. */
  private async readListings(
    { settings, known, errors, checkpoint, progress, cv }: Scan,
    signedIn: boolean,
    days: number,
  ): Promise<LinkedinResult> {
    const listed = checkpoint.get<LinkedinResult>("board-linkedin");
    if (listed) return listed;
    let saved = Date.now();
    const step = (part: number, what: string) => progress.read("listings", part, what);
    const options = {
      cv,
      from: checkpoint.get<ListingProgress>("linkedin"),
      // Every few seconds is enough; a restart costs the pages in between.
      save: (made: () => ListingProgress) => {
        if (Date.now() - saved < 5_000) return;
        saved = Date.now();
        checkpoint.set("linkedin", made());
      },
    };
    const asVisitor = () => linkedinJobs(settings, known, days, step, options);
    try {
      const result = await (signedIn
        ? this.deps.browsers
            .read((reader) =>
              linkedinJobs(settings, known, days, step, { ...options, read: reader.get }),
            )
            .catch((error: unknown) => {
              if (!(error instanceof BrowserError)) throw error;
              return asVisitor();
            })
        : asVisitor());
      checkpoint.set("board-linkedin", result);
      return result;
    } catch (error) {
      errors.push(`linkedin: ${errorText(error)}`);
      return { jobs: [], complete: false };
    }
  }

  /** Claude reads the posts that may be openings, and scores the ones that are. */
  private async matchPosts(scan: Scan, posts: FeedPost[]) {
    const { store, llm } = this.deps;
    const { settings, errors, checkpoint, progress } = scan;
    const oldest = Date.now() - settings.jobs.maxAgeWeeks * 7 * DAY;
    const jobId = (post: FeedPost) => `linkedin-posts:${post.id}`;
    // Posts Claude already found not to be openings, so they are not paid for twice.
    const read = new Set(await store.getMeta<string[]>("postsRead"));
    const open = posts
      .filter((post) => !scan.known.has(jobId(post)) && !read.has(post.id))
      .filter((post) => (post.postedAt ?? Date.now()) >= oldest && looksHiring(post.text))
      .filter((post) => reachOfPost(post, scan) !== "no")
      .sort((a, b) => postRank(b, settings) - postRank(a, settings));
    const picked = await kept(checkpoint, "picked-posts", async () => ({
      ids: open.slice(0, MOST_POSTS).map((post) => post.id),
      waiting: Math.max(0, open.length - MOST_POSTS),
    }));
    scan.waiting += picked.waiting;
    const ids = new Set(picked.ids);
    const chosen = open.filter((post) => ids.has(post.id));
    const groups = Array.from({ length: Math.ceil(chosen.length / PER_ASK) }, (_, index) =>
      chosen.slice(index * PER_ASK, (index + 1) * PER_ASK),
    );
    await Promise.all(
      groups.map((group) =>
        progress.ask(group.length, async () => {
          const { results } = await llm
            .ask({
              ...hiringReadPrompt(settings, group, scan.cv),
              schema: hiringReadSchema,
              model: settings.llm.model,
              effort: "low",
              label: "hiring posts",
            })
            .catch((error: unknown) => {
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
            const job = jobOfPost(post, result);
            const good = (job.score ?? 0) >= 35;
            await store.saveJob({ ...job, status: good ? "new" : "dismissed" }, post.text);
            if (good) scan.matched += 1;
          }
          progress.good = scan.matched;
          await store.setMeta("postsRead", [...read].slice(-3000));
        }),
      ),
    );
  }

  /** The way without a session: Claude searches the web for posts that name an email. */
  private async searchHiringPosts(settings: Settings, known: Set<string>): Promise<Found[]> {
    const result = await this.deps.llm.ask({
      ...hiringPostsPrompt(settings),
      schema: hiringPostsSchema,
      web: true,
      model: settings.llm.model,
      effort: "low",
      label: "hiring posts",
    });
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

  /** What a scan has found since it first started, restarts included. */
  private async scanTally(since: number) {
    const found = (await this.allJobs()).filter((job) => job.foundAt >= since && !job.strider);
    return {
      matched: found.filter((job) => (job.score ?? 0) >= 35).length,
      posts: found.filter((job) => job.source === "linkedin-posts").length,
    };
  }

  /**
   * A hiring post often links to a page that says how to apply, and that is where the email is.
   * Links to LinkedIn's own postings wait until you ask, so your account is not used for them.
   */
  async readApplyLinks() {
    const { store } = this.deps;
    const open = (await store.jobsWith("new", "drafted"))
      .filter((job) => job.source === "linkedin-posts" && !job.applyPage && !job.emails.length)
      .sort((a, b) => b.foundAt - a.foundAt);
    const linked: { id: string; address: string }[] = [];
    for (const { id } of open) {
      if (linked.length >= MOST_LINKS) break;
      const found = await store.job(id);
      const address = found && applyAddress(found.job, found.description);
      if (address) linked.push({ id, address });
    }
    await pool(linked, 5, async ({ id, address }) => {
      // What fails today is tried again at the next scan.
      const page = await this.followLink(address).catch(() => undefined);
      if (page === undefined) return;
      const found = await store.job(id);
      if (!found) return;
      if (!page) await store.saveJob({ ...found.job, applyPage: "form" });
      else {
        const next = withPage(found.job, found.description, page);
        await store.saveJob(next.job, next.description);
      }
    });
  }

  private async followLink(address: string) {
    if (this.deps.followLink) return this.deps.followLink(address);
    return readApplyPage(await companyPage(address, (async () => null) as Browsers["read"]));
  }

  /**
   * The job a post on LinkedIn is about. Claude reads the post, and what its author added in the
   * comments, for what it offers and how to apply. It joins the list.
   */
  async jobFromPost(address: string): Promise<{ job: Job; description: string }> {
    const { store, llm } = this.deps;
    const facts = await this.withReader((reader) =>
      (this.deps.readPost ?? readDiscussion)(address, reader?.visit),
    ).catch((error: unknown) => {
      if (error instanceof LinkedInBusy)
        throw new TaskError("LinkedIn asked Herald to slow down. Try again in a few minutes");
      throw error;
    });
    if (!facts?.text)
      throw new TaskError(
        "LinkedIn does not show this post to visitors. It may be gone, or only for members",
      );
    const url = facts.url ?? address;
    const added = facts.discussion.filter((reply) => reply.author === facts.author);
    const post: FeedPost = {
      id: url.match(/\d{19}/)?.[0] ?? Bun.hash(url).toString(36),
      url,
      text: [facts.text, ...added.map((reply) => reply.text)].join("\n\n"),
      postedAt: facts.publishedAt,
      // Without a profile to write to, the post itself is where to answer.
      poster: {
        name: facts.author ?? "Someone",
        headline: "",
        url: facts.authorUrl ?? url,
        degree: null,
      },
      comments: facts.comments,
      likes: facts.likes,
      article: null,
    };
    const known = (await this.allJobs()).find(
      (job) => job.id === `linkedin-posts:${post.id}` || job.url === url,
    );
    const found = known && (await store.job(known.id));
    if (found) return { ...found, job: await store.saveJob(reopened(found.job)) };
    const settings = await store.settings();
    const { results } = await llm.ask({
      ...hiringReadPrompt(settings, [post], await this.cvForScoring(settings)),
      schema: hiringReadSchema,
      model: settings.llm.model,
      effort: "low",
      label: "hiring post",
    });
    const [read] = results;
    if (!read?.hiring) throw new TaskError("Claude found no job to apply to in this post");
    return { job: await store.saveJob(jobOfPost(post, read), post.text), description: post.text };
  }

  /** The job a page is about, ready for its email. One you pasted joins the list. */
  async jobByEmail(page: ApplyPage, jobId: string | null): Promise<Job> {
    const { store } = this.deps;
    const id =
      jobId ??
      (await this.allJobs()).find((job) => [job.url, job.form?.url].includes(page.url))?.id;
    const found = id ? await store.job(id) : null;
    if (jobId && !found) throw new TaskError("That job no longer exists");
    const job =
      found?.job ??
      toJob({
        source: "added",
        externalId: Bun.hash(page.url).toString(36),
        title: page.title,
        company: page.company || new URL(page.url).hostname.replace(/^www\./, ""),
        location: "",
        remote: /\bremot[eo]\b/i.test(page.text),
        url: page.url,
        description: page.text,
        postedAt: null,
        salary: null,
      });
    const next = withPage(reopened(job), found?.description ?? "", page);
    return store.saveJob(next.job, next.description);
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

  /** Up to five postings to a request, which share one reading of the CV. */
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
    if (!ids.length) return 0;
    // Three requests at once, so a scan's few drafts take as long as one or two of them.
    const size = Math.min(5, Math.max(1, Math.ceil(ids.length / 3)));
    const groups = Array.from({ length: Math.ceil(ids.length / size) }, (_, index) =>
      ids.slice(index * size, (index + 1) * size),
    );
    const write = async (some: string[]) => {
      const group = (await Promise.all(some.map((id) => store.job(id)))).filter(
        (item) => item !== null,
      );
      if (!group.length) return;
      const result = await llm
        .ask({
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
        })
        .catch((error: unknown) => {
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
                to:
                  extractEmails(draft.to).find((to) => job.emails.includes(to)) ??
                  job.emails[0] ??
                  "",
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
    };
    await during(
      report,
      [0, 100],
      `Writing ${ids.length} ${ids.length === 1 ? "application" : "applications"}`,
      Math.ceil(groups.length / 3) * (15_000 + size * 12_000),
      pool(groups, 3, write),
    );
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
      // Not for you any more, so nothing about it should come back later.
      ...(status === "dismissed" ? { reminder: null } : {}),
      ...(status === "applied" ? { sentAt: Date.now() } : {}),
    });
  }

  // ———————————————————————————————————————— after applying

  async setReminder(id: string, reminder: Pick<Reminder, "note" | "at" | "accept"> | null) {
    const found = await this.deps.store.job(id);
    if (!found) throw new TaskError("That job no longer exists");
    if (reminder && reminder.at === null && !reminder.accept)
      throw new TaskError("Pick a time, or someone to wait for");
    const { accept } = reminder ?? {};
    if (accept && !accept.name && !profileKey(accept.url))
      throw new TaskError("Paste the address of their LinkedIn profile, or write their full name");
    await this.deps.store.saveJob({
      ...found.job,
      reminder: reminder && { ...reminder, setAt: Date.now(), due: null },
    });
    await this.plan();
  }

  async setStage(id: string, stage: ReplyKind | null) {
    const found = await this.deps.store.job(id);
    if (!found) throw new TaskError("That job no longer exists");
    return this.deps.store.saveJob({ ...found.job, stage });
  }

  /** You opened the job, so its emails are no longer news. */
  async markSeen(id: string) {
    const found = await this.deps.store.job(id);
    if (!found?.job.replies?.some((reply) => !reply.seen)) return;
    const replies = found.job.replies.map((reply) => ({ ...reply, seen: true }));
    await this.deps.store.saveJob({ ...found.job, replies });
  }

  // ———————————————————————————————————————— tags

  /**
   * Once, at the start: takes out addresses that never took applications, such as the one for
   * disability accommodations or two sentences read as one, and the drafts written to them.
   */
  private async dropWrongMailboxes() {
    const { store } = this.deps;
    if (await store.getMeta("mailboxesAsked")) return;
    const open = (await store.jobsWith("new", "drafted", "failed", "dismissed")).filter(
      // What the page behind a posting says about its address was read there.
      (it) => it.emails.length && !it.applyPage,
    );
    const fixed: Job[] = [];
    for (const { id } of open) {
      const found = await store.job(id);
      if (!found) continue;
      const { job, description } = found;
      // Someone hiring gives their address in fewer words than a company does.
      const right =
        job.source === "linkedin-posts"
          ? applyEmails(description)
          : askedEmails(description).map(({ email }) => email);
      const text = description.toLowerCase();
      const emails = job.emails.filter((email) => {
        const name = email.split("@")[0] ?? "";
        // One the posting does not have was read somewhere else, and is judged by its name alone.
        const here = text.includes(email) || text.includes(`${name} at `);
        return here ? right.includes(email) : !wrongMailbox(email, description);
      });
      if (emails.length === job.emails.length) continue;
      const stays = !job.email || emails.includes(job.email.to);
      fixed.push({
        ...job,
        emails,
        email: stays ? job.email : null,
        status: stays || job.message || job.status === "dismissed" ? job.status : "new",
        error: stays ? job.error : null,
      });
    }
    await store.saveJobs(fixed);
    await store.setMeta("mailboxesAsked", Date.now());
    if (fixed.length) console.log(`[herald] took wrong mailboxes off ${fixed.length} jobs`);
  }

  /** Jobs from before there were tags get theirs from their own words, once, at the start. */
  private async tagByRules() {
    const untagged = await this.deps.store.jobsToTag("missing");
    await this.deps.store.saveJobs(
      untagged.map(({ job, description }) => ({
        ...job,
        tags: signsIn({ ...job, description: description || job.excerpt }),
        form: formIn(`${job.how ?? ""}\n${description}`),
      })),
    );
    if (untagged.length) console.log(`[herald] tagged ${untagged.length} jobs found earlier`);
  }

  /** Claude reads the jobs still in your list that only have tags from their words. */
  async tagWithClaude(report: Report): Promise<string> {
    const { store, llm } = this.deps;
    await this.tagByRules();
    const settings = await store.settings();
    const left = await store.jobsToTag("rules");
    if (!left.length) return "Every job in the list has its tags";
    const groups = Array.from({ length: Math.ceil(left.length / PER_ASK) }, (_, index) =>
      left.slice(index * PER_ASK, (index + 1) * PER_ASK),
    );
    let done = 0;
    let failure: unknown = null;
    await pool(groups, ASKS, async (group) => {
      report((100 * done) / left.length, `Reading ${left.length} jobs, ${done} done`);
      const result = await llm
        .ask({
          ...tagsPrompt(
            group.map(({ job, description }) => ({
              title: job.title,
              company: job.company,
              text: gist(description || job.excerpt),
            })),
          ),
          schema: tagsSchema,
          model: settings.llm.model,
          effort: "low",
          label: "job tags",
        })
        .catch((error: unknown) => {
          failure = error;
          return { results: [] };
        });
      for (const read of result.results) {
        const id = group[read.number - 1]?.job.id;
        // Read again: it may have changed while Claude was at it.
        const job = id && (await store.job(id))?.job;
        if (!job) continue;
        await store.saveJob({ ...job, tags: readTags(job, read) });
        done += 1;
      }
    });
    if (!done && failure) throw failure;
    return `Tagged ${done} of ${left.length} jobs`;
  }

  // ———————————————————————————————————————— sending applications

  async approveApplication(id: string) {
    const found = await this.deps.store.job(id);
    if (!found?.job.email) throw new TaskError("Draft the email first");
    if (!(await this.deps.google.session()))
      throw new TaskError("Connect Google in Settings first");
    if (!extractEmails(found.job.email.to).length)
      throw new TaskError("The recipient is not a valid email");
    const problem = recipientProblem(found.job.email.to, found.description);
    if (problem) throw new TaskError(problem);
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
      // Asked again at the last moment: it may have been approved before Herald knew better.
      const problem = recipientProblem(email.to, (await store.job(job.id))?.description ?? "");
      if (problem) throw new TaskError(problem);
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
      const { threadId } = await google.send({
        to: email.to,
        subject: email.subject,
        text: email.body,
        attachments,
      });
      await store.saveJob({ ...job, status: "sent", sentAt: Date.now(), error: null, threadId });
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
