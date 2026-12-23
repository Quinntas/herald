import { expect, test } from "bun:test";
import type { TalentSource } from "../core/types.ts";
import { DEFAULT_SETTINGS } from "./store.ts";
import { readTalent, streamed, type Ask } from "./talent.ts";

const settings = {
  ...DEFAULT_SETTINGS,
  profile: {
    ...DEFAULT_SETTINGS.profile,
    contact: { email: "", phone: "", location: "Recife, Brazil", links: [] },
  },
};
const POSTING = "Build backend services in TypeScript and Python for our platform.";
const now = new Date().toISOString().slice(0, 19);
const next = (pageProps: object) =>
  `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>`;

/** Reads a network from made-up pages. Any other address does not open. */
const read = async (source: TalentSource, pages: Record<string, string>, known: string[] = []) => {
  const opened: string[] = [];
  const ask: Ask = async (url) => {
    opened.push(url);
    const page = pages[url];
    if (page === undefined) throw new Error(`${url} answered 404`);
    return page;
  };
  return { found: await readTalent(source, settings, new Set(known), 21, ask), opened };
};

test("reads a text out of the stream of a page, also one with accents in a row of its own", () => {
  const push = (text: string) => `<script>self.__next_f.push([1,${JSON.stringify(text)}])</script>`;
  const text = "Você constrói APIs";
  const size = Buffer.byteLength(text).toString(16);
  expect(streamed(push('1:{"about":"Short"}\n'), "about")).toBe("Short");
  expect(
    streamed(push(`1:{"about":"$2a"}\n2a:T${size},${text}`) + push('3:["x"]\n'), "about"),
  ).toBe(text);
  expect(streamed("<p>Nothing</p>", "about")).toBeNull();
});

test("micro1: opens what could be a match, and leaves out what is known, old or elsewhere", async () => {
  const job = (job_id: string, patch: object = {}) => ({
    job_id,
    job_name: "Senior Backend Engineer",
    company_name: null,
    location_type: "remote",
    date_posted: now.replace("T", " "),
    skills: ["TypeScript"],
    ideal_hourly_rate: { min: 40, max: 70 },
    ideal_yearly_compensation: null,
    ...patch,
  });
  const stream = JSON.stringify(`1:{"job_description":${JSON.stringify(`<p>${POSTING}</p>`)}}\n`);
  const { found, opened } = await read(
    "micro1",
    {
      "https://prod-api.micro1.ai/api/v1/job/portal?page=1&limit=100&keyword=": JSON.stringify({
        total: 5,
        data: [
          job("a"),
          job("known"),
          job("old", { date_posted: "2020-01-01 00:00:00" }),
          job("nurse", { job_name: "Registered Nurse" }),
          job("broken"),
        ],
      }),
      "https://jobs.micro1.ai/post/a": `<script>self.__next_f.push([1,${stream}])</script>`,
    },
    ["micro1:known"],
  );
  expect(found).toMatchObject([
    {
      source: "micro1",
      externalId: "a",
      company: "micro1",
      remote: true,
      url: "https://jobs.micro1.ai/post/a",
      description: POSTING,
      salary: "$40–70/hour",
    },
  ]);
  // The one that does not open is left for the next scan and holds nothing up.
  expect(opened.slice(1).sort()).toEqual([
    "https://jobs.micro1.ai/post/a",
    "https://jobs.micro1.ai/post/broken",
  ]);
});

test("Mercor: everything is on one page, and roles for other countries are left out", async () => {
  const job = (listingId: string, eligibleLocation: string[], listingType = "standard") => ({
    listingId,
    title: "Software Engineer",
    description: POSTING,
    commitment: "part-time",
    listingType,
    location: "Remote",
    workArrangement: "remote",
    rateMin: 50,
    rateMax: 90,
    payRateFrequency: "hourly",
    hoursPerWeek: 20,
    eligibleLocation,
    postedAt: now,
  });
  const listings = [job("a", ["BRA", "MEX"]), job("b", ["USA"]), job("c", [], "evergreen")];
  const { found } = await read("mercor", {
    "https://work.mercor.com/explore": next({
      dehydratedState: { queries: [{ state: { data: { listings } } }] },
    }),
  });
  expect(found.map((it) => [it.externalId, it.location, it.salary, it.postedAt !== null])).toEqual([
    ["a", "Remote, Brazil, Mexico", "$50–90/hour", true],
    ["c", "Remote", "$50–90/hour", false],
  ]);
});

