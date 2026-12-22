import type { Job, JobReply, Reminder, Settings } from "../core/types.ts";
import type { Browsers } from "./browser.ts";
import type { Google } from "./google.ts";
import type { Llm } from "./llm.ts";
import {
  ACCEPTED_SEARCH,
  isApplied,
  jobsFor,
  mailSearches,
  readMail,
  saysAccepted,
  stageOf,
  type Mail,
} from "./mail.ts";
import { limiter, pool } from "./pool.ts";
import { mailPrompt, mailSchema } from "./prompts.ts";
import type { Store } from "./store.ts";

/**
 * What happens after you apply: reminders you set, people accepting your connection request, and
 * the emails that come back. It reads; the only thing it sends is a note to yourself.
 */

const DAY = 86_400_000;
/** Emails to a request, and looked at per check. */
const PER_ASK = 10;
const MOST_MAILS = 120;
/** How far back the first check goes. */
const FIRST_LOOK = 60 * DAY;

/** What the last check saw, so an email is read once. */
interface MailState {
  at: number;
  seen: string[];
}

export interface FollowUpDeps {
  store: Store;
  google: Google;
  browsers: Browsers;
  llm: Llm;
  appUrl: string;
  notify: (settings: Settings, subject: string, text: string) => Promise<void>;
}

/** "linkedin.com/in/ana-souza/?x=1" and the same address written another way are one person. */
export const profileKey = (url: string) => {
  const slug = url.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1];
  if (!slug) return "";
  try {
    return decodeURIComponent(slug).toLowerCase();
  } catch {
    return slug.toLowerCase();
  }
};
const plainName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N} ]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

interface Someone {
  name: string;
  url: string;
}

/**
 * Whether someone is among these people: by profile address, or by full name when LinkedIn shows
 * the profile under another address.
 */
export function among(people: Someone[]): (person: Someone) => boolean {
  // Posts link to some people by an internal code ("ACoAA…"). Two real addresses that differ are
  // two people, however common the name.
  const coded = (slug: string) => !slug || slug.startsWith("acoaa");
  const keys = new Set<string>();
  const names = new Set<string>();
  const codedNames = new Set<string>();
  for (const { name, url } of people) {
    const key = profileKey(url);
    if (key) keys.add(key);
    names.add(plainName(name));
    if (coded(key)) codedNames.add(plainName(name));
  }
  return ({ name, url }) => {
    const key = profileKey(url);
    if (key && keys.has(key)) return true;
    const full = plainName(name);
    return full.includes(" ") && (coded(key) ? names : codedNames).has(full);
  };
}
export const isPerson = (person: Someone, seen: Someone) => among([seen])(person);

export class FollowUps {
  constructor(private readonly deps: FollowUpDeps) {}

  // ———————————————————————————————————————— reminders

  /** Says the ones whose time has come. Cheap: it runs every half minute. */
  async remind(now = Date.now()) {
    for (const job of await this.deps.store.jobsToRemind()) {
      const { reminder } = job;
      if (reminder && !reminder.due && reminder.at !== null && reminder.at <= now)
        await this.due(job, reminder, "time", now);
    }
  }

