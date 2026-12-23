import type { Job, JobSource, JobTags } from "./types.ts";
import { SOURCE_LABEL } from "./types.ts";

/** What a posting says about the company behind it, and where it was posted. */

export const TAG_LABEL = {
  founding: "Founding role",
  equity: "Equity",
  startup: "Startup",
  small: "Small company",
} as const;
export type Tag = keyof typeof TAG_LABEL;

/** Up to this many people counts as small. */
export const SMALL = 50;

export const NO_TAGS: JobTags = {
  founding: false,
  equity: false,
  equityText: null,
  startup: false,
  people: null,
  batch: null,
  by: "rules",
};

/** The word has other lives: private equity, diversity and equity, equity trading. */
const NOT_EQUITY =
  /\b(private|pay|health|brand|home|racial|social|gender|equal) equity\b|\bequity(,| and| &) (inclusion|diversity|belonging)|\b(diversity|inclusion|belonging)(,| and| &) (and )?equity|\bequity (research|trading|markets?|derivatives|analyst|firm)\b|\b(no|without|not offer\w*|don.?t offer) equity\b|\bequity with other\b/gi;
/** What the candidate should have done before says nothing about this company. */
const PAST =
  /\b(experience|experienced|worked|background|former|previously|comfortable|worn|thrives?|nice to have)\b[^.\n•]{0,90}\b(start-?ups?|early[- ]stage|seed|series [ab]|founding|founders?|first)\b[^.\n•]{0,60}/gi;
const EQUITY =
  /\bequity\b|\bstock[- ]options?\b|\bshare options?\b|\bstock grants?\b|\be?sops?\b(?= |,|\.|\)|$)|\bvsop\b|\brsus?\b|\bphantom (stock|shares)\b|\bvesting\b|\bparticipa[cç][aã]o societ[aá]ria\b/i;
const PERCENT = String.raw`\d{1,2}(?:[.,]\d+)?\s?%(?:\s?(?:-|–|to)\s?\d{1,2}(?:[.,]\d+)?\s?%)?`;
const EQUITY_SHARE = new RegExp(
  `(${PERCENT})[^.\\n]{0,20}\\b(?:equity|stock|shares)\\b|\\b(?:equity|stock options?)\\b[^.\\n%\\d]{0,20}(${PERCENT})`,
  "i",
);
const FOUNDING_TITLE =
  /\bfounding\b|\bco-?founder\b|\bco-?fundador|\bfirst (\w+ )?(engineer|developer|hire)\b|\bemployee #?\d\b/i;
const FOUNDING =
  /\b(hiring|hire|looking for|seeking|need|as|be|become|join as|for) (an?|our|the|its|their) founding (\w+ ){0,2}(engineer|developer|cto|architect)\b|\b(join|part of|joining) (our|the) founding team\b|\b(our|as the|be the|its|their) (very )?first (engineer|developer|engineering hire|technical hire|software engineer|backend engineer)\b(?! (on|in|for|of)\b)|\btechnical co-?founder\b|\bemployee #\d\b|\b(nosso|primeiro|primeira) (primeir[oa] )?(engenheir|desenvolvedor)[^.\n]{0,20}\bda (empresa|startup)\b/i;
const STARTUP =
  /\bearly[- ]stage (startup|start-up|company|team|product)\b|\bpre-?seed\b|\bseed[- ](stage|funded|round)\b|\braised (a |our )?[^.\n]{0,20}\bseed\b|\bseries [ab]\b|\by ?combinator\b|\byc[- ]?[wsfpx]\d\d\b|\bstealth[- ](startup|mode|stage)\b|\b(we.?re|we are|is|as|join|our|uma|somos)( an?| uma)? ([\w-]+[, ]+){0,4}(startup|start-up)\b/i;
const BATCH = /\((?:YC|Y Combinator)[ -]?([WSFPX]\d\d)\)|\bYC[ -]([WSFPX]\d\d)\b/i;
const PEOPLE = [
  /(?<![\d.,])(\d{1,3})\+?[- ](?:person|people|employee)[- ](?:[\w-]+ ){0,3}(?:company|startup|start-up|team)\b/i,
  /\b(?:we.?re|we are|company of|startup of|currently|only)\b[^.\n\d]{0,20}?(?<![\d.,])(\d{1,3})\+? (?:people|employees|pessoas)\b/i,
  /(?<![\d.,])(\d{1,3})(?:\s?(?:-|–|to)\s?(\d{1,4}))? employees\b/i,
];

/** What the words of a posting give away, without asking anyone. */
export function tagsFrom(job: { title: string; description: string; company?: string }): JobTags {
  const head = `${job.title}\n${job.company ?? ""}`;
  const text = `${head}\n${job.description}`.replace(NOT_EQUITY, " ").replace(PAST, " ");
  const share = text.match(EQUITY_SHARE);
  const batch = text.match(BATCH);
  const count = PEOPLE.map((pattern) => text.match(pattern)).find(Boolean);
  const people = count ? Number(count[2] ?? count[1]) : null;
  const founding = FOUNDING_TITLE.test(job.title) || FOUNDING.test(text);
  return {
    founding,
    equity: EQUITY.test(text),
    equityText: (share?.[1] ?? share?.[2])?.replace(/\s+/g, " ") ?? null,
    startup: founding || Boolean(batch) || STARTUP.test(text),
    people,
    batch: (batch?.[1] ?? batch?.[2])?.toUpperCase() ?? null,
    by: "rules",
  };
}

