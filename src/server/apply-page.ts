import { buttonKind, formAddress } from "../core/fill.ts";
import { formIn } from "../core/tags.ts";
import type { Job } from "../core/types.ts";
import { applyEmails, extractEmails, htmlToText } from "./jobs.ts";
import { TaskError } from "./errors.ts";

/** What the page a posting links to says about applying, read without opening a browser. */
export interface ApplyPage {
  url: string;
  title: string;
  company: string;
  text: string;
  /** Where the page says to send an application. Empty when it does not take them by email. */
  emails: string[];
  /** The line that says so. */
  how: string | null;
  /** It has a form as well, or a button that leads to one. */
  form: boolean;
  /** The page only passes you on to this one. */
  onward?: string;
}

type Ask = (url: string, init?: RequestInit) => Promise<Response>;

const AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";
const MOST = 4_000_000;

/** Words that turn an address into the way to apply. */
const ASKS =
  /\b(apply|aplicar|applications?\b|candidat|inscri|inscrev|interessad|interested|cvs?\b|resumes?\b|r[eé]sum[eé]|curr[ií]cul|postul|hoja de vida)/i;
/** "Trouble applying? Write to …" is for something else. */
const HELP =
  /\b(questions?|trouble|unable|problems?|issues?|problemas?|dificuldades?)\b|\bd[uú]vidas?\b/i;

/** The addresses a page asks applications to be sent to, and the line that asks. */
export function emailsToApply(
  text: string,
  links: { href: string; label: string }[] = [],
): { emails: string[]; how: string | null } {
  const allowed = new Set(applyEmails(text));
  const emails = new Set<string>();
  let how: string | null = null;
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean); // prettier-ignore
  for (const [index, line] of lines.entries())
    for (const email of extractEmails(line)) {
      if (!allowed.has(email)) continue;
      const at = line.toLowerCase().indexOf(email);
      const near = at < 0 ? line : line.slice(Math.max(0, at - 200), at + email.length + 80);
      // "How to apply" is often a heading over the address.
      const said = line.length < 90 ? `${lines[index - 1] ?? ""}\n${near}` : near;
      if (!ASKS.test(said.replaceAll(email, " ")) || HELP.test(near)) continue;
      emails.add(email);
      how ??= near.replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 200);
    }
  for (const { href, label } of links) {
    if (!/^mailto:/i.test(href)) continue;
    const to = decoded(href.slice(7)).replace(/[?&]/g, " ");
    for (const email of applyEmails(to))
      if (ASKS.test(label) || ASKS.test(to.replaceAll(email, " "))) emails.add(email);
  }
  const [first] = emails;
  return { emails: [...emails], how: how ?? (first ? `Email ${first}` : null) };
}

const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Cloudflare hides addresses from robots by mixing each letter with the first byte. */
const unhidden = (html: string) =>
  html.replace(
    /<(a|span)\b[^>]*data-cfemail="([0-9a-f]{4,})"[^>]*>[\s\S]*?<\/\1>/gi,
    (_, _tag, hex: string) => {
      const [key = 0, ...letters] = Buffer.from(hex, "hex");
      return String.fromCharCode(...letters.map((letter) => letter ^ key));
    },
  );

interface Posting {
  title?: string;
  description?: string;
  hiringOrganization?: { name?: string } | string;
}
/** The job as the page describes it to search engines. */
function postingIn(html: string): Posting | null {
  const find = (data: unknown): Posting | null => {
    if (Array.isArray(data)) return data.map(find).find(Boolean) ?? null;
    if (!data || typeof data !== "object") return null;
    const item = data as { "@type"?: unknown; "@graph"?: unknown };
    return [item["@type"]].flat().includes("JobPosting") ? (item as Posting) : find(item["@graph"]);
  };
  for (const [, script] of html.matchAll(
    /<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi,
  ))
    try {
      const posting = find(JSON.parse(script ?? ""));
      if (posting) return posting;
    } catch {
      // Not every site writes it well.
    }
  return null;
}

const words = (value: unknown) =>
  typeof value === "string" ? htmlToText(value).replace(/\s+/g, " ").trim() : "";

