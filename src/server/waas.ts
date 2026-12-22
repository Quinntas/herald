import { z } from "zod";
import { homeOf } from "../core/places.ts";
import { SMALL } from "../core/tags.ts";
import type { Settings } from "../core/types.ts";
import { htmlToText, relevance, whyNot, ycPlace, type Found } from "./jobs.ts";

/**
 * Work at a Startup, Y Combinator's own job site. Signed in, its directory lists every open job of
 * every YC company; a visitor gets a page of thirty. Herald asks for what the directory page asks
 * for, from inside that page: its search says which jobs are open, and the companies behind them
 * come with the postings in full. It only reads. What comes back is checked before use.
 */

export interface YcAnswer {
  status: number;
  json: unknown;
}

/** The signed-in directory. browser.ts fills it with Herald's Firefox, the tests with a made-up one. */
export interface YcSite {
  /** The companies you applied to there, as the page has them. */
  applied: unknown;
  search(request: { indexName: string; params: string }): Promise<YcAnswer>;
  companies(ids: number[]): Promise<YcAnswer>;
}

export class YcError extends Error {
  override name = "YcError";
}
/** The session ended, or there never was one. */
export class YcSignedOut extends YcError {
  override name = "YcSignedOut";
}

const DAY = 86_400_000;
const NEWEST = "WaaSPublicCompanyJob_created_at_desc_production";
/** Jobs to a page of results, and the most pages: the search stops at a thousand jobs. */
const PER_PAGE = 100;
const MOST_PAGES = 10;
/** Companies to a request. */
const PER_FETCH = 20;

const words = z
  .string()
  .nullish()
  .transform((value) => value?.trim() ?? "");

const searchShape = z.object({
  results: z
    .array(
      z.object({
        hits: z.array(z.object({ objectID: z.coerce.number(), company_id: z.coerce.number() })),
        nbHits: z.number(),
        nbPages: z.number(),
      }),
    )
    .min(1),
});

const companiesShape = z.object({
  companies: z.array(
    z.object({
      id: z.number(),
      name: words,
      batch: words,
      one_liner: words,
      description: words,
      hiring_description: words,
      tech_description: words,
      team_size: z.number().nullish(),
      founders: z.array(z.object({ full_name: words })).nullish(),
      jobs: z.array(
        z.object({
          id: z.number(),
          title: words,
          description: words,
          interview_process: words,
          skills: z.array(z.object({ name: words })).nullish(),
          pretty_location_or_remote: words,
          pretty_job_type: words,
          pretty_salary_range: words,
          pretty_equity_range: words,
          pretty_min_experience: words,
          pretty_sponsors_visa: words,
          pretty_updated_at: words,
        }),
      ),
    }),
  ),
});
type Company = z.infer<typeof companiesShape>["companies"][number];

const appliedShape = z.array(z.object({ job_ids: z.array(z.number()).nullish() }));

function read<T>(shape: z.ZodType<T>, what: string, { status, json }: YcAnswer): T {
  if (status < 200 || status > 299)
    throw new YcError(`Work at a Startup answered ${status} when asked for ${what}`);
  const parsed = shape.safeParse(json);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new YcError(
    `Work at a Startup changed how it sends ${what} (${issue?.path.join(".") || "all of it"}: ${issue?.message})`,
  );
}

/** The directory's own filters, set to what you look for. */
export function ycFilters({ jobs, profile }: Settings): string {
  const home = homeOf(profile.contact.location);
  return [
    "role:eng OR role:science",
    jobs.remoteOnly && "remote:yes OR remote:only",
    // Living elsewhere, a job for people who already have a US visa is not one you can take.
    home && home.code !== "US" && "us_visa_required:none OR us_visa_required:possible",
    // With the startup step off, only the small company step asks for these.
    !jobs.startups && `company_team_size <= ${SMALL}`,
  ]
    .filter(Boolean)
    .map((filter) => `(${filter})`)
    .join(" AND ");
}

/** "12/04/2026", the month first. */
function dayOf(text: string): number | null {
  const [, month, day, year] = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) ?? [];
  return year ? Date.UTC(Number(year), Number(month) - 1, Number(day)) : null;
}

