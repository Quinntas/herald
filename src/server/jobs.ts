import type { Job, JobSource, JobTags, Poster, Settings } from "../core/types.ts";
import { linkedinQuery } from "../core/boolean.ts";
import { asksToApply, wrongMailbox } from "../core/mailbox.ts";
import { offField } from "../core/field.ts";
import { homeOf, placeOf, reachOf, type Home } from "../core/places.ts";
import { formIn, SMALL, tagsFrom } from "../core/tags.ts";
import { pool } from "./pool.ts";

/**
 * Job sources. Each one reads a public listing the way a visitor would, at a polite pace, and
 * hands back plain text. Postings that name an email address to apply to are the prize: those can
 * be answered straight from Gmail.
 */

export interface Found {
  source: JobSource;
  externalId: string;
  title: string;
  company: string;
  location: string;
  remote: boolean;
  url: string;
  description: string;
  postedAt: number | null;
  salary: string | null;
  /** Set by sources that already know the address, like hiring posts. */
  emails?: string[];
  /** Hiring posts only: who wrote it, and how it says to apply. */
  poster?: Poster;
  how?: string | null;
  /** What the board itself says about the company, which beats what the text gives away. */
  tags?: Partial<JobTags>;
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0";
const DAY_MS = 86_400_000;
const pause = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms + Math.random() * ms));

async function get(url: string, accept = "text/html"): Promise<string> {
  const response = await fetch(url, {
    headers: { "user-agent": UA, accept, "accept-language": "en-US,en;q=0.9" },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.text();
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d|ul|ol|tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code: string) => {
      if (code.startsWith("#x")) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
      if (code.startsWith("#")) return String.fromCodePoint(Number(code.slice(1)));
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

const SKIP_EMAIL =
  /(noreply|no-reply|donotreply|example\.|sentry|wixpress|\.png$|\.jpg$|\.gif$|\.webp$|@2x|privacy@|abuse@|support@|legal@|press@|security@)/i;

/**
 * Top-level domains a hiring address actually uses. Any two-letter country code passes too. This
 * keeps out text that only looks like an address, such as "differentiator@application.openai".
 */
const TLDS = new Set(
  "com net org io ai co dev app tech jobs careers info biz xyz me inc team work company agency studio systems software cloud digital health finance capital ventures labs network email global group solutions services tools engineering consulting energy media world one today life live online site store shop pro".split(
    " ",
  ),
);
const realDomain = (email: string) => {
  const tld = email.split(".").pop() ?? "";
  return tld.length === 2 || TLDS.has(tld);
};

/** The addresses in a text, without the ones for something other than hiring. */
export const applyEmails = (text: string) =>
  extractEmails(text).filter((email) => !wrongMailbox(email, text));

/** Sentences and lines. The boards lose line breaks, so "at scale.We build" is two as well. */
const SENTENCES = /\n+|(?<=[.!?])\s+|(?<=[\p{Ll}\d)][.!?])(?=\p{Lu}\p{Ll})/u;

/**
 * The addresses a posting asks applications to be sent to, each with the words that ask. One that
 * is only mentioned does not count: most postings with an address are applied to on a website.
 */
export function askedEmails(text: string): { email: string; said: string }[] {
  const asked = new Map<string, string>();
  let heading = "";
  for (const sentence of spelledOut(text).split(SENTENCES)) {
    for (const email of extractEmails(sentence)) {
      if (asked.has(email) || wrongMailbox(email, text)) continue;
      const at = sentence.toLowerCase().indexOf(email);
      const before = sentence.slice(Math.max(0, at - 200), at);
      const after = sentence.slice(at + email.length, at + email.length + 80);
      if (asksToApply(email, before, after, heading)) asked.set(email, `${before}${email}${after}`);
    }
    if (sentence.trim()) heading = sentence.trim();
  }
  return [...asked].map(([email, said]) => ({ email, said }));
}

/** Where an opening is applied to by email. Hiring posts come with theirs already read. */
export const emailsOf = (found: Pick<Found, "emails" | "description">) =>
  found.emails?.length ? found.emails : askedEmails(found.description).map(({ email }) => email);

/** "jobs [at] acme [dot] com" as the address it stands for. */
const spelledOut = (text: string) =>
  text.replace(
    /([A-Za-z0-9._%+-]+)\s*(\[at\]|\(at\)|\{at\}|<at>|\sat\s|\s@\s)\s*([A-Za-z0-9-]+(?:\s*(?:\[dot\]|\(dot\)|\{dot\}|\sdot\s|\.)\s*[A-Za-z0-9-]+)+)/gi,
    (whole, local: string, at: string, host: string) => {
      // "More at acme.com" is no address. After a plain "at", the dot is spelled out too.
      if (/^\s*at\s*$/i.test(at) && !/[[({]dot[\])}]|\sdot\s/i.test(host)) return whole;
      const domain = host.replace(/\s*(?:\[dot\]|\(dot\)|\{dot\}|\sdot\s)\s*/gi, ".");
      return `${local}@${domain.replace(/\s+/g, "")}`;
    },
  );

/** Finds addresses, including the "jobs [at] acme [dot] com" kind people write to dodge bots. */
export function extractEmails(posting: string): string[] {
  // Sentences that lost the space between them: "write to ana@acme.com.We are", "at scale.We are".
  const text = posting
    .replace(/(?<=(?:^|\s)[\p{Ll}\d][\w.@+-]*)\.(?=\p{Lu}\p{Ll})/gu, ". ")
    .replace(/(?<=@[\w-]+(?:\.[a-z]{2,})+)\.(?=\p{Lu})/gu, ". ");
  const found = new Set<string>();
  const add = (value: string) => {
    const email = value.toLowerCase().replace(/[.,;:)\]]+$/, "");
    if (
      /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) &&
      !SKIP_EMAIL.test(email) &&
      realDomain(email)
    )
      found.add(email);
  };
  for (const match of spelledOut(text).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g))
    add(match[0]);
  return [...found];
}

