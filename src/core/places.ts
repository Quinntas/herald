/**
 * Whether someone can take a job from where they live, from the words boards use for places. Most
 * remote postings are remote inside one country, and that is written in the location itself, so
 * this settles them before anything is opened or read by Claude.
 */

type Region = "latam" | "southamerica" | "americas" | "northamerica" | "europe" | "eu" | "emea" | "apac"; // prettier-ignore

/** Code, regions it belongs to, then its names as postings write them. */
const COUNTRIES: [string, Region[], ...string[]][] = [
  ["BR", ["latam", "southamerica", "americas"], "brazil", "brasil"],
  ["AR", ["latam", "southamerica", "americas"], "argentina"],
  ["CL", ["latam", "southamerica", "americas"], "chile"],
  ["CO", ["latam", "southamerica", "americas"], "colombia"],
  ["PE", ["latam", "southamerica", "americas"], "peru", "perú"],
  ["UY", ["latam", "southamerica", "americas"], "uruguay"],
  ["PY", ["latam", "southamerica", "americas"], "paraguay"],
  ["BO", ["latam", "southamerica", "americas"], "bolivia"],
  ["EC", ["latam", "southamerica", "americas"], "ecuador"],
  ["VE", ["latam", "southamerica", "americas"], "venezuela"],
  ["MX", ["latam", "northamerica", "americas"], "mexico", "méxico"],
  ["CR", ["latam", "americas"], "costa rica"],
  ["GT", ["latam", "americas"], "guatemala"],
  ["PA", ["latam", "americas"], "panama", "panamá"],
  ["DO", ["latam", "americas"], "dominican republic"],
  ["SV", ["latam", "americas"], "el salvador"],
  ["HN", ["latam", "americas"], "honduras"],
  ["NI", ["latam", "americas"], "nicaragua"],
  ["US", ["northamerica", "americas"], "united states", "usa", "u.s.", "us", "estados unidos"],
  ["CA", ["northamerica", "americas"], "canada", "canadá"],
  ["GB", ["europe", "emea"], "united kingdom", "uk", "england", "scotland", "wales"],
  ["IE", ["europe", "eu", "emea"], "ireland"],
  ["DE", ["europe", "eu", "emea"], "germany", "deutschland"],
  ["FR", ["europe", "eu", "emea"], "france"],
  ["ES", ["europe", "eu", "emea"], "spain", "españa"],
  ["PT", ["europe", "eu", "emea"], "portugal"],
  ["IT", ["europe", "eu", "emea"], "italy"],
  ["NL", ["europe", "eu", "emea"], "netherlands"],
  ["BE", ["europe", "eu", "emea"], "belgium"],
  ["AT", ["europe", "eu", "emea"], "austria"],
  ["CH", ["europe", "emea"], "switzerland"],
  ["PL", ["europe", "eu", "emea"], "poland"],
  ["CZ", ["europe", "eu", "emea"], "czechia", "czech republic"],
  ["SK", ["europe", "eu", "emea"], "slovakia"],
  ["HU", ["europe", "eu", "emea"], "hungary"],
  ["RO", ["europe", "eu", "emea"], "romania"],
  ["BG", ["europe", "eu", "emea"], "bulgaria"],
  ["GR", ["europe", "eu", "emea"], "greece"],
  ["HR", ["europe", "eu", "emea"], "croatia"],
  ["SI", ["europe", "eu", "emea"], "slovenia"],
  ["RS", ["europe", "emea"], "serbia"],
  ["UA", ["europe", "emea"], "ukraine"],
  ["EE", ["europe", "eu", "emea"], "estonia"],
  ["LV", ["europe", "eu", "emea"], "latvia"],
  ["LT", ["europe", "eu", "emea"], "lithuania"],
  ["SE", ["europe", "eu", "emea"], "sweden"],
  ["NO", ["europe", "emea"], "norway"],
  ["DK", ["europe", "eu", "emea"], "denmark"],
  ["FI", ["europe", "eu", "emea"], "finland"],
  ["CY", ["europe", "eu", "emea"], "cyprus"],
  ["MT", ["europe", "eu", "emea"], "malta"],
  ["AL", ["europe", "emea"], "albania"],
  ["AM", ["europe", "emea"], "armenia"],
  ["TR", ["europe", "emea"], "turkey", "türkiye"],
  ["IL", ["emea"], "israel"],
  ["AE", ["emea"], "united arab emirates", "uae"],
  ["SA", ["emea"], "saudi arabia"],
  ["EG", ["emea"], "egypt"],
  ["ZA", ["emea"], "south africa"],
  ["NG", ["emea"], "nigeria"],
  ["KE", ["emea"], "kenya"],
  ["MA", ["emea"], "morocco"],
  ["IN", ["apac"], "india"],
  ["PK", ["apac"], "pakistan"],
  ["BD", ["apac"], "bangladesh"],
  ["LK", ["apac"], "sri lanka"],
  ["PH", ["apac"], "philippines"],
  ["VN", ["apac"], "vietnam"],
  ["ID", ["apac"], "indonesia"],
  ["MY", ["apac"], "malaysia"],
  ["TH", ["apac"], "thailand"],
  ["SG", ["apac"], "singapore"],
  ["HK", ["apac"], "hong kong"],
  ["TW", ["apac"], "taiwan"],
  ["CN", ["apac"], "china"],
  ["JP", ["apac"], "japan"],
  ["KR", ["apac"], "south korea", "korea"],
  ["AU", ["apac"], "australia"],
  ["NZ", ["apac"], "new zealand"],
];