test("Alignerr: the full posting comes from its own page", async () => {
  const initialJobs = [
    { id: "a", title: "AI Software Engineer", description: "Short", pay: "$80/hour", location: "Remote" }, // prettier-ignore
  ];
  const { found } = await read("alignerr", {
    "https://www.alignerr.com/jobs": next({ initialJobs }),
    "https://www.alignerr.com/jobs/a": next({ job: { longDescription: POSTING } }),
  });
  expect(found).toMatchObject([{ externalId: "a", description: POSTING, salary: "$80/hour" }]);
});

test("Arc.dev: lists by line of work overlap, and each role is opened once", async () => {
  const arcJobs = [
    { randomKey: "k1", urlString: "backend", title: "Senior Backend Engineer", requiredCountries: [], minAnnualSalary: 60000, maxAnnualSalary: 90000, postedAt: Date.now() / 1000 }, // prettier-ignore
  ];
  const lists = ["", "/backend", "/full-stack", "/ai", "/llm", "/python", "/typescript", "/nodejs"];
  const url = "https://arc.dev/remote-jobs/details/backend-k1";
  const { found, opened } = await read("arc", {
    ...Object.fromEntries(
      lists.map((path) => [`https://arc.dev/remote-jobs${path}`, next({ arcJobs })]),
    ),
    [url]: next({ job: { description: POSTING, requiredLocations: ["Brazil"] } }),
  });
  expect(found).toMatchObject([
    { externalId: "k1", url, location: "Remote, Brazil", salary: "$60k–90k/year" },
  ]);
  expect(opened.filter((it) => it === url)).toHaveLength(1);
});

test("Braintrust: reads its pages until the last, and the facts beside each posting", async () => {
  const card = (id: number) =>
    `<article class="x" data-job-card="${id}"><a class="y" href="/employers/7">Acme</a><h3>Senior Python Engineer</h3><ul><li>Remote - Worldwide</li></ul><p class="z" data-card-budget>$60 – $80/hr</p></article>`;
  const list = (page: number) => `https://app.usebraintrust.com/jobs?page=${page}&role=5`;
  const posting = `<span>Posted 3 days ago</span><dt>Contract</dt><dd>40 h/week</dd><h2>Job description</h2><p>${POSTING}</p></section>`;
  const { found } = await read("braintrust", {
    [list(1)]: `${card(1)}${card(3)}<a rel="next">Next</a>`,
    [list(2)]: card(2),
    // Only its own page says that this one is old.
    "https://app.usebraintrust.com/jobs/3": posting.replace("3 days", "2 months"),
    "https://app.usebraintrust.com/jobs/1": posting,
    "https://app.usebraintrust.com/jobs/2": posting,
  });
  expect(found.map((it) => [it.externalId, it.company, it.salary])).toEqual([
    ["1", "Acme", "$60 – $80/hr"],
    ["2", "Acme", "$60 – $80/hr"],
  ]);
  expect(found[0]?.description).toBe(`Contract: 40 h/week\n\n${POSTING}`);
  expect(Date.now() - (found[0]?.postedAt ?? 0)).toBeGreaterThan(2 * 86_400_000);
});

test("Mercor: asks again when the page comes without its list", async () => {
  const empty = next({ dehydratedState: { queries: [] } });
  let asked = 0;
  const ask: Ask = async () => {
    asked += 1;
    const listings = [{ listingId: "a", title: "Software Engineer", description: POSTING, location: "Remote", postedAt: now }]; // prettier-ignore
    if (asked === 1) return next({ dehydratedState: null });
    return asked < 3 ? empty : next({ dehydratedState: { queries: [{ state: { data: { listings } } }] } }); // prettier-ignore
  };
  expect(await readTalent("mercor", settings, new Set(), 21, ask)).toHaveLength(1);
  expect(asked).toBe(3);
  await expect(read("mercor", { "https://work.mercor.com/explore": empty })).rejects.toThrow(
    "did not send its list",
  );
});

test("a network that changed its pages says so", async () => {
  await expect(read("mercor", { "https://work.mercor.com/explore": "<p>New</p>" })).rejects.toThrow(
    "Mercor changed its pages",
  );
  await expect(
    read("braintrust", { "https://app.usebraintrust.com/jobs?page=1&role=5": "" }),
  ).rejects.toThrow("Braintrust changed its pages");
});