/** Text inside every element matching a class, through Bun's streaming HTML parser. */
async function textOf(html: string, selector: string): Promise<string[]> {
  const parts: string[] = [];
  let current: string[] | null = null;
  const rewriter = new HTMLRewriter().on(selector, {
    element(element) {
      current = [];
      parts.push("");
      element.onEndTag(() => {
        parts[parts.length - 1] = current?.join("") ?? "";
        current = null;
      });
    },
    text(chunk) {
      current?.push(chunk.text);
    },
  });
  await rewriter.transform(new Response(html)).text();
  return parts;
}

// LinkedIn's public job search, the pages you see when signed out. When Herald's Firefox is signed
// in, it asks for the same pages from there, which LinkedIn answers without the visitor limit.
//
// Keywords take LinkedIn's Boolean syntax (verified against its help page and the search itself):
// AND, OR and NOT in capitals, "quotes" for exact phrases, (parentheses) to group. Without
// parentheses NOT binds first, then AND, then OR. No wildcards; + and - are not supported.
// Results come 10 a page, newest first with sortBy=DD, and f_TPR limits them to the last N seconds.
// LinkedIn answers a visitor about ten times a minute and replies 429 past that, so the crawl is
// paced, backs off when told to, and stops when its time budget runs out.

/** Asks for one address. Null when nothing came back. */
export type Read = (url: string) => Promise<{ status: number; text: string } | null>;

const asVisitor: Read = async (url) => {
  const response = await fetch(url, {
    headers: { "user-agent": UA, accept: "text/html", "accept-language": "en-US,en;q=0.9" },
    signal: AbortSignal.timeout(25_000),
  }).catch(() => null);
  return response && { status: response.status, text: await response.text().catch(() => "") };
};

/**
 * Asks for several addresses at once, with one pace for all of them. LinkedIn telling one of them
 * to slow down slows them all for the rest of the scan.
 */
export class Paced {
  private free = 0;
  private slower = 1;
  /** How many may wait for an answer at the same time. */
  readonly lanes: number;
  constructor(
    private readonly deadline: number,
    private readonly read: Read = asVisitor,
    private readonly gap = read === asVisitor ? 2600 : 600,
    private readonly backoff = 12_000,
  ) {
    this.lanes = read === asVisitor ? 1 : 3;
  }

  get out() {
    return Date.now() > this.deadline;
  }

  async get(url: string): Promise<string | null> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const at = Math.max(Date.now(), this.free);
      if (at > this.deadline) return null;
      this.free = at + this.gap * this.slower * (1 + Math.random() * 0.6);
      await Bun.sleep(at - Date.now());
      const response = await this.read(url);
      if (response?.status === 200) return response.text;
      if (response && response.status !== 429 && response.status < 500) return null;
      this.slower = Math.min(4, this.slower * 1.5);
      this.free = Math.max(this.free, Date.now() + this.backoff * attempt);
    }
    return null;
  }
}

export interface Card {
  id: string;
  title: string;
  company: string;
  location: string;
  date: number | null;
}

