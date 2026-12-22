import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firefox, type Browser, type BrowserContext } from "playwright";
import { homeOf, reachOf } from "../core/places.ts";
import type { Settings } from "../core/types.ts";
import { Browsers } from "./browser.ts";
import { openDb } from "./db/client.ts";
import { ycPlace } from "./jobs.ts";
import { DEFAULT_SETTINGS, Store } from "./store.ts";
import { Tasks } from "./tasks.ts";
import { workAtAStartup, YcError, ycFilters, YcSignedOut, type YcSite } from "./waas.ts";

let folder: string;
let store: Store;
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "herald-waas-"));
  store = new Store(await openDb({ url: join(folder, "test.db") }));
});
afterAll(() => {
  store.db.$client.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});
beforeEach(async () => {
  for (const table of ["jobs", "meta"]) await store.db.run(`delete from ${table}`);
});

const settings = (jobs: Partial<Settings["jobs"]> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  profile: {
    ...DEFAULT_SETTINGS.profile,
    contact: { ...DEFAULT_SETTINGS.profile.contact, location: "Recife, Brazil" },
  },
  jobs: { ...DEFAULT_SETTINGS.jobs, queries: ["backend engineer"], ...jobs },
});

/** A date the way the directory writes it, month first. */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });

/** One job the way the directory sends it. */
const job = (id: number, title = "Backend Engineer", more: object = {}) => ({
  id,
  company_id: 1,
  state: "visible",
  title,
  description: `<p>Build job ${id} with <b>TypeScript</b>.</p>`,
  interview_process: null,
  skills: [{ id: 1, name: "TypeScript", popularity: 1 }],
  pretty_location_or_remote: "San Francisco, CA, US / Remote",
  pretty_job_type: "Full-time",
  pretty_salary_range: "$100K - $150K",
  pretty_equity_range: "0.50% - 1.00%",
  pretty_min_experience: "3+ years",
  pretty_sponsors_visa: "US citizenship/visa not required",
  pretty_updated_at: daysAgo(5),
  ...more,
});

/** Work at a Startup with these companies, by id. Every job listed is open unless said. */
function fake(companies: Record<number, ReturnType<typeof job>[]>, open?: number[]) {
  const hits = Object.entries(companies).flatMap(([company, jobs]) =>
    jobs.map(({ id }) => ({ objectID: String(id), company_id: Number(company) })),
  );
  const listed = hits.filter((hit) => !open || open.includes(Number(hit.objectID)));
  const asked = { searches: [] as URLSearchParams[], companies: [] as number[][] };
  const site: YcSite = {
    applied: [],
    search: async ({ params }) => {
      const search = new URLSearchParams(params);
      asked.searches.push(search);
      const [page, size] = [Number(search.get("page")), Number(search.get("hitsPerPage"))];
      return {
        status: 200,
        json: {
          results: [
            {
              hits: listed.slice(page * size, (page + 1) * size),
              nbHits: listed.length,
              nbPages: Math.ceil(listed.length / size),
            },
          ],
        },
      };
    },
    companies: async (ids) => {
      asked.companies.push(ids);
      return {
        status: 200,
        json: {
          companies: ids.map((id) => ({
            id,
            name: `Company ${id}`,
            slug: `company-${id}`,
            batch: "W26",
            one_liner: "Payments for robots",
            description: null,
            hiring_description: null,
            tech_description: "<p>Bun and SQLite</p>",
            team_size: 6,
            founders: [{ id: 1, full_name: "Ana Reis", linkedin: null }],
            jobs: companies[id],
          })),
        },
      };
    },
  };
  return { site, asked };
}
const scan = (site: YcSite, known: string[] = [], jobs: Partial<Settings["jobs"]> = {}) =>
  workAtAStartup(
    site,
    settings(jobs),
    new Set(known),
    21,
    () => {},
    async () => {},
  );

test("remote for anyone and remote inside one country are told apart", () => {
  const brazil = homeOf("Recife, Brazil");
  const reach = (text: string) =>
    reachOf({ title: "Engineer", location: ycPlace(text).location, description: "" }, brazil, true);
  expect(ycPlace("San Francisco, CA, US / Remote")).toEqual({
    location: "Remote",
    offices: "San Francisco, CA, United States",
    remote: true,
  });
  expect(reach("San Francisco, CA, US / Remote")).toBe("maybe");
  expect(reach("San Francisco, CA, US / Remote (US)")).toBe("no");
  expect(reach("Remote (US; SG)")).toBe("no");
  // The country comes as two letters, which are words of their own elsewhere.
  expect(reach("Remote (BR)")).toBe("yes");
  expect(ycPlace("São Paulo, SP, BR").location).toBe("São Paulo, SP, Brazil");
  expect(ycPlace("Seattle, WA")).toEqual({ location: "Seattle, WA", offices: "", remote: false });
});

