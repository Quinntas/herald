import { z } from "zod";
import { homeOf } from "../core/places.ts";
import type { Settings, TalentSource } from "../core/types.ts";
import { ageOf, htmlToText, relevance, whyNot, type Found } from "./jobs.ts";
import { pool } from "./pool.ts";

/**
 * Turing's competitors: networks that vet engineers once and place them in contract work, much of
 * it writing and judging code for AI labs. Each lists its open roles to visitors. Herald reads the
 * list, drops what cannot be a match by title and place, and opens the postings that are left.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0";
const DAY = 86_400_000;
/** Postings opened per network and scan, and how many at the same time. */
const MOST_READ = 40;
const LANES = 3;

/** Asks for one page. The tests hand in made-up ones. */
export type Ask = (url: string, body?: object) => Promise<string>;

const ask: Ask = async (url, body) => {
  const response = await fetch(url, {
    method: body ? "POST" : "GET",
    headers: {
      "user-agent": UA,
      accept: body ? "application/json" : "text/html",
      "accept-language": "en-US,en;q=0.9",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.text();
};

type Reader = (
  ask: Ask,
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
) => Promise<Found[]>;

function read<T>(shape: z.ZodType<T>, data: unknown, site: string): T {
  const parsed = shape.safeParse(data);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new Error(`${site} changed its pages (${issue?.path.join(".") || "all of it"})`);
}

/** The data a Next.js page is built from. */
function pageData<T>(html: string, shape: z.ZodType<T>, site: string): T {
  const text = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  let data: unknown = null;
  try {
    data = JSON.parse(text ?? "null");
  } catch {
    // Said below, like any other change.
  }
  return read(z.object({ props: z.object({ pageProps: shape }) }), data, site).props.pageProps;
}

/** One value out of the stream newer Next.js pages send, where a long text is a row of its own. */
export function streamed(html: string, key: string): string | null {
  const stream = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)]
    .map(([, part]) => JSON.parse(part ?? '""') as string)
    .join("");
  const found = stream.match(new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`))?.[1];
  if (!found) return null;
  const value = JSON.parse(found) as string;
  const row = value.match(/^\$([0-9a-f]+)$/)?.[1];
  if (!row) return value;
  // Rows are "id:…" to the end of the line, or "id:T<size in bytes>," and that much text.
  const bytes = Buffer.from(stream);
  for (let at = 0; at < bytes.length;) {
    const [, id, size] =
      bytes.subarray(at, at + 40).toString("latin1").match(/^([0-9a-f]*):(?:T([0-9a-f]+),)?/) ?? []; // prettier-ignore
    if (id === undefined) return null;
    if (size) {
      const start = at + id.length + size.length + 3;
      at = start + Number.parseInt(size, 16);
      if (id === row) return bytes.subarray(start, at).toString();
      continue;
    }
    const end = bytes.indexOf(10, at);
    if (end < 0) return null;
    at = end + 1;
  }
  return null;
}

const recent = ({ postedAt }: Found, maxAgeDays: number) =>
  postedAt === null || postedAt >= Date.now() - maxAgeDays * DAY;

/** What is new, recent and could be a match by its title and place, best first. */
function worth(all: Found[], settings: Settings, known: Set<string>, maxAgeDays: number): Found[] {
  const home = homeOf(settings.profile.contact.location);
  const seen = new Set<string>();
  return all
    .filter((item) => {
      const id = `${item.source}:${item.externalId}`;
      if (known.has(id) || seen.has(id)) return false;
      seen.add(id);
      return recent(item, maxAgeDays);
    })
    .map((item) => ({ item, rank: relevance(item, settings) }))
    .filter(({ item, rank }) => rank > 0 && !whyNot(item, settings, home, ""))
    .sort((a, b) => b.rank - a.rank)
    .map(({ item }) => item);
}

/** Opens each posting. One that does not open is left for the next scan. */
async function opened(
  site: string,
  found: Found[],
  open: (item: Found) => Promise<Partial<Found>>,
): Promise<Found[]> {
  let problem: unknown = null;
  const all = await pool(found.slice(0, MOST_READ), LANES, async (item) => {
    try {
      const more = { ...item, ...(await open(item)) };
      if (more.description.trim()) return more;
      problem ??= new Error(`${site} changed its postings`);
    } catch (error) {
      problem ??= error;
    }
    return null;
  });
  const read = all.filter((item) => item !== null);
  if (problem && !read.length) throw problem;
  return read;
}

const amount = (value: number) => (value >= 1000 ? `${Math.round(value / 1000)}k` : String(value));
/** "$65–120/hour". Null when nothing sensible was given. */
function pay(min: number | null | undefined, max: number | null | undefined, per: string) {
  const [from, to] = [min || max, max || min];
  if (!from || !to) return null;
  return `$${from === to ? amount(from) : `${amount(from)}–${amount(to)}`}/${per}`;
}

const COUNTRY = new Intl.DisplayNames(["en"], { type: "region" });
/** Three-letter codes, where the name does not follow from the first two letters. */
const ISO3: Record<string, string> = {
  ARE: "AE", AUT: "AT", CHL: "CL", CHN: "CN", COL: "CO", CRI: "CR", CZE: "CZ", DEU: "DE", DNK: "DK",
  DOM: "DO", ESP: "ES", EST: "EE", GBR: "GB", GRC: "GR", GTM: "GT", HRV: "HR", IND: "IN", IRL: "IE",
  ISR: "IL", JPN: "JP", KOR: "KR", MEX: "MX", NLD: "NL", PAK: "PK", PER: "PE", PHL: "PH", POL: "PL",
  PRT: "PT", PRY: "PY", ROU: "RO", SGP: "SG", SLV: "SV", SRB: "RS", SVK: "SK", SVN: "SI", SWE: "SE",
  TUR: "TR", UKR: "UA", URY: "UY", VNM: "VN", ZAF: "ZA",
}; // prettier-ignore
/** The countries behind two- or three-letter codes, as postings write them. */
function countries(codes: string[]): string {
  return codes
    .map((code) => {
      const two = code.length === 2 ? code : (ISO3[code] ?? code.slice(0, 2));
      try {
        return COUNTRY.of(two) ?? code;
      } catch {
        return code;
      }
    })
    .join(", ");
}

const words = z.string().nullish().transform((value) => value?.trim() ?? ""); // prettier-ignore
const count = z.coerce.number().nullish();
const range = z.object({ min: count, max: count }).nullish();
const codes = z.array(z.string()).nullish();

// micro1: a public list, with the posting on a page that holds its application form too.

const micro1List = z.object({
  total: z.number(),
  data: z.array(
    z.object({
      job_id: z.string(),
      job_name: words,
      company_name: words,
      location_type: words,
      date_posted: words,
      skills: codes,
      ideal_hourly_rate: range,
      ideal_yearly_compensation: range,
    }),
  ),
});
const MICRO1_PAGE = 100;

const micro1: Reader = async (ask, settings, known, maxAgeDays) => {
  const listed: Found[] = [];
  for (let page = 1, pages = 1; page <= Math.min(pages, 10); page += 1) {
    const text = await ask(
      `https://prod-api.micro1.ai/api/v1/job/portal?page=${page}&limit=${MICRO1_PAGE}&keyword=`,
      { action: "get_all_jobs", filters: {} },
    );
    const { total, data } = read(micro1List, JSON.parse(text), "micro1");
    pages = Math.ceil(total / MICRO1_PAGE);
    for (const job of data) {
      const hourly = job.ideal_hourly_rate;
      const yearly = job.ideal_yearly_compensation;
      listed.push({
        source: "micro1",
        externalId: job.job_id,
        title: job.job_name,
        company: job.company_name || "micro1",
        location: job.location_type ? job.location_type : "Remote",
        remote: !job.location_type || job.location_type === "remote",
        url: `https://jobs.micro1.ai/post/${job.job_id}`,
        description: (job.skills ?? []).join(", "),
        postedAt: Date.parse(`${job.date_posted.replace(" ", "T")}Z`) || null,
        // A yearly figure is a job; beside one, the hourly range is a leftover.
        salary: pay(yearly?.min, yearly?.max, "year") ?? pay(hourly?.min, hourly?.max, "hour"),
      });
    }
  }
  return opened("micro1", worth(listed, settings, known, maxAgeDays), async ({ url }) => ({
    description: htmlToText(streamed(await ask(url), "job_description") ?? ""),
  }));
};