/** Most telling first. A founding role is at a startup, so that is not said twice. */
export function tagsOf(job: Pick<Job, "tags">): Tag[] {
  const { tags } = job;
  if (!tags) return [];
  const has: Record<Tag, boolean> = {
    founding: tags.founding,
    equity: tags.equity,
    startup: tags.startup,
    small: tags.people !== null && tags.people <= SMALL,
  };
  return (Object.keys(TAG_LABEL) as Tag[]).filter((tag) => has[tag]);
}

/** A tag with what is known behind it: "Equity 0.5% - 1%", "Small company, 12 people". */
export function tagText(tag: Tag, tags: JobTags): string {
  if (tag === "equity" && tags.equityText) return `Equity ${tags.equityText}`;
  if (tag === "small") return `${tags.people} ${tags.people === 1 ? "person" : "people"}`;
  if (tag === "startup" && tags.batch) return `Startup, YC ${tags.batch}`;
  return TAG_LABEL[tag];
}

const SITES: [RegExp, JobSource][] = [
  [/(^|\.)linkedin\.com$/, "linkedin"],
  [/(^|\.)ycombinator\.com$|(^|\.)workatastartup\.com$/, "yc"],
  [/(^|\.)himalayas\.app$/, "himalayas"],
  [/(^|\.)weworkremotely\.com$/, "weworkremotely"],
  [/(^|\.)jobicy\.com$/, "jobicy"],
  [/(^|\.)remoteok\.(com|io)$/, "remoteok"],
  [/(^|\.)remotive\.(com|io)$/, "remotive"],
  [/(^|\.)workingnomads\.com$/, "workingnomads"],
  [/(^|\.)getonbrd\.com$/, "getonbrd"],
  [/(^|\.)arbeitnow\.com$/, "arbeitnow"],
  [/(^|\.)onstrider\.com$/, "strider"],
  [/(^|\.)micro1\.ai$/, "micro1"],
  [/(^|\.)mercor\.com$/, "mercor"],
  [/(^|\.)arc\.dev$/, "arc"],
  [/(^|\.)alignerr\.com$/, "alignerr"],
  [/(^|\.)usebraintrust\.com$/, "braintrust"],
];

/** The site a job is posted on, read from its address. Works for every job ever found. */
export function siteOf(job: Pick<Job, "url" | "source">): JobSource {
  let address: URL;
  try {
    address = new URL(job.url);
  } catch {
    return job.source;
  }
  const { hostname, pathname } = address;
  if (hostname === "news.ycombinator.com") return "hn";
  const site = SITES.find(([host]) => host.test(hostname))?.[1];
  if (site === "linkedin") return pathname.startsWith("/jobs/") ? "linkedin" : "linkedin-posts";
  return site ?? job.source;
}
export const siteLabel = (job: Pick<Job, "url" | "source">) => SOURCE_LABEL[siteOf(job)];

/** Where application forms live, by their address. */
const FORMS: [RegExp, string][] = [
  [/greenhouse\.io/i, "Greenhouse"],
  [/lever\.co/i, "Lever"],
  [/ashbyhq\.com/i, "Ashby"],
  [/workable\.com/i, "Workable"],
  [/myworkdayjobs\.com|myworkdaysite\.com/i, "Workday"],
  [/smartrecruiters\.com/i, "SmartRecruiters"],
  [/teamtailor\.com/i, "Teamtailor"],
  [/bamboohr\.com/i, "BambooHR"],
  [/recruitee\.com/i, "Recruitee"],
  [/breezy\.hr/i, "Breezy"],
  [/jobs\.gem\.com/i, "Gem"],
  [/rippling\.com/i, "Rippling"],
  [/gupy\.io/i, "Gupy"],
  [/inhire\.app/i, "InHire"],
  [/solides\.(com|jobs)/i, "Sólides"],
  [/join\.com/i, "JOIN"],
  [/workatastartup\.com/i, "Work at a Startup"],
  [/tally\.so/i, "Tally form"],
  [/typeform\.com/i, "Typeform"],
  [/forms\.gle|docs\.google\.com\/forms/i, "Google Forms"],
];

/** The first link in a text that leads to an application form Herald knows by name. */
export function formIn(text: string): { name: string; url: string } | null {
  for (const [link] of text.matchAll(/https?:\/\/[^\s<>()"']+/g)) {
    const host = link.replace(/^https?:\/\//, "").split(/[?#]/)[0] ?? "";
    const name = FORMS.find(([pattern]) => pattern.test(host))?.[1];
    if (name) return { name, url: link.replace(/[.,;:]+$/, "") };
  }
  return null;
}