test("the directory's filters follow your settings", () => {
  const all = ycFilters(settings());
  expect(all).toContain("(remote:yes OR remote:only)");
  expect(all).toContain("us_visa_required:none");
  expect(all).not.toContain("company_team_size");
  const other = settings({ remoteOnly: false, startups: false });
  other.profile.contact.location = "Austin, United States";
  expect(ycFilters(other)).toBe("(role:eng OR role:science) AND (company_team_size <= 50)");
});

test("every page of the search and every company behind it is read", async () => {
  const companies = Object.fromEntries(
    Array.from({ length: 125 }, (_, index) => [index + 1, [job(1000 + index), job(2000 + index)]]),
  );
  const { site, asked } = fake(companies);
  const found = await scan(site);
  expect(asked.searches.map((search) => search.get("page"))).toEqual(["0", "1", "2"]);
  expect(asked.companies.map((ids) => ids.length)).toEqual([20, 20, 20, 20, 20, 20, 5]);
  expect(new Set(found.map(({ externalId }) => externalId)).size).toBe(250);
});

test("a posting carries what the site says about the job and the company", async () => {
  const [found] = await scan(fake({ 7: [job(42)] }).site);
  expect(found).toMatchObject({
    source: "yc",
    externalId: "42",
    company: "Company 7",
    location: "Remote",
    remote: true,
    url: "https://www.workatastartup.com/jobs/42",
    salary: "$100K - $150K",
    tags: { startup: true, people: 6, batch: "W26", equity: true, equityText: "0.50% - 1.00%" },
  });
  const age = Date.now() - (found?.postedAt ?? 0);
  expect(Math.floor(age / 86_400_000)).toBe(5);
  expect(found?.description).toContain("Build job 42 with TypeScript.");
  expect(found?.description).toContain("Offices: San Francisco, CA, United States");
  expect(found?.description).toContain("Founders: Ana Reis");
  // "US citizenship/visa not required" must not read as "US citizens only".
  expect(found?.description).toContain("Visa: none needed");
});

test("known, applied to, old, closed and far away jobs are left out", async () => {
  const { site, asked } = fake(
    {
      1: [job(1)],
      2: [job(2)],
      3: [
        job(3, "Backend Engineer", { pretty_updated_at: daysAgo(60) }),
        job(4, "Backend Engineer", { pretty_location_or_remote: "New York, NY, US / Remote (US)" }),
        job(5, "Account Executive"),
        job(6),
        job(7),
      ],
    },
    [1, 2, 3, 4, 5, 7],
  );
  site.applied = [{ company_id: 2, job_ids: [2] }, { company_id: 9 }];
  expect((await scan(site, ["yc:1"])).map(({ externalId }) => externalId)).toEqual(["7"]);
  // Nothing new at the first two, so they are not asked for.
  expect(asked.companies).toEqual([[3]]);
});

test("a change on their side is said, not guessed around", async () => {
  const { site } = fake({ 1: [job(1)] });
  const broken = { ...site, companies: async () => ({ status: 200, json: { startups: [] } }) };
  await expect(scan(broken)).rejects.toThrow("changed how it sends its companies");
  const refused = { ...site, search: async () => ({ status: 403, json: null }) };
  await expect(scan(refused)).rejects.toThrow("answered 403");
});

const off = Object.fromEntries(
  Object.keys(DEFAULT_SETTINGS.jobs.sources).map((name) => [name, false]),
) as Settings["jobs"]["sources"];