// Mercor: everything open, postings included, on one page.

const mercorPage = z.object({
  dehydratedState: z
    .object({
      queries: z.array(
        z.object({
          state: z.object({
            data: z.object({
              listings: z.array(
                z.object({
                  listingId: z.string(),
                  title: words,
                  description: words,
                  commitment: words,
                  listingType: words,
                  location: words,
                  workArrangement: words,
                  rateMin: count,
                  rateMax: count,
                  payRateFrequency: words,
                  hoursPerWeek: count,
                  eligibleLocation: codes,
                  eligibleResidenceLocation: codes,
                  companyName: words,
                  postedAt: words,
                }),
              ),
            }),
          }),
        }),
      ),
    })
    // Null when the list did not arrive in time.
    .nullable(),
});
type Listing = NonNullable<
  z.infer<typeof mercorPage>["dehydratedState"]
>["queries"][number]["state"]["data"]["listings"][number];
/** Three in four times its page comes without the list, which is there again a moment later. */
const MERCOR_TRIES = 16;

const mercor: Reader = async (using, settings, known, maxAgeDays) => {
  let listings: Listing[] | undefined;
  for (let tries = 0; !listings?.length; tries += 1) {
    if (tries === MERCOR_TRIES) throw new Error("Mercor did not send its list. The next scan asks again"); // prettier-ignore
    if (tries) await Bun.sleep(using === ask ? 1500 : 0);
    const page = pageData(await using("https://work.mercor.com/explore"), mercorPage, "Mercor");
    listings = page.dehydratedState?.queries[0]?.state.data.listings;
  }
  const listed = listings.map((job): Found => {
    const open = [...new Set([...(job.eligibleLocation ?? []), ...(job.eligibleResidenceLocation ?? [])])]; // prettier-ignore
    const per = { hourly: "hour", yearly: "year" }[job.payRateFrequency] ?? "task";
    const remote = job.workArrangement !== "onsite" && job.workArrangement !== "hybrid";
    const place = open.length ? countries(open) : job.location;
    return {
      source: "mercor",
      externalId: job.listingId,
      title: job.title,
      company: job.companyName || "Mercor",
      location: remote ? (/remote/i.test(place) ? place : ["Remote", place].filter(Boolean).join(", ")) : `${job.workArrangement}, ${place}`, // prettier-ignore
      remote,
      url: `https://work.mercor.com/jobs/${job.listingId}`,
      description: [
        [job.commitment, job.hoursPerWeek ? `${job.hoursPerWeek} hours a week` : ""].filter(Boolean).join(", "), // prettier-ignore
        job.description,
      ]
        .filter(Boolean)
        .join("\n\n"),
      // An evergreen one takes people all the time, whenever it was first put up.
      postedAt: job.listingType === "evergreen" ? null : Date.parse(`${job.postedAt}Z`) || null,
      salary: pay(job.rateMin, job.rateMax, per),
    };
  });
  return worth(listed, settings, known, maxAgeDays);
};