function parseCards(html: string): Card[] {
  const cards: Card[] = [];
  for (const block of html.split(/<li[\s>]/).slice(1)) {
    const id = block.match(/urn:li:jobPosting:(\d+)/)?.[1];
    if (!id) continue;
    const date = block.match(/datetime="([\d-]+)"/)?.[1];
    cards.push({
      id,
      title: htmlToText(block.match(/base-search-card__title[^>]*>([\s\S]*?)<\/h3>/)?.[1] ?? ""),
      company: htmlToText(
        block.match(/base-search-card__subtitle[^>]*>([\s\S]*?)<\/h4>/)?.[1] ?? "",
      ),
      location: htmlToText(
        block.match(/job-search-card__location[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "",
      ),
      date: date ? Date.parse(date) : null,
    });
  }
  return cards;
}

/** Pages of ten to go through per search. */
const MOST_PAGES = 15;
/** Elsewhere, almost everything is remote inside another country, so a short look is enough. */
const MOST_PAGES_AWAY = 2;
/** Postings opened in full per scan. */
const MOST_READ = 90;

/** Searches that find companies hiring their first engineers. */
const STARTUP_SEARCH =
  '"founding engineer" OR "founding software engineer" OR "founding ai engineer" OR "first engineer" OR "engenheiro fundador"';
/** LinkedIn has no size filter for visitors; small companies say so in these words. */
const SMALL_SEARCH =
  '("small team" OR "early stage" OR "seed stage" OR "series a" OR startup) AND (engineer OR developer OR engenheiro OR desenvolvedor) AND (senior OR sênior OR staff OR lead)';

/** Every LinkedIn search of a scan: yours, then the ones the startup and small company steps add. */
export function linkedinSearches({ jobs }: Settings): string[] {
  const written = jobs.searches.map((search) => search.trim()).filter(Boolean);
  const own = (written.length ? written : jobs.queries).map(linkedinQuery);
  return [
    ...own,
    ...(jobs.startups ? [STARTUP_SEARCH] : []),
    ...(jobs.small ? [SMALL_SEARCH] : []),
  ];
}

/** How far a LinkedIn scan is, to go on from there after a restart. */
export interface ListingProgress {
  cards: Card[];
  open: {
    keywords: string;
    location: string;
    away: boolean;
    page: number;
    done: boolean;
    empty: number;
  }[];
  /** Postings read in full, by id. */
  full: Record<string, string>;
  /** Milliseconds of the time budget used. */
  spent: number;
}

export interface LinkedinOptions {
  /** Ask through the signed-in browser instead of as a visitor. */
  read?: Read;
  minutes?: number;
  from?: ListingProgress;
  /** Called after every answer. */
  save?: (progress: () => ListingProgress) => void;
  /** The CV, to pass over jobs built on something it does not mention. */
  cv?: string;
}

export interface LinkedinResult {
  jobs: Found[];
  /** Everything there was in the window was looked at, so the next scan can start from here. */
  complete: boolean;
}

/** Plain role words like "Senior Backend Engineer" become "senior AND backend AND engineer". */
export async function linkedin(
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
  report: (part: number, step: string) => void = () => {},
  options: LinkedinOptions = {},
): Promise<LinkedinResult> {
  const { locations, remoteOnly } = settings.jobs;
  const minutes = options.minutes ?? settings.jobs.linkedinMinutes;
  if (minutes <= 0) return { jobs: [], complete: false };
  const { from } = options;
  const home = homeOf(settings.profile.contact.location);
  const started = Date.now() - (from?.spent ?? 0);
  const budget = minutes * 60_000;
  const http = new Paced(started + budget, options.read);
  const places = locations.length ? locations : ["Worldwide"];
  const cards = new Map((from?.cards ?? []).map((card) => [card.id, card]));
  const full: Record<string, string> = { ...from?.full };
  const terms = linkedinSearches(settings);
  const open =
    from?.open ??
    terms.flatMap((keywords) =>
      places.map((location) => ({
        keywords,
        location,
        // Where you live comes first: that is where the jobs you can take are listed.
        away: home !== null && placeOf(location, home) !== "home",
        page: 0,
        done: false,
        empty: 0,
      })),
    );
  const save = () =>
    options.save?.(() => ({
      cards: [...cards.values()],
      open,
      full,
      spent: Date.now() - started,
    }));

  // The listing gets half the time at most; the rest reads the postings themselves.
  const listingEnds = started + budget * 0.5;
  const busy = new Set<(typeof open)[number]>();
  /** Page by page across every search, so a short budget covers them all. */
  const nextSearch = () =>
    open
      .filter((item) => !item.done && !busy.has(item))
      .sort((a, b) => a.page + (a.away ? 3 : 0) - (b.page + (b.away ? 3 : 0)))[0];
  let failed = false;
  const list = async () => {
    for (let item = nextSearch(); item; item = nextSearch()) {
      if (Date.now() > listingEnds) return;
      busy.add(item);
      report(
        Math.min(0.5, ((Date.now() - started) / budget) * 0.9),
        `Searching LinkedIn, ${cards.size} listings so far`,
      );
      const params = new URLSearchParams({
        keywords: item.keywords,
        location: item.location,
        f_TPR: `r${Math.ceil(maxAgeDays * 86_400)}`,
        sortBy: "DD",
        start: String(item.page * 10),
      });
      if (remoteOnly) params.set("f_WT", "2");
      const html = await http.get(
        `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params}`,
      );
      const found = html ? parseCards(html) : [];
      // Newest first, so pages of jobs seen by earlier scans mean the new ones are over.
      const fresh = found.filter(
        (card) => !cards.has(card.id) && !known.has(`linkedin:${card.id}`),
      );
      for (const card of found) if (!cards.has(card.id)) cards.set(card.id, card);
      if (html === null) failed = true;
      item.empty = fresh.length ? 0 : item.empty + 1;
      item.page += 1;
      if (
        (html !== null && !found.length) ||
        item.empty >= 2 ||
        item.page >= (item.away ? MOST_PAGES_AWAY : MOST_PAGES)
      )
        item.done = true;
      busy.delete(item);
      save();
    }
  };
  await Promise.all(Array.from({ length: http.lanes }, list));

  const queue = [...cards.values()]
    .filter((card) => !known.has(`linkedin:${card.id}`))
    .sort((a, b) => titleRank(b.title, settings) - titleRank(a.title, settings));
  const found = (card: Card, description: string): Found => ({
    source: "linkedin",
    externalId: card.id,
    title: card.title,
    company: card.company,
    location: card.location,
    remote: remoteOnly || /remote|remoto/i.test(card.location),
    url: `https://www.linkedin.com/jobs/view/${card.id}/`,
    description,
    postedAt: card.date,
    salary: null,
  });
  // The title and the place already rule most of them out. Those are not opened, only remembered.
  const { ruledOut, worth } = Object.groupBy(queue, (card) =>
    whyNot(found(card, ""), settings, home, options.cv ?? "") ? "ruledOut" : "worth",
  ) as { ruledOut?: Card[]; worth?: Card[] };
  const result = (ruledOut ?? []).map((card) => found(card, ""));
  const opening = (worth ?? []).slice(0, MOST_READ);
  let read = 0;
  await pool(opening, http.lanes, async (card, index) => {
    report(
      0.5 + 0.5 * (index / opening.length),
      `Reading LinkedIn postings, ${index + 1} of ${opening.length}`,
    );
    if (!full[card.id] && !http.out) {
      const html = await http.get(
        `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${card.id}`,
      );
      const text = htmlToText((await textOf(html ?? "", ".show-more-less-html__markup"))[0] ?? "");
      if (text) full[card.id] = text;
      save();
    }
    const description = full[card.id];
    // Not opened in time: left alone, and the next scan finds it again.
    if (!description) return;
    read += 1;
    result.push(found(card, description));
  });
  const left = (worth?.length ?? 0) - read;
  console.log(
    `[herald] LinkedIn: ${cards.size} listings from ${terms.length} searches, ${ruledOut?.length ?? 0} ruled out by title or place, read ${read} of ${worth?.length ?? 0} in ${Math.round((Date.now() - started) / 1000)} s`,
  );
  return {
    jobs: result,
    complete: !failed && left === 0 && open.every((item) => item.done),
  };
}

// Y Combinator: startups with their team size, batch and the equity they offer. Their own job
// pages say it all; the list of companies hiring now comes from a public copy of the directory.

const YC = "https://www.ycombinator.com";
const YC_DIRECTORY = "https://yc-oss.github.io/api/companies/hiring.json";
/** Companies looked at per scan. YC starts refusing after about sixty quick pages. */
const YC_COMPANIES = 24;
const YC_POSTINGS = 16;

interface YcJob {
  id: number;
  title: string;
  url: string;
  location: string;
  role?: string;
  salaryRange?: string;
  equityRange?: string;
  companyName: string;
  companyBatchName?: string;
  createdAt?: string;
  lastActive?: string | null;
  description?: string;
}

interface YcCompany {
  slug: string;
  name: string;
  team_size: number | null;
  regions: string[];
  launched_at: number;
}

/** "3 months", "about 18 hours", "over 2 years" as milliseconds. */
export function ageOf(text: string | null | undefined): number | null {
  const [, count, unit] =
    text?.match(/(\d+|an?|half an)\s+(minute|hour|day|week|month|year)/i) ?? [];
  if (!unit) return null;
  const each = { minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 };
  return (Number(count) || 1) * each[unit.toLowerCase() as keyof typeof each] * DAY_MS;
}

const COUNTRY = new Intl.DisplayNames(["en"], { type: "region" });

/** "Warsaw, Masovian Voivodeship, PL" with the country in full. "Seattle, WA" is a state. */
function withCountry(place: string): string {
  const parts = place.trim().split(/,\s*/);
  const code = parts.at(-1) ?? "";
  if (parts.length === 2 || !/^[A-Z]{2}$/.test(code)) return place.trim();
  return [...parts.slice(0, -1), COUNTRY.of(code) ?? code].join(", ");
}

/**
 * Where a YC job can be done. YC writes "San Francisco, CA, US / Remote" when it is remote for
 * anyone and "San Francisco, CA, US / Remote (US)" when it is only inside the US, so in the first
 * one the offices say nothing about where you have to live.
 */
export function ycPlace(text: string): { location: string; offices: string; remote: boolean } {
  const places = [
    ...new Set(
      text.split(" / ").map((place) => {
        const inside = place.match(/^\s*Remote \((.*)\)\s*$/)?.[1];
        return inside
          ? `Remote (${inside.split(";").map(withCountry).join("; ")})`
          : withCountry(place);
      }),
    ),
  ];
  const remote = places.some((place) => place.startsWith("Remote"));
  return places.includes("Remote")
    ? {
        location: "Remote",
        offices: places.filter((place) => !place.startsWith("Remote")).join(" / "),
        remote,
      }
    : { location: places.join(" / "), offices: "", remote };
}

/** The data a YC page is built from. */
async function ycPage<T>(path: string): Promise<T> {
  const html = await get(`${YC}${path}`);
  const data = html.match(/data-page="([^"]+)"/)?.[1];
  if (!data) throw new Error("www.ycombinator.com changed its pages");
  return (JSON.parse(htmlToText(data)) as { props: T }).props;
}

/**
 * The startup step reads YC's lists of engineering jobs and its newest companies; the small
 * company step reads the ones with up to fifty people. A different handful of companies every
 * day, so all of them come round.
 */
export async function yc(
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
): Promise<Found[]> {
  const { startups, small } = settings.jobs;
  if (!startups && !small) return [];
  const home = homeOf(settings.profile.contact.location);
  const listed = new Map<number, YcJob>();
  let refused = false;
  const collect = async (path: string) => {
    if (refused) return;
    const props = await ycPage<{ jobPostings?: YcJob[] }>(path).catch((error: unknown) => {
      if (String(error).endsWith(" 429")) refused = true;
      else throw error;
    });
    for (const job of props?.jobPostings ?? []) listed.set(job.id, job);
  };
  if (startups)
    await pool(["/jobs/role/software-engineer/remote", "/jobs/role/software-engineer"], 2, collect);
  const directory = JSON.parse(await get(YC_DIRECTORY, "application/json")) as YcCompany[];
  const companies = directory
    .filter((company) =>
      company.regions.some(
        (region) =>
          region === "Fully Remote" || (home !== null && placeOf(region, home) === "home"),
      ),
    )
    .filter((company) => startups || (company.team_size ?? Infinity) <= SMALL)
    .sort((a, b) => b.launched_at - a.launched_at);
  const day = Math.floor(Date.now() / DAY_MS);
  // The newest ones every time, then the others by turns.
  const newest = startups ? companies.slice(0, YC_COMPANIES / 3) : [];
  const others = companies.slice(newest.length);
  const turn = YC_COMPANIES - newest.length;
  const from = others.length ? (day * turn) % others.length : 0;
  const chosen = [...newest, ...others.slice(from), ...others.slice(0, from)].slice(
    0,
    YC_COMPANIES,
  );
  await pool(chosen, 3, async (company) => {
    // A company that took its page down is no reason to lose the others.
    await collect(`/companies/${company.slug}/jobs`).catch(() => {});
    await pause(250);
  });

  const worth = [...listed.values()]
    .map((job): { job: YcJob; found: Found; age: number } => {
      // YC keeps openings up for years; what counts is when the company last worked on it.
      const age = Math.min(ageOf(job.lastActive) ?? Infinity, ageOf(job.createdAt) ?? Infinity);
      const { location, remote } = ycPlace(job.location);
      return {
        job,
        age,
        found: {
          source: "yc",
          externalId: String(job.id),
          title: job.title,
          company: job.companyName,
          location,
          remote,
          url: new URL(job.url, YC).href,
          description: "",
          postedAt: Number.isFinite(age) ? Date.now() - age : null,
          salary: job.salaryRange || null,
        },
      };
    })
    .filter(({ found, age }) => !known.has(`yc:${found.externalId}`) && age <= maxAgeDays * DAY_MS)
    .filter(({ found }) => relevance(found, settings) > 0 && !whyNot(found, settings, home, ""))
    .slice(0, YC_POSTINGS);
  const opened = await pool(worth, 3, async ({ found }) => {
    if (refused) return null;
    const props = await ycPage<{
      job: YcJob;
      company: {
        team_size?: number | string | null;
        one_liner?: string;
        long_description?: string;
      };
    }>(new URL(found.url).pathname).catch((error: unknown) => {
      if (String(error).endsWith(" 429")) refused = true;
      return null;
    });
    await pause(250);
    if (!props) return null;
    const { job, company } = props;
    const equity = job.equityRange?.trim() || null;
    const { offices } = ycPlace(job.location);
    return {
      ...found,
      description: [
        `${job.companyName} (YC ${job.companyBatchName ?? ""}). ${company.long_description || company.one_liner || ""}`.trim(),
        [
          job.salaryRange && `Salary: ${job.salaryRange}`,
          equity && `Equity: ${equity}`,
          offices && `Offices: ${offices}`,
        ]
          .filter(Boolean)
          .join("\n"),
        job.description ?? "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      tags: {
        startup: true,
        people: Number(company.team_size) || null,
        batch: job.companyBatchName || null,
        ...(equity ? { equity: true, equityText: equity } : {}),
        by: "site",
      },
    } satisfies Found;
  });
  return opened.filter((item) => item !== null);
}

// Hacker News "Who is hiring?": the monthly thread, where many posts say "email us".

async function hackerNews(known: Set<string>): Promise<Found[]> {
  const search = JSON.parse(
    await get(
      "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=6",
      "application/json",
    ),
  ) as { hits: { objectID: string; title: string }[] };
  const story = search.hits.find((hit) => /who is hiring/i.test(hit.title));
  if (!story) return [];
  const item = JSON.parse(
    await get(`https://hn.algolia.com/api/v1/items/${story.objectID}`, "application/json"),
  ) as {
    children: { id: number; text: string | null; created_at_i: number }[];
  };
  const found: Found[] = [];
  for (const comment of item.children) {
    if (!comment.text || known.has(`hn:${comment.id}`)) continue;
    const text = htmlToText(comment.text.replace(/<p>/g, "\n<p>"));
    const head = text.split("\n")[0] ?? "";
    const parts = head
      .split("|")
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length < 2) continue;
    const role =
      parts.find((part) =>
        /engineer|developer|scientist|architect|lead|cto|founding|staff|sre|devops|ml|ai/i.test(
          part,
        ),
      ) ??
      parts[1] ??
      "";
    const place =
      parts.find((part) =>
        /remote|onsite|on-site|hybrid|[A-Z][a-z]+,\s*[A-Z]{2}|usa|europe|emea/i.test(part),
      ) ?? "";
    found.push({
      source: "hn",
      externalId: String(comment.id),
      title: role.slice(0, 140),
      company: (parts[0] ?? "")
        .replace(/\(?https?:\/\/\S*\)?/g, "")
        .replace(/\s{2,}/g, " ")
        .trim()
        .slice(0, 80),
      location: place.slice(0, 120),
      remote: /remote/i.test(head),
      url: `https://news.ycombinator.com/item?id=${comment.id}`,
      description: text,
      postedAt: comment.created_at_i * 1000,
      salary: head.match(/\$\s?\d[\d,.]*k?(?:\s*[-–]\s*\$?\s?\d[\d,.]*k?)?/i)?.[0] ?? null,
    });
  }
  return found;
}