/** Reads a page's own HTML. What scripts draw later is not in it. */
export function parseApplyPage(url: string, source: string): ApplyPage {
  const html = unhidden(source);
  const posting = postingIn(html);
  const shown = html.replace(
    /<(script|style|nav|footer|noscript|svg|template)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi,
    " ",
  );
  const main = shown.match(/<(main|article)\b[\s\S]*<\/\1>/i)?.[0] ?? "";
  const body = htmlToText(main).length > 300 ? main : shown.replace(/<head\b[\s\S]*?<\/head>/i, "");
  const links = [...body.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/gi)].map((match) => ({
    href: match[2]?.match(/\bhref=["']?([^"'\s>]+)/i)?.[1]?.replaceAll("&amp;", "&") ?? "",
    label: words(match[3]),
  }));
  const text = htmlToText(body);
  const organization = posting?.hiringOrganization;
  const meta = html.match(/<meta[^>]*property="og:title"[^>]*content="([^"]*)"/i)?.[1];
  return {
    url,
    title: (
      words(posting?.title) ||
      words(meta) ||
      words(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1])
    ).slice(0, 160),
    company: words(typeof organization === "object" ? organization?.name : organization).slice(
      0,
      120,
    ),
    text: text.slice(0, 20_000),
    ...emailsToApply(text, links),
    form:
      /<input\b[^>]*type=["']?file/i.test(body) ||
      formIn(body) !== null ||
      links.some(
        ({ href, label }) =>
          !/^mailto:/i.test(href) &&
          label.length <= 40 &&
          buttonKind(label, false, false) === "open",
      ),
  };
}

/**
 * Mentora Dados shows its jobs at "?vaga=4316bfced5", where a script brings them in. This asks
 * for the same list and takes the one the address names.
 */
async function fromMentora(url: string, ask: Ask): Promise<ApplyPage | null> {
  const { hostname, searchParams } = new URL(url);
  const hash = searchParams.get("vaga");
  if (!/^(www\.)?mentoradados\.com$/.test(hostname) || !hash) return null;
  const response = await ask("https://mentoradados.com/wp-admin/admin-ajax.php", {
    method: "POST",
    headers: { "user-agent": AGENT },
    body: new URLSearchParams({ action: "mentora_get_vagas", paged: "1", vaga_hash: hash }),
    signal: AbortSignal.timeout(15_000),
  });
  const answer = (await response.json().catch(() => null)) as {
    data?: { vagas?: Record<string, unknown>[] };
  } | null;
  const job = answer?.data?.vagas?.find((item) => item.hash === hash);
  if (!job) return null;
  const text = htmlToText(String(job.conteudo ?? ""));
  const link = String(job.link_aplicacao ?? "");
  const own = formAddress(String(job.permalink ?? ""));
  const to = emailsToApply(text, [{ href: link, label: "Aplicar" }]);
  const next = /^https?:/i.test(link) && !to.emails.length ? formAddress(link) : null;
  return {
    url: "url" in own ? own.url : url,
    title: words(job.titulo),
    company: words(job.empresa),
    text,
    ...to,
    form: false,
    ...(next && "url" in next ? { onward: next.url } : {}),
  };
}

/** The job with what its page adds: where to send the application, and the whole description. */
export function withPage(job: Job, description: string, page: ApplyPage) {
  const url = page.onward ?? page.url;
  const known = description.includes(page.text.slice(0, 200));
  return {
    job: {
      ...job,
      ...(page.emails.length
        ? { emails: [...new Set([...page.emails, ...job.emails])], how: page.how }
        : {}),
      form:
        url === job.url
          ? (job.form ?? null)
          : { name: formIn(url)?.name ?? new URL(url).hostname.replace(/^www\./, ""), url },
      applyPage: page.emails.length && !page.form ? ("email" as const) : ("form" as const),
    },
    description: (known ? description : `${description}\n\n${page.text}`.trim()).slice(0, 20_000),
  };
}

/** Null when there is no page to read there. Throws when it may work another time. */
export async function readApplyPage(address: string, ask: Ask = fetch): Promise<ApplyPage | null> {
  const known = await fromMentora(address, ask);
  if (known) return known;
  let url = address;
  for (let step = 0; step < 6; step += 1) {
    const checked = formAddress(url);
    if ("problem" in checked) return null;
    url = checked.url;
    const response = await ask(url, {
      redirect: "manual",
      headers: { "user-agent": AGENT, accept: "text/html", "accept-language": "en-US,en;q=0.9,pt-BR;q=0.8" }, // prettier-ignore
      signal: AbortSignal.timeout(15_000),
    });
    const to = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && to) {
      url = new URL(to, url).href;
      continue;
    }
    if (response.status === 429 || response.status >= 500)
      throw new TaskError(`${new URL(url).hostname} answered ${response.status}`);
    if (!response.ok || !/html/i.test(response.headers.get("content-type") ?? "")) return null;
    if (Number(response.headers.get("content-length") ?? 0) > MOST) return null;
    return parseApplyPage(url, (await response.text()).slice(0, MOST));
  }
  return null;
}