// Arc.dev: its own roles. The outside ones it also lists come from boards read already.

const arcList = z.object({
  arcJobs: z.array(
    z.object({
      randomKey: z.string(),
      urlString: words,
      title: words,
      jobType: words,
      requiredCountries: codes,
      minAnnualSalary: count,
      maxAnnualSalary: count,
      minHourlyRate: count,
      maxHourlyRate: count,
      postedAt: count,
      categories: z.array(z.object({ name: words })).nullish(),
    }),
  ),
});
const arcPosting = z.object({
  job: z.object({
    description: words,
    availableHoursPerWeek: count,
    requiredLocations: codes,
    timezone: words,
  }),
});
/** Its first page has the newest thirty; these have the older ones in the same line of work. */
const ARC = ["", "/backend", "/full-stack", "/ai", "/llm", "/python", "/typescript", "/nodejs"];

const arc: Reader = async (ask, settings, known, maxAgeDays) => {
  const pages = await pool(ARC, LANES, async (path) =>
    pageData(await ask(`https://arc.dev/remote-jobs${path}`), arcList, "Arc.dev"),
  );
  const listed = pages.flatMap(({ arcJobs }) =>
    arcJobs.map((job): Found => ({
      source: "arc",
      externalId: job.randomKey,
      title: job.title,
      company: "Arc.dev client",
      location: job.requiredCountries?.length ? countries(job.requiredCountries) : "Remote",
      remote: true,
      url: `https://arc.dev/remote-jobs/details/${job.urlString}-${job.randomKey}`,
      description: (job.categories ?? []).map(({ name }) => name).join(", "),
      postedAt: job.postedAt ? job.postedAt * 1000 : null,
      salary:
        pay(job.minAnnualSalary, job.maxAnnualSalary, "year") ??
        pay(job.minHourlyRate, job.maxHourlyRate, "hour"),
    })),
  );
  return opened("Arc.dev", worth(listed, settings, known, maxAgeDays), async (item) => {
    const { job } = pageData(await ask(item.url), arcPosting, "Arc.dev");
    return {
      location: item.location === "Remote" ? ["Remote", ...(job.requiredLocations ?? [])].join(", ") : item.location, // prettier-ignore
      description: [
        item.description && `Skills: ${item.description}`,
        job.availableHoursPerWeek && `Hours per week: ${job.availableHoursPerWeek}`,
        job.timezone && `Time zone: ${job.timezone}`,
        job.description,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  });
};

// Alignerr, by Labelbox. Its roles take people all the time, so their dates say nothing.

const alignerrList = z.object({
  initialJobs: z.array(
    z.object({ id: z.string(), title: words, description: words, pay: words, location: words }),
  ),
});
const alignerrPosting = z.object({ job: z.object({ longDescription: words }) });

const alignerr: Reader = async (ask, settings, known, maxAgeDays) => {
  const { initialJobs } = pageData(await ask("https://www.alignerr.com/jobs"), alignerrList, "Alignerr"); // prettier-ignore
  const listed = initialJobs.map((job): Found => ({
    source: "alignerr",
    externalId: job.id,
    title: job.title,
    company: "Alignerr (Labelbox)",
    location: job.location,
    remote: /remote/i.test(job.location),
    url: `https://www.alignerr.com/jobs/${job.id}`,
    description: job.description,
    postedAt: null,
    salary: job.pay || null,
  }));
  return opened("Alignerr", worth(listed, settings, known, maxAgeDays), async ({ url }) => ({
    description: pageData(await ask(url), alignerrPosting, "Alignerr").job.longDescription,
  }));
};

// Braintrust: engineering roles, twenty to a page. The pages are plain enough to read as text.

const ENGINEERING = 5;
const BRAINTRUST_PAGES = 15;
const inside = (html: string, pattern: RegExp) => htmlToText(html.match(pattern)?.[1] ?? "").trim();

const braintrust: Reader = async (ask, settings, known, maxAgeDays) => {
  const listed: Found[] = [];
  for (let page = 1; page <= BRAINTRUST_PAGES; page += 1) {
    const html = await ask(`https://app.usebraintrust.com/jobs?page=${page}&role=${ENGINEERING}`);
    const cards = html.split(/<article [^>]*data-job-card="/).slice(1);
    if (!cards.length && page === 1) throw new Error("Braintrust changed its pages");
    for (const card of cards) {
      const id = card.match(/^\d+/)?.[0];
      const title = inside(card, /<h3[^>]*>([\s\S]*?)<\/h3>/);
      if (!id || !title) continue;
      const place = inside(card, /<li[^>]*>([\s\S]*?)<\/li>/);
      const office = /on-?site|hybrid/i.test(title) && !/remote/i.test(title);
      listed.push({
        source: "braintrust",
        externalId: id,
        title,
        company: inside(card, /<a [^>]*href="\/employers\/[^>]*>([\s\S]*?)<\/a>/) || "Braintrust",
        location: place,
        remote: !office,
        url: `https://app.usebraintrust.com/jobs/${id}`,
        description: "",
        postedAt: null,
        salary: inside(card, /<p [^>]*data-card-budget[^>]*>([\s\S]*?)<\/p>/) || null,
      });
    }
    if (!html.includes('rel="next"')) break;
  }
  return opened("Braintrust", worth(listed, settings, known, maxAgeDays), async ({ url }) => {
    const html = (await ask(url)).replace(/<(script|style|svg)[\s\S]*?<\/\1>/gi, "");
    const age = ageOf(html.match(/>Posted ([^<]{3,40}) ago</)?.[1]);
    const facts = [...html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)]
      .map(([, name, value]) => `${htmlToText(name ?? "")}: ${htmlToText(value ?? "")}`)
      .join("\n");
    const posting = html.match(/>Job description<\/h2>([\s\S]*?)<\/section>/)?.[1] ?? "";
    return {
      postedAt: age === null ? null : Date.now() - age,
      description: posting && `${facts}\n\n${htmlToText(posting)}`,
    };
  });
};

const READERS: Record<TalentSource, Reader> = { micro1, mercor, arc, alignerr, braintrust };

/** The open roles of one network that could be a match, with their postings. */
export const readTalent = async (
  source: TalentSource,
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
  using: Ask = ask,
): Promise<Found[]> =>
  // Some give the date only on the posting itself.
  (await READERS[source](using, settings, known, maxAgeDays)).filter((it) =>
    recent(it, maxAgeDays),
  );
