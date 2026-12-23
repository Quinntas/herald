import type { Job } from "./types.ts";

/** How the jobs page narrows and orders its list. */

/** "listing": a job board's own page. "post": someone writing on LinkedIn that they are hiring. */
export type OpeningKind = "listing" | "post";
export const kindOf = (job: Pick<Job, "source">): OpeningKind =>
  job.source === "linkedin-posts" ? "post" : "listing";

/** "Apply at https://…", as opposed to a link you are asked to send. */
const APPLY_LINK =
  /\b(apply|register|sign up|fill|submit)\b.*(https?:\/\/|www\.|lnkd\.in|\b(link|form|site|website|page|portal)\b)/i;

/**
 * The least work it takes to apply. An address wins, since Herald can write and send that one. A
 * post that names a link wants its form filled in, even though its author could be messaged. What
 * is left is a job board, where you apply on the site and usually sign in first. A Strider
 * invitation is a form Herald fills in and sends.
 */
export type ApplyWay = "form" | "email" | "message" | "site";
export function applyWay(job: Pick<Job, "emails" | "poster" | "how" | "strider">): ApplyWay {
  if (job.strider) return "form";
  if (job.emails.length) return "email";
  if (job.how && APPLY_LINK.test(job.how)) return "site";
  return job.poster ? "message" : "site";
}

/** What tells companies apart. "Summit Inc." and "SUMMIT" are one; one without a name is "-". */
export const companyKey = ({ company }: Pick<Job, "company">) => {
  const name = company
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#&]+/gu, " ")
    .trim();
  return name.replace(/ (inc|llc|ltd|ltda|gmbh|corp|limited)$/, "") || "-";
};
export const companyName = ({ company }: Pick<Job, "company">) =>
  company.trim() || "Company not named";

export interface CompanyCount {
  key: string;
  name: string;
  count: number;
}
/** The companies behind these jobs, the ones with the most first. Named as most of theirs are. */
export function companiesOf(jobs: Pick<Job, "company">[]): CompanyCount[] {
  const groups = Object.entries(Object.groupBy(jobs, companyKey));
  return groups
    .map(([key, group = []]) => {
      const names = Object.entries(Object.groupBy(group, companyName));
      names.sort(([, a = []], [, b = []]) => b.length - a.length);
      return { key, name: names[0]?.[0] ?? key, count: group.length };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Something happened since you applied: a reminder is due, or they wrote back. */
export const hasNews = (job: Pick<Job, "reminder" | "replies">) =>
  Boolean(job.reminder?.due) ||
  Boolean(job.replies?.some((reply) => !reply.seen && reply.kind !== "received"));

export const SORTS = {
  suggested: "Suggested",
  score: "Best score",
  posted: "Newest",
  found: "Just found",
  company: "Company",
} as const;
export type JobSort = keyof typeof SORTS;

const newest = (a: Job, b: Job) => (b.postedAt ?? b.foundAt) - (a.postedAt ?? a.foundAt);
/** Jobs nobody scored yet go last. */
const best = (a: Job, b: Job) => (b.score ?? -1) - (a.score ?? -1);

/** Ready-to-send first, then the best matches, with a lead for the ones with someone to write to. */
const rank = (job: Job) =>
  (hasNews(job) ? 2000 : 0) +
  (job.status === "drafted" || job.status === "failed" ? 1000 : 0) +
  (job.emails.length || job.poster || job.strider ? 30 : 0) +
  (job.score ?? 0);

export const compareJobs: Record<JobSort, (a: Job, b: Job) => number> = {
  suggested: (a, b) => rank(b) - rank(a) || newest(a, b),
  score: (a, b) => best(a, b) || newest(a, b),
  posted: (a, b) => newest(a, b) || best(a, b),
  found: (a, b) => b.foundAt - a.foundAt || best(a, b),
  company: (a, b) =>
    a.company.localeCompare(b.company, undefined, { sensitivity: "base" }) || best(a, b),
};