  private async due(job: Job, reminder: Reminder, why: "time" | "accepted", now = Date.now()) {
    const { store, appUrl, notify } = this.deps;
    await store.saveJob({
      ...job,
      reminder: { ...reminder, due: { at: now, why } },
      // From now on a message goes straight to their inbox.
      ...(why === "accepted" &&
      job.poster &&
      reminder.accept &&
      isPerson(job.poster, reminder.accept)
        ? { poster: { ...job.poster, degree: 1 as const } }
        : {}),
    });
    const role = `${job.title} at ${job.company}`;
    const name = reminder.accept?.name || "They";
    const message = why === "accepted" ? job.message?.body.trim() : "";
    await notify(
      await store.settings(),
      why === "accepted" ? `${name} accepted your connection` : `Reminder: ${role}`,
      [
        why === "accepted"
          ? `${name} accepted your connection request on LinkedIn, so you can write to them now about ${role}.`
          : `You asked to be reminded about ${role}.`,
        reminder.note && `Your note: ${reminder.note}`,
        message && `The message Herald wrote:\n\n${message}`,
        reminder.accept?.url && why === "accepted" && `Their profile: ${reminder.accept.url}`,
        `The job in Herald: ${appUrl}/jobs?id=${encodeURIComponent(job.id)}`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    );
  }

  private async waitingForAccept() {
    return (await this.deps.store.jobsToRemind()).filter(
      ({ reminder }) => reminder?.accept && !reminder.due,
    );
  }

  /** Someone waits for a yes, and there is a way to see it. */
  async watching(): Promise<boolean> {
    return this.deps.browsers.signedIn === true && (await this.waitingForAccept()).length > 0;
  }

  /**
   * Opens your list of connections, newest first, once for everyone you wait for. Nobody's
   * profile is visited, so nobody is told that you looked.
   */
  async checkConnections(): Promise<string> {
    const waiting = await this.waitingForAccept();
    if (!waiting.length) return "No reminder waits for a connection";
    const connections = await this.deps.browsers.read((reader) => reader.connections());
    await this.deps.store.sawConnections(connections);
    let accepted = 0;
    for (const job of waiting) {
      const person = job.reminder?.accept;
      if (!job.reminder || !person) continue;
      if (!connections.some((seen) => isPerson(person, seen))) continue;
      await this.due(job, job.reminder, "accepted");
      accepted += 1;
    }
    const left = waiting.length - accepted;
    return accepted
      ? `${accepted} accepted your connection${left ? `, ${left} still to answer` : ""}`
      : `Nobody accepted yet, ${left} to answer`;
  }

  // ———————————————————————————————————————— emails

  async checkMail(report: (done: number, step: string) => void): Promise<string> {
    const { store, google, llm } = this.deps;
    if (!(await google.canRead())) return "Reconnect Google in Settings to let Herald read replies";
    const started = Date.now();
    const settings = await store.settings();
    const jobs = await store.jobsWith("new", "drafted", "failed", "scheduled", "sent", "applied");
    const applied = jobs.filter((job) => isApplied(job));
    const state = await store.getMeta<MailState>("mail");
    // Mail can arrive late, so each check overlaps the last one by a day.
    const since = state ? state.at - DAY : started - FIRST_LOOK;
    const seen = new Set(state?.seen);
    report(5, "Looking for replies in Gmail");
    const found = await pool(mailSearches(applied, since), 3, (query) =>
      google.searchMail(query, MOST_MAILS),
    );
    const fresh = [...new Set(found.flat())].filter((id) => !seen.has(id));
    const ids = fresh.slice(0, MOST_MAILS);
    let read = 0;
    const mails = (
      await pool(ids, 5, async (id) => {
        const mail = await google.mail(id).then(readMail);
        read += 1;
        report(5 + (45 * read) / ids.length, `Reading ${read} of ${ids.length} emails`);
        return mail;
      })
    ).sort((a, b) => a.at - b.at);
    const about = mails
      .map((mail) => ({ mail, ...jobsFor(mail, jobs) }))
      .filter((item) => item.jobs.length);
    // Without Claude the emails stay unread here, and wait for a check that can read them.
    if (about.length && llm.mode === "none") return "Claude is not set up, so emails were not read";

    const groups = Array.from({ length: Math.ceil(about.length / PER_ASK) }, (_, index) =>
      about.slice(index * PER_ASK, (index + 1) * PER_ASK),
    );
    const missed = new Set<string>();
    const updates = new Map<string, JobReply[]>();
    let failure: unknown = null;
    let answered = 0;
    const turn = limiter(3);
    await Promise.all(
      groups.map((group) =>
        turn(async () => {
          const result = await llm
            .ask({
              ...mailPrompt(group),
              schema: mailSchema,
              model: settings.llm.model,
              effort: "low",
              label: "replies",
            })
            .catch((error: unknown) => {
              failure = error;
              return null;
            });
          answered += group.length;
          report(50 + (45 * answered) / about.length, "Working out what they say");
          if (!result) {
            for (const { mail } of group) missed.add(mail.id);
            return;
          }
          for (const { number, job: which, kind, summary } of result.emails) {
            const item = group[number - 1];
            const job = which === null ? undefined : item?.jobs[which - 1];
            if (!item || !job || kind === "unrelated") continue;
            const { mail } = item;
            updates.set(job.id, [
              ...(updates.get(job.id) ?? []),
              {
                id: mail.id,
                threadId: mail.threadId,
                from: mail.from.slice(0, 200),
                subject: mail.subject.slice(0, 200),
                at: mail.at,
                kind,
                summary: summary.trim().slice(0, 200),
                seen: false,
              },
            ]);
          }
        }),
      ),
    );
    if (failure && missed.size === about.length) throw failure;

    let marked = 0;
    let count = 0;
    for (const [id, news] of updates) {
      const job = (await store.job(id))?.job;
      if (!job) continue;
      const had = new Set(job.replies?.map((reply) => reply.id));
      const added = news.filter((reply) => !had.has(reply.id));
      if (!added.length) continue;
      const replies = [...(job.replies ?? []), ...added].sort((a, b) => a.at - b.at).slice(-30);
      const open = ["new", "drafted", "failed"].includes(job.status);
      // Applied somewhere else: the company writing back is the proof.
      if (open) marked += 1;
      count += added.length;
      const first = added[0] as JobReply;
      await store.saveJob({
        ...job,
        replies,
        // A receipt alone does not change what you set, or what a later email said.
        stage: added.some((reply) => reply.kind !== "received")
          ? stageOf(replies)
          : (job.stage ?? "received"),
        ...(open ? { status: "applied" as const, sentAt: first.at, error: null } : {}),
      });
    }
    await this.acceptedByMail(since);
    // Emails left for the next check: the ones over the limit, and the ones Claude missed.
    const done = ids.filter((id) => !missed.has(id));
    const complete = fresh.length <= MOST_MAILS && !missed.size;
    await store.setMeta("mail", {
      at: complete ? started : (state?.at ?? started - FIRST_LOOK + DAY),
      seen: [...seen, ...done].slice(-4000),
    } satisfies MailState);
    if (!count) return "No new replies";
    return `${count} ${count === 1 ? "email" : "emails"} about ${updates.size} ${updates.size === 1 ? "application" : "applications"}${marked ? `, ${marked} marked as applied` : ""}`;
  }

  /** LinkedIn emails you when someone accepts, which is quicker than opening it. */
  private async acceptedByMail(since: number) {
    const { google } = this.deps;
    const waiting = await this.waitingForAccept();
    if (!waiting.length) return;
    const ids = await google.searchMail(ACCEPTED_SEARCH(since), 50);
    const mails: Mail[] = await pool(ids, 5, (id) => google.mail(id, "metadata").then(readMail));
    for (const job of waiting) {
      const { reminder } = job;
      const name = reminder?.accept?.name;
      if (!reminder || !name) continue;
      // An acceptance from before you asked is not the one you wait for.
      if (mails.some((mail) => mail.at > reminder.setAt - DAY && saysAccepted(mail, name)))
        await this.due(job, reminder, "accepted");
    }
  }
}
