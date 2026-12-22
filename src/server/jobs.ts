import type { Job, JobSource, Poster, Settings } from "../core/types.ts";
import { linkedinQuery } from "../core/boolean.ts";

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

/** Finds addresses, including the "jobs [at] acme [dot] com" kind people write to dodge bots. */
export function extractEmails(text: string): string[] {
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
  for (const match of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g))
    add(match[0]);
  const obfuscated =
    /([A-Za-z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\{at\}|<at>|\sat\s|\s@\s)\s*([A-Za-z0-9-]+(?:\s*(?:\[dot\]|\(dot\)|\{dot\}|\sdot\s|\.)\s*[A-Za-z0-9-]+)+)/gi;
  for (const match of text.matchAll(obfuscated)) {
    const domain = (match[2] ?? "")
      .replace(/\s*(?:\[dot\]|\(dot\)|\{dot\}|\sdot\s)\s*/gi, ".")
      .replace(/\s+/g, "");
    add(`${match[1]}@${domain}`);
  }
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

class Paced {
  private last = 0;
  constructor(
    private readonly deadline: number,
    private readonly read: Read = asVisitor,
    private readonly gap = read === asVisitor ? 2600 : 1500,
  ) {}

  get out() {
    return Date.now() > this.deadline;
  }

  async get(url: string): Promise<string | null> {
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      if (this.out) return null;
      const wait = this.last + this.gap + Math.random() * 900 - Date.now();
      if (wait > 0) await Bun.sleep(wait);
      this.last = Date.now();
      const response = await this.read(url);
      if (response?.status === 200) return response.text;
      if (response && response.status !== 429 && response.status < 500) return null;
      await Bun.sleep(Math.max(0, Math.min(this.deadline - Date.now(), 15_000 * attempt)));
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

/** Pages of ten to go through per search. LinkedIn stops listing somewhere before 500. */
const MOST_PAGES = 40;
/** Postings opened in full per scan. More than Claude scores, so none is opened for nothing. */
const MOST_READ = 150;

/** How far a LinkedIn scan is, to go on from there after a restart. */
export interface ListingProgress {
  cards: Card[];
  open: { keywords: string; location: string; page: number; done: boolean; empty: number }[];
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
}

/** Plain role words like "Senior Backend Engineer" become "senior AND backend AND engineer". */
export async function linkedin(
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
  report: (part: number, step: string) => void = () => {},
  options: LinkedinOptions = {},
): Promise<Found[]> {
  const { searches, queries, locations, remoteOnly } = settings.jobs;
  const minutes = options.minutes ?? settings.jobs.linkedinMinutes;
  if (minutes <= 0) return [];
  const { from } = options;
  const started = Date.now() - (from?.spent ?? 0);
  const budget = minutes * 60_000;
  const http = new Paced(started + budget, options.read);
  const written = searches.map((search) => search.trim()).filter(Boolean);
  const terms = (written.length ? written : queries).map(linkedinQuery);
  const places = locations.length ? locations : ["Worldwide"];
  const cards = new Map((from?.cards ?? []).map((card) => [card.id, card]));
  const full: Record<string, string> = { ...from?.full };
  // Page by page across every search, so a short budget still covers them all.
  const open =
    from?.open ??
    terms.flatMap((keywords) =>
      places.map((location) => ({ keywords, location, page: 0, done: false, empty: 0 })),
    );
  const save = () =>
    options.save?.(() => ({
      cards: [...cards.values()],
      open,
      full,
      spent: Date.now() - started,
    }));
  // The listing gets a bit over half the time; the rest reads the postings themselves.
  const listing = () => Date.now() - started <= budget * 0.55;
  while (listing() && open.some((item) => !item.done)) {
    for (const item of open) {
      if (item.done) continue;
      if (!listing()) break;
      report(
        ((Date.now() - started) / (budget * 0.55)) * 0.55,
        `Searching LinkedIn, ${cards.size} listings so far`,
      );
      const params = new URLSearchParams({
        keywords: item.keywords,
        location: item.location,
        f_TPR: `r${maxAgeDays * 86_400}`,
        sortBy: "DD",
        start: String(item.page * 10),
      });
      if (remoteOnly) params.set("f_WT", "2");
      const html = await http.get(
        `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params}`,
      );
      const found = html ? parseCards(html) : [];
      const fresh = found.filter((card) => !cards.has(card.id));
      for (const card of fresh) cards.set(card.id, card);
      // A page that failed, or that other searches already covered, says little about the next
      // one. A page that came back with nothing is the end; so are three useless ones in a row.
      item.empty = fresh.length ? 0 : item.empty + 1;
      item.page += 1;
      if ((html !== null && !found.length) || item.empty >= 3 || item.page >= MOST_PAGES)
        item.done = true;
      save();
    }
  }
  const exclude = settings.jobs.exclude.map((word) => word.trim().toLowerCase()).filter(Boolean);
  const queue = [...cards.values()]
    .filter((card) => !known.has(`linkedin:${card.id}`))
    .filter(
      (card) =>
        ROLE.test(card.title) && !exclude.some((word) => card.title.toLowerCase().includes(word)),
    )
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
  // The best titles are read in full while time lasts. The rest still count: a listing has the
  // title, company, place and date, which is enough to score it and open it on LinkedIn.
  const result: Found[] = [];
  let read = 0;
  const readFrom = (Date.now() - started) / budget;
  const opening = Math.min(queue.length, MOST_READ);
  for (const [index, card] of queue.entries()) {
    // Whichever ends first: the postings or the time for them.
    const share = Math.max(
      index / opening,
      ((Date.now() - started) / budget - readFrom) / Math.max(0.01, 1 - readFrom),
    );
    if (index < opening)
      report(
        Math.min(1, 0.55 + 0.45 * share),
        `Reading LinkedIn postings, ${index + 1} of ${opening}`,
      );
    let description = full[card.id] ?? "";
    if (!description && !http.out && index < opening) {
      const html = await http.get(
        `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${card.id}`,
      );
      description = htmlToText((await textOf(html ?? "", ".show-more-less-html__markup"))[0] ?? "");
      if (description) full[card.id] = description;
      save();
    }
    if (description) read += 1;
    result.push(
      found(
        card,
        description ||
          `${card.title} at ${card.company}, ${card.location}. Only the listing was read; the full posting is on LinkedIn.`,
      ),
    );
  }
  console.log(
    `[herald] LinkedIn: ${cards.size} listings from ${terms.length} searches, ${queue.length} worth a look, read ${read} in full in ${Math.round((Date.now() - started) / 60_000)} min`,
  );
  return result;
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
  for (const query of settings.jobs.queries) {
    for (let page = 1; page <= 5; page += 1) {
      const data = JSON.parse(
        await get(
          `https://himalayas.app/jobs/api/search?q=${encodeURIComponent(query)}&sort=recent&page=${page}`,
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
      await pause(500);
    }
  }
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
  /** How far along, 0 to 1. Only slow sources say. */
  report?: (part: number, step: string) => void,
) => Promise<Found[]>;

/** The sources that list openings. Hiring posts on LinkedIn are read apart, see hiring.ts. */
export const FETCHERS: Partial<Record<JobSource, Fetcher>> = {
  linkedin,
  hn: (_settings, known) => hackerNews(known),
  remotive: (settings, known) => remotive(settings, known),
  remoteok: (_settings, known) => remoteOk(known),
  himalayas,
  jobicy: (_settings, known, days) => jobicy(known, days),
  weworkremotely: (_settings, known, days) => weWorkRemotely(known, days),
  workingnomads: (_settings, known, days) => workingNomads(known, days),
  getonbrd: getOnBoard,
  arbeitnow: (_settings, known) => arbeitnow(known),
};

export const TECH =
  /\b(ai|ml|llm|llms|genai|machine learning|inference|vllm|rag|agents?|mcp|python|typescript|node|bun|backend|back-end|full[- ]?stack|platform|infrastructure|distributed|kubernetes|evals?|evaluation|data)\b/gi;

/** Titles of software roles; anything else (sales, recruiting, design) is skipped early. */
export const ROLE =
  /engineer|engenheir|developer|desenvolvedor|programador|architect|arquitet|lead|founding|cto|scientist|cientista|sre|devops|programmer|tech|ml|ai\b|ia\b/i;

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
  if ((found.emails ?? extractEmails(found.description)).length) score += 6;
  return score;
}

/**
 * Which openings Claude reads this time. LinkedIn is where most of them are, but its listings are
 * short and rank low beside the full texts of other boards, so half the places are kept for it.
 * Places one side does not need go to the other.
 */
export function shortlist<T extends { found: Pick<Found, "source"> }>(
  ranked: T[],
  most: number,
): T[] {
  const own = ranked.filter((item) => item.found.source === "linkedin");
  const others = ranked.filter((item) => item.found.source !== "linkedin");
  const places = Math.max(Math.ceil(most / 2), most - others.length);
  const chosen = own.slice(0, places);
  return [...chosen, ...others.slice(0, most - chosen.length)];
}

export function toJob(found: Found): Job {
  const emails = found.emails?.length ? found.emails : extractEmails(found.description);
  return {
    id: `${found.source}:${found.externalId}`,
    source: found.source,
    title: found.title || "Untitled role",
    company: found.company || "Unknown company",
    location: found.location,
    remote: found.remote,
    url: found.url,
    excerpt: found.description.slice(0, 600),
    emails,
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
    flags: [],
    sentAt: null,
    error: null,
  };
}