function toFound(company: Company, job: Company["jobs"][number]): Found {
  const place = ycPlace(job.pretty_location_or_remote);
  const equity = job.pretty_equity_range;
  const visa = job.pretty_sponsors_visa;
  const line = (label: string, value: string) => value && `${label}: ${value}`;
  const part = (heading: string, html: string) => {
    const text = htmlToText(html);
    return text && `${heading}\n${text}`;
  };
  return {
    source: "yc",
    externalId: String(job.id),
    title: job.title,
    company: company.name,
    location: place.location,
    remote: place.remote,
    url: `https://www.workatastartup.com/jobs/${job.id}`,
    description: [
      `${company.name} (YC ${company.batch}). ${htmlToText(company.description || company.one_liner)}`,
      [
        line("Salary", job.pretty_salary_range),
        line("Equity", equity),
        line("Type", job.pretty_job_type),
        line("Experience", job.pretty_min_experience),
        line("Offices", place.offices),
        // "US citizenship/visa not required" reads like the opposite to whoever looks for "US citizen".
        line("Visa", /not required/i.test(visa) ? "none needed" : visa),
        line("Skills", (job.skills ?? []).map(({ name }) => name).filter(Boolean).join(", ")), // prettier-ignore
        line("Founders", (company.founders ?? []).map((one) => one.full_name).filter(Boolean).join(", ")), // prettier-ignore
      ]
        .filter(Boolean)
        .join("\n"),
      htmlToText(job.description),
      part("Hiring process", job.interview_process),
      part("Working there", company.hiring_description),
      part("Technology", company.tech_description),
    ]
      .filter(Boolean)
      .join("\n\n"),
    postedAt: dayOf(job.pretty_updated_at),
    salary: job.pretty_salary_range || null,
    tags: {
      startup: true,
      people: company.team_size || null,
      batch: company.batch || null,
      ...(equity ? { equity: true, equityText: equity } : {}),
      by: "site",
    },
  };
}

/** Every open engineering job at a YC company that you could take, newest first. */
export async function workAtAStartup(
  site: YcSite,
  settings: Settings,
  known: Set<string>,
  maxAgeDays: number,
  report: (part: number, step: string) => void = () => {},
  wait: (ms: number) => Promise<unknown> = (ms) => Bun.sleep(ms + Math.random() * ms),
): Promise<Found[]> {
  const home = homeOf(settings.profile.contact.location);
  const applied = new Set(
    (appliedShape.safeParse(site.applied).data ?? []).flatMap(({ job_ids }) => job_ids ?? []),
  );
  const filters = ycFilters(settings);
  /** Job to company, for the ones worth opening. */
  const open = new Map<number, number>();
  let total = 0;
  for (let page = 0, pages = 1; page < Math.min(pages, MOST_PAGES); page += 1) {
    if (page) await wait(300);
    report(0.2 * (page / pages), "Searching Y Combinator's job directory");
    const { results } = read(
      searchShape,
      "its jobs",
      await site.search({
        indexName: NEWEST,
        params: new URLSearchParams({
          query: "",
          filters,
          page: String(page),
          hitsPerPage: String(PER_PAGE),
          attributesToRetrieve: '["company_id"]',
          attributesToHighlight: "[]",
          attributesToSnippet: "[]",
          // The page shows a company once; here every job of it counts.
          distinct: "false",
        }).toString(),
      }),
    );
    const [result] = results;
    if (!result) break;
    pages = result.nbPages;
    total = result.nbHits;
    for (const { objectID, company_id } of result.hits)
      if (!known.has(`yc:${objectID}`) && !applied.has(objectID)) open.set(objectID, company_id);
  }

  const ids = [...new Set(open.values())];
  const found: Found[] = [];
  let opened = 0;
  for (let from = 0; from < ids.length; from += PER_FETCH) {
    if (from) await wait(500);
    report(0.2 + 0.8 * (from / ids.length), `Reading YC companies, ${from} of ${ids.length}`);
    const { companies } = read(
      companiesShape,
      "its companies",
      await site.companies(ids.slice(from, from + PER_FETCH)),
    );
    for (const company of companies)
      for (const job of company.jobs) {
        // A company comes with its other jobs too, in sales or closed to you.
        if (!open.has(job.id)) continue;
        opened += 1;
        const item = toFound(company, job);
        const recent = item.postedAt === null || item.postedAt >= Date.now() - maxAgeDays * DAY;
        if (recent && relevance(item, settings) > 0 && !whyNot(item, settings, home, ""))
          found.push(item);
      }
  }
  console.log(
    `[herald] Work at a Startup: ${total} open jobs, read ${opened} at ${ids.length} companies, ${found.length} worth scoring`,
  );
  return found;
}