const REGIONS: [Region, RegExp][] = [
  ["latam", /\blat[ -]?am\b|\blatin america|\bam[eé]rica latina/i],
  ["southamerica", /\bsouth america|\bam[eé]rica do sul/i],
  ["northamerica", /\bnorth america/i],
  ["americas", /\b(the )?americas\b|\bamer\b/i],
  ["eu", /\beuropean union\b|\beu\b/i],
  ["europe", /\beurope\b/i],
  // "CET (+/- 3 hours)" is how boards say Europe without naming it. "2h CET overlap" is not.
  ["europe", /\bCES?T\b(?![^)\n]{0,12}overlap)/],
  ["emea", /\bemea\b/i],
  ["apac", /\bapac\b|\basia\b/i],
];

const ANYWHERE =
  /\bworld ?-?wide\b|\banywhere\b|\bglobal(ly)?\b|\bany (country|location|timezone)\b|\ball countries\b|\binternational(ly)?\b|\bqualquer lugar\b/i;

const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const named = COUNTRIES.map(([code, regions, ...names]) => ({
  code,
  regions,
  // "US" in capitals is the country; "us" is a pronoun.
  test: new RegExp(
    `(?<![\\p{L}])(${names
      .filter((name) => name.length > 2)
      .map(escaped)
      .join("|")})(?![\\p{L}])`,
    "iu",
  ),
  short: names.some((name) => name.length === 2)
    ? new RegExp(
        `(?<![\\p{L}.])(${names
          .filter((name) => name.length === 2)
          .map((name) => name.toUpperCase())
          .join("|")})(?![\\p{L}])`,
        "u",
      )
    : null,
}));

/** "Boston, MA": how American places are written, without the country. */
const US_STATE =
  /,\s*(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])\b(?!\w)/;

export interface Home {
  code: string;
  regions: Region[];
}

/** The country someone lives in, from what they wrote in their contact details. */
export function homeOf(location: string): Home | null {
  const found = named.filter(({ test, short }) => test.test(location) || short?.test(location));
  const last = found.at(-1);
  return last ? { code: last.code, regions: last.regions } : null;
}

/**
 * Where a text says people can be. "home" when it takes in the country, "away" when it names only
 * other places, "open" when it says anywhere, null when it names no place.
 */