async function remotive(settings: Settings, known: Set<string>): Promise<Found[]> {
  const found: Found[] = [];
  for (const query of settings.jobs.queries) {
    const data = JSON.parse(
      await get(
        `https://remotive.com/api/remote-jobs?category=software-dev&search=${encodeURIComponent(query)}&limit=50`,
        "application/json",
      ),
    ) as {
      jobs: {
        id: number;
        url: string;
        title: string;
        company_name: string;
        candidate_required_location: string;
        salary: string;
        description: string;
        publication_date: string;
      }[];
    };
    for (const job of data.jobs) {
      if (
        known.has(`remotive:${job.id}`) ||
        found.some((item) => item.externalId === String(job.id))
      )
        continue;
      found.push({
        source: "remotive",
        externalId: String(job.id),
        title: job.title,
        company: job.company_name,
        location: job.candidate_required_location || "Remote",
        remote: true,
        url: job.url,
        description: htmlToText(job.description),
        postedAt: Date.parse(job.publication_date) || null,
        salary: job.salary || null,
      });
    }
    await pause(600);
  }
  return found;
}

async function remoteOk(known: Set<string>): Promise<Found[]> {
  const data = JSON.parse(await get("https://remoteok.com/api", "application/json")) as Record<
    string,
    unknown
  >[];
  return data
    .slice(1)
    .filter((job) => job.id && !known.has(`remoteok:${job.id}`))
    .map((job) => ({
      source: "remoteok" as const,
      externalId: String(job.id),
      title: String(job.position ?? ""),
      company: String(job.company ?? ""),
      location: String(job.location || "Remote"),
      remote: true,
      url: String(job.url ?? `https://remoteok.com/remote-jobs/${job.id}`),
      description: htmlToText(String(job.description ?? "")),
      postedAt: Date.parse(String(job.date)) || null,
      salary:
        Number(job.salary_min) > 0
          ? `$${Math.round(Number(job.salary_min) / 1000)}k–$${Math.round(Number(job.salary_max) / 1000)}k`
          : null,
    }));
}