/** A scan of the directory alone. The public YC pages are cut off, as with no network. */
async function wholeScan(yc: { signedIn: boolean }, site: YcSite | Error) {
  await store.saveSettings(
    settings({ autoDraft: 0, linkedinMinutes: 0, sources: { ...off, yc: true } }),
  );
  let asked = 0;
  const tasks = new Tasks({
    store,
    appUrl: "http://localhost:4620",
    scanDir: join(folder, "scan"),
    browsers: {
      signedIn: false,
      strider: { signedIn: false },
      yc,
      checkSession: async () => false,
      askYc: async (work: (site: YcSite) => unknown) => {
        asked += 1;
        if (site instanceof Error) throw site;
        return work(site);
      },
    },
    google: { session: async () => null, canRead: async () => false },
    llm: {
      mode: "cli",
      ask: async () => ({
        results: [{ number: 1, score: 90, fit: "Fits", lang: "en", applyTo: null, signs: [], equity: null, people: null }], // prettier-ignore
      }),
    },
  } as unknown as ConstructorParameters<typeof Tasks>[0]);
  const web = globalThis.fetch;
  globalThis.fetch = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
  try {
    await tasks.run("jobs", { manual: true });
  } finally {
    globalThis.fetch = web;
  }
  return { asked, message: tasks.states.jobs.message ?? "" };
}

test("a scan reads the directory when signed in, and its jobs land in the list", async () => {
  const { asked } = await wholeScan({ signedIn: true }, fake({ 1: [job(42)] }).site);
  expect(asked).toBe(1);
  expect(await store.jobsWith("new")).toMatchObject([
    { id: "yc:42", score: 90, tags: { batch: "W26", by: "site" } },
  ]);
}, 20_000);

test("signed out the scan leaves it alone, and a session that ended is said", async () => {
  expect((await wholeScan({ signedIn: false }, new Error("no"))).asked).toBe(0);
  const ended = await wholeScan({ signedIn: true }, new YcSignedOut("Sign in again"));
  expect(ended.message).toContain("Work at a Startup: Sign in again");
}, 20_000);

/** The site, answered from here. Its session is a cookie that ends with the browser, like theirs. */
async function pretend(browser: Browser, signedIn: boolean, props: object) {
  const context = await browser.newContext();
  const page = (props: object) =>
    `<meta name="csrf-token" content="tok"><script>window.AlgoliaOpts = { app: "APP", key: "mine" }</script><div data-page='${JSON.stringify({ component: "x", props })}'></div>`;
  await context.route(/ycombinator\.com|workatastartup\.com|algolia\.net/, (route) => {
    const request = route.request();
    const { hostname, pathname } = new URL(request.url());
    const headers = request.headers();
    if (hostname === "app-dsn.algolia.net")
      return route.fulfill({
        headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
        json: { key: headers["x-algolia-api-key"], body: request.postDataJSON() },
      });
    if (pathname === "/companies/fetch")
      return route.fulfill({
        json: { token: headers["x-csrf-token"], body: request.postDataJSON() },
      });
    return route.fulfill({
      contentType: "text/html",
      headers: { "set-cookie": "_bf_session_key=s; path=/; secure; httponly; samesite=lax" },
      body: page(signedIn ? props : { nav: { paths: { logout: null } } }),
    });
  });
  return context;
}

test(
  "requests go out from inside the directory, and the session outlives the browser",
  async () => {
    const browser = await firefox.launch({ headless: true });
    try {
      const lend = (context: BrowserContext) => {
        const browsers = new Browsers();
        (browsers as unknown as { openProfile: () => Promise<BrowserContext> }).openProfile =
          async () => context;
        return browsers;
      };
      const nav = { paths: { logout: "/logout" } };
      const context = await pretend(browser, true, { nav, rawAppliedTo: [{ company_id: 1 }] });
      const on = lend(context);
      const seen = await on.askYc(async (site) => ({
        applied: site.applied,
        search: await site.search({ indexName: "jobs", params: "query=" }),
        companies: await site.companies([1, 2]),
      }));
      expect(seen).toMatchObject({
        applied: [{ company_id: 1 }],
        search: {
          status: 200,
          json: { key: "mine", body: { requests: [{ indexName: "jobs", params: "query=" }] } },
        },
        companies: { status: 200, json: { token: "tok", body: { ids: [1, 2] } } },
      });
      const kept = await context.cookies("https://www.workatastartup.com");
      expect(kept.map(({ name }) => name)).toEqual(["_bf_session_key"]);
      expect(kept[0]?.expires).toBeGreaterThan(Date.now() / 1000 + 86_400);
      expect(on.yc.signedIn).toBe(true);

      const unfinished = lend(await pretend(browser, true, { nav }));
      await expect(unfinished.askYc(async () => {})).rejects.toBeInstanceOf(YcError);

      const out = lend(await pretend(browser, false, {}));
      await expect(out.askYc(async () => {})).rejects.toBeInstanceOf(YcSignedOut);
      expect(out.yc.signedIn).toBe(false);
    } finally {
      await browser.close();
    }
  },
  { timeout: 60_000 },
);