export function placeOf(text: string, home: Home): "home" | "open" | "away" | null {
  const countries = named.filter(({ test, short }) => test.test(text) || short?.test(text));
  if (countries.some(({ code }) => code === home.code)) return "home";
  const regions = REGIONS.filter(([, test]) => test.test(text)).map(([region]) => region);
  if (regions.some((region) => home.regions.includes(region))) return "home";
  if (ANYWHERE.test(text) && !countries.length) return "open";
  if (countries.length || regions.length || US_STATE.test(text)) return "away";
  return ANYWHERE.test(text) ? "open" : null;
}

/** Sentences that open a job to people elsewhere, however local its location field looks. */
const OPENS =
  /(remote|hir(e|ing)|work(ing)?|open to|based|located|candidates?|contractors?|applicants?|anywhere|vaga|100%|position)[^.\n]{0,80}/gi;
/** The same without naming a place: said of the team or the job, not of the product. */
const FROM_ANYWHERE =
  /\b(work|hire|hiring|live|based|candidates|employees|remote(ly)?|team)\b[^.\n]{0,40}\b(from anywhere|anywhere in the world|anywhere|world ?-?wide|any (country|location)|across the globe|globally distributed)\b/i;
/** Sentences that close it, however open the location field looks. */
const CLOSES =
  /\b(must (be |currently )?(based|located|reside|live|resid\w+|have (the )?(legal )?right)|(authori[sz]ed|eligible|right|authori[sz]ation) to work in|only (hire|hiring|open|consider)\w*|(us|u\.s\.|usa|uk|eu|canada)[ -]?(only|based|citizens?)|citizens?(hip)?\b|security clearance|w-?2 only|headquarters: remote|remote[ (,:-]{1,3}(within |in |from )?(the )?(us|usa|u\.s\.|united states|uk|canada|eu|europe)\b)[^.\n]{0,60}/gi;

const OFFICE =
  /\bhybrid\b|\bh[ií]brid[oa]\b|\bon-?site\b|\bpresencial\b|\bin[- ]office\b|\bdays (a|per) week in\b/i;
const REMOTE = /\bremot[eoa]\w*|\bhome ?-?office\b|\bdistributed\b|\bwork from (home|anywhere)\b/i;

export type Reach = "yes" | "maybe" | "no";

/**
 * Can this be done from home? "no" only when the posting itself says so, and nothing in it says
 * otherwise. "maybe" leaves the question to Claude.
 */
export function reachOf(
  job: { title: string; location: string; description: string },
  home: Home | null,
  remoteOnly = false,
): Reach {
  const head = `${job.location}\n${job.title}`;
  // "Hybrid" beside the place settles it. Further down, only when remote is never mentioned.
  if (
    remoteOnly &&
    ((OFFICE.test(head) && !REMOTE.test(head)) ||
      (OFFICE.test(job.description) && !REMOTE.test(`${head}\n${job.description}`)))
  )
    return "no";
  if (!home) return "maybe";
  const text = job.description.slice(0, 12_000);
  const says = (pattern: RegExp, wanted: string) =>
    [...text.matchAll(pattern)].some((match) => placeOf(match[0], home) === wanted);
  const field = placeOf(head, home);
  if (field === "home" || says(OPENS, "home")) return "yes";
  const anywhere = FROM_ANYWHERE.test(text);
  // "USA Only" means it, whatever the text says about a team spread around the world.
  if (field === "away")
    return anywhere && !/\bonly\b/i.test(job.location) && !says(CLOSES, "away") ? "maybe" : "no";
  if (says(CLOSES, "away")) {
    // Without a location field, as in a post, one role may be closed and the next one open.
    if (field === null && (anywhere || placeOf(text, home) === "home")) return "maybe";
    return "no";
  }
  return field === "open" ? "yes" : "maybe";
}