interface HimalayasJob {
  guid: string;
  title: string;
  companyName: string;
  applicationLink: string;
  description: string;
  pubDate: number | string;
  locationRestrictions: string[];
  minSalary: number | null;
  maxSalary: number | null;
  currency: string | null;
}

async function himalayas(
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
): Promise<Found[]> {
  const since = Date.now() - maxAgeDays * DAY_MS;
  const time = (job: HimalayasJob) =>
    typeof job.pubDate === "number"
      ? job.pubDate * (job.pubDate < 1e12 ? 1000 : 1)
      : Date.parse(job.pubDate) || 0;
  const found = new Map<string, Found>();
  const home = homeOf(settings.profile.contact.location);
  // Himalayas knows who may apply from where, so only jobs open to your country are asked for.
  const places = home ? [`&country=${home.code}`, "&worldwide=true"] : [""];
  const queries = [
    ...settings.jobs.queries,
    ...(settings.jobs.startups ? ["founding engineer"] : []),
  ];
  const asks = queries.flatMap((query) => places.map((place) => ({ query, place })));
  await pool(asks, 3, async ({ query, place }) => {
    for (let page = 1; page <= 5; page += 1) {
      const data = JSON.parse(
        await get(
          `https://himalayas.app/jobs/api/search?q=${encodeURIComponent(query)}&sort=recent&page=${page}${place}`,
          "application/json",
        ),
      ) as { jobs: HimalayasJob[] };
      for (const job of data.jobs) {
        if (known.has(`himalayas:${job.guid}`) || time(job) < since) continue;
        found.set(job.guid, {
          source: "himalayas",
          externalId: job.guid,
          title: job.title,
          company: job.companyName,
          location: job.locationRestrictions?.length
            ? job.locationRestrictions.join(", ")
            : "Anywhere",
          remote: true,
          url: job.applicationLink || job.guid,
          description: htmlToText(job.description ?? ""),
          postedAt: time(job) || null,
          salary: job.minSalary
            ? `${job.currency ?? ""} ${job.minSalary}–${job.maxSalary ?? ""}`.trim()
            : null,
        });
      }
      if (data.jobs.length < 20 || data.jobs.every((job) => time(job) < since)) break;
      await pause(400);
    }
  });
  return [...found.values()];
}

// Jobicy: remote jobs, newest first, paged with a cursor.

async function jobicy(known: Set<string>, maxAgeDays: number): Promise<Found[]> {
  const since = Date.now() - maxAgeDays * DAY_MS;
  const found: Found[] = [];
  let cursor = "";
  for (let page = 0; page < 4; page += 1) {
    const data = JSON.parse(
      await get(
        `https://jobicy.com/api/jobs?count=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
        "application/json",
      ),
    ) as {
      jobs: {
        id: number;
        url: string;
        jobTitle: string;
        companyName: string;
        jobGeo: string;
        jobDescription: string;
        pubDate: string;
        salaryMin?: number;
        salaryMax?: number;
        salaryCurrency?: string;
      }[];
      nextCursor?: string;
      hasMore?: boolean;
    };
    let old = 0;
    for (const job of data.jobs) {
      const at = Date.parse(job.pubDate) || 0;
      if (at && at < since) {
        old += 1;
        continue;
      }
      if (known.has(`jobicy:${job.id}`)) continue;
      found.push({
        source: "jobicy",
        externalId: String(job.id),
        title: htmlToText(job.jobTitle),
        company: job.companyName,
        location: job.jobGeo || "Remote",
        remote: true,
        url: job.url,
        description: htmlToText(job.jobDescription ?? ""),
        postedAt: at || null,
        salary: job.salaryMin
          ? `${job.salaryCurrency ?? ""} ${job.salaryMin}–${job.salaryMax ?? ""}`.trim()
          : null,
      });
    }
    if (!data.hasMore || !data.nextCursor || old === data.jobs.length) break;
    cursor = data.nextCursor;
    await pause(500);
  }
  return found;
}

// We Work Remotely: one RSS feed per category.

const WWR = [
  "remote-back-end-programming-jobs",
  "remote-full-stack-programming-jobs",
  "remote-devops-sysadmin-jobs",
];

async function weWorkRemotely(known: Set<string>, maxAgeDays: number): Promise<Found[]> {
  const since = Date.now() - maxAgeDays * DAY_MS;
  const found: Found[] = [];
  for (const category of WWR) {
    const xml = await get(
      `https://weworkremotely.com/categories/${category}.rss`,
      "application/rss+xml",
    );
    for (const item of xml.split("<item>").slice(1)) {
      const field = (tag: string) =>
        htmlToText(
          (item.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? "").replace(
            /^<!\[CDATA\[|\]\]>$/g,
            "",
          ),
        );
      const link = field("link") || field("guid");
      const at = Date.parse(field("pubDate")) || 0;
      if (!link || (at && at < since)) continue;
      const id = link.replace(/^https?:\/\/[^/]+/, "");
      if (known.has(`weworkremotely:${id}`) || found.some((job) => job.externalId === id)) continue;
      const [company, ...role] = field("title").split(":");
      found.push({
        source: "weworkremotely",
        externalId: id,
        title: role.join(":").trim() || field("title"),
        company: (company ?? "").trim(),
        location: field("region") || "Remote",
        remote: true,
        url: link,
        description: htmlToText(htmlToText(field("description"))),
        postedAt: at || null,
        salary: null,
      });
    }
    await pause(400);
  }
  return found;
}

// Working Nomads: the latest remote jobs as one list.

async function workingNomads(known: Set<string>, maxAgeDays: number): Promise<Found[]> {
  const since = Date.now() - maxAgeDays * DAY_MS;
  const data = JSON.parse(
    await get("https://www.workingnomads.com/api/exposed_jobs/", "application/json"),
  ) as {
    url: string;
    title: string;
    description: string;
    company_name: string;
    category_name: string;
    location: string;
    pub_date: string;
  }[];
  return data
    .filter((job) =>
      /development|engineer|data|devops|ai/i.test(`${job.category_name} ${job.title}`),
    )
    .filter((job) => (Date.parse(job.pub_date) || Date.now()) >= since)
    .map((job) => ({
      source: "workingnomads" as const,
      externalId: job.url.match(/\/(\d+)\/?$/)?.[1] ?? job.url,
      title: job.title,
      company: job.company_name,
      location: job.location || "Remote",
      remote: true,
      url: job.url,
      description: htmlToText(job.description),
      postedAt: Date.parse(job.pub_date) || null,
      salary: null,
    }))
    .filter((job) => !known.has(`workingnomads:${job.externalId}`));
}

// Get on Board: tech jobs across Latin America, many remote and open to Brazil.

async function getOnBoard(
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
): Promise<Found[]> {
  const since = Date.now() - maxAgeDays * DAY_MS;
  const found = new Map<string, Found>();
  for (const query of settings.jobs.queries) {
    const data = JSON.parse(
      await get(
        `https://www.getonbrd.com/api/v0/search/jobs?query=${encodeURIComponent(query)}&per_page=60&expand=${encodeURIComponent('["company"]')}`,
        "application/json",
      ),
    ) as {
      data: {
        id: string;
        attributes: {
          title: string;
          description: string;
          functions: string;
          desirable: string;
          remote: boolean;
          countries: string[];
          published_at: number;
          min_salary: number | null;
          max_salary: number | null;
          company?: { data?: { attributes?: { name?: string } } };
        };
        links?: { public_url?: string };
      }[];
    };
    for (const job of data.data) {
      const a = job.attributes;
      const at = a.published_at ? a.published_at * 1000 : 0;
      if (known.has(`getonbrd:${job.id}`) || (at && at < since)) continue;
      found.set(job.id, {
        source: "getonbrd",
        externalId: job.id,
        title: a.title,
        company: a.company?.data?.attributes?.name ?? "",
        location: a.countries?.join(", ") || (a.remote ? "Remote" : ""),
        remote: a.remote,
        url: job.links?.public_url ?? `https://www.getonbrd.com/jobs/${job.id}`,
        description: htmlToText(
          [a.description, a.functions, a.desirable].filter(Boolean).join("\n"),
        ),
        postedAt: at || null,
        salary: a.min_salary ? `USD ${a.min_salary}–${a.max_salary ?? ""}/month` : null,
      });
    }
    await pause(500);
  }
  return [...found.values()];
}

async function arbeitnow(known: Set<string>): Promise<Found[]> {
  const data = JSON.parse(
    await get("https://www.arbeitnow.com/api/job-board-api", "application/json"),
  ) as {
    data: {
      slug: string;
      company_name: string;
      title: string;
      description: string;
      remote: boolean;
      url: string;
      location: string;
      created_at: number;
    }[];
  };
  return data.data
    .filter((job) => job.remote && !known.has(`arbeitnow:${job.slug}`))
    .map((job) => ({
      source: "arbeitnow" as const,
      externalId: job.slug,
      title: job.title,
      company: job.company_name,
      location: job.location || "Remote",
      remote: job.remote,
      url: job.url,
      description: htmlToText(job.description),
      postedAt: job.created_at * 1000,
      salary: null,
    }));
}

/** maxAgeDays: only postings from the last this many days. */
export type Fetcher = (
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
) => Promise<Found[]>;

/** The boards. LinkedIn, its jobs and its hiring posts, is read apart, through the browser. */
export const FETCHERS: Partial<Record<Exclude<JobSource, "added">, Fetcher>> = {
  hn: (_settings, known) => hackerNews(known),
  remotive: (settings, known) => remotive(settings, known),
  remoteok: (_settings, known) => remoteOk(known),
  himalayas,
  jobicy: (_settings, known, days) => jobicy(known, days),
  weworkremotely: (_settings, known, days) => weWorkRemotely(known, days),
  workingnomads: (_settings, known, days) => workingNomads(known, days),
  getonbrd: getOnBoard,
  arbeitnow: (_settings, known) => arbeitnow(known),
  yc,
};

export const TECH =
  /\b(ai|ml|llm|llms|genai|machine learning|inference|vllm|rag|agents?|mcp|python|typescript|node|bun|backend|back-end|full[- ]?stack|platform|infrastructure|distributed|kubernetes|evals?|evaluation|data)\b/gi;

/** Titles of software roles; anything else (sales, recruiting, design) is skipped early. */
export const ROLE =
  /engineer|engenheir|\beng\b|developer|desenvolv|programador|architect|arquitet|\btech(nical)? lead|\bfounding\b|\bcto\b|scientist|cientista|\bsre\b|devops|\bswe\b|\bfde\b|programmer|full[- ]?stack|back[- ]?end|member of technical staff|\b(ml|ai|ia)\b/i;

function titleRank(title: string, settings: Settings): number {
  const lower = title.toLowerCase();
  let score = (lower.match(TECH) ?? []).length * 2;
  for (const query of settings.jobs.queries)
    for (const word of query.toLowerCase().split(/\s+/))
      if (word.length > 2 && lower.includes(word)) score += 3;
  if (/senior|sênior|sr\b|staff|lead|principal|founding/i.test(title)) score += 4;
  return score;
}

/**
 * A cheap first pass before Claude reads anything: software roles that touch your stack, without
 * the words you excluded. Roughly orders them, so the best go to scoring first.
 */
export function relevance(found: Found, settings: Settings): number {
  const title = found.title.toLowerCase();
  const text = `${found.title}\n${found.description.slice(0, 4000)}`.toLowerCase();
  if (
    settings.jobs.exclude.some((word) => word.trim() && title.includes(word.trim().toLowerCase()))
  )
    return 0;
  if (!ROLE.test(found.title)) return 0;
  if (settings.jobs.remoteOnly && !found.remote && !/remote/i.test(text)) return 0;
  let score = Math.min(10, (text.match(TECH) ?? []).length);
  for (const query of settings.jobs.queries) {
    for (const word of query.toLowerCase().split(/\s+/))
      if (word.length > 2 && title.includes(word)) score += 3;
  }
  if (/senior|staff|lead|principal|founding/i.test(found.title)) score += 4;
  if (emailsOf(found).length) score += 6;
  return score;
}

/**
 * Why Claude need not read this one, or null when it should: it cannot be done from where you
 * live, or it is another line of work. Most of what the boards return falls here.
 */
export function whyNot(
  found: Pick<Found, "title" | "location" | "description" | "source">,
  { jobs }: Settings,
  home: Home | null,
  cv: string,
): string | null {
  const wanted = [...jobs.queries, ...(found.source === "linkedin" ? jobs.searches : [])].join(" ");
  if (reachOf(found, home, jobs.remoteOnly) === "no")
    return found.location ? `Not open to where you live: ${found.location}` : "Not open to where you live"; // prettier-ignore
  return offField(found.title, wanted, cv);
}

export function toJob(found: Found): Job {
  return {
    id: `${found.source}:${found.externalId}`,
    source: found.source,
    title: found.title || "Untitled role",
    company: found.company || "Unknown company",
    location: found.location,
    remote: found.remote,
    url: found.url,
    excerpt: found.description.slice(0, 600),
    emails: emailsOf(found),
    salary: found.salary,
    postedAt: found.postedAt,
    foundAt: Date.now(),
    score: null,
    fit: null,
    lang: /\b(vaga|remoto|desenvolvedor|engenheiro|experiência)\b/i.test(found.description)
      ? "pt"
      : "en",
    status: "new",
    email: null,
    message: null,
    poster: found.poster ?? null,
    how: found.how ?? null,
    tags: { ...tagsFrom(found), ...found.tags },
    form: formIn(`${found.how ?? ""}\n${found.description}`),
    flags: [],
    sentAt: null,
    error: null,
  };
}
