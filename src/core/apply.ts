import { formAddress, linkedinJobId } from "./fill.ts";
import { formIn } from "./tags.ts";
import type { Job } from "./types.ts";

/** Where an opening is applied to, when it is not by email. */

/** People's own pages, and places nobody applies at. */
const ELSEWHERE =
  /(^|\.)(youtube\.com|youtu\.be|instagram\.com|facebook\.com|twitter\.com|x\.com|tiktok\.com|threads\.net|t\.me|wa\.me|whatsapp\.com|github\.com|calendly\.com)$/i;
const ASKS =
  /\b(appl(y|ication|ications)|candidat\w*|inscri\w*|inscrev\w*|vagas?|register|form|formul[aá]rio|submit|openings?|positions?|job|link)\b/i;

const isShort = (url: string) => /^https?:\/\/lnkd\.in\//i.test(url);
export { isShort as isShortLink };

/** The links in a text that lead to an application, the way the text presents them. */
function linksIn(text: string, askedOnly: boolean): string[] {
  return [...text.matchAll(/(?:https?:\/\/|\bwww\.|\blnkd\.in\/)[^\s<>()"'“”]+/gi)].flatMap(
    (match) => {
      const raw = match[0].replace(/[.,;:!?\]]+$/, "");
      const address = formAddress(raw);
      if ("problem" in address || ELSEWHERE.test(new URL(address.url).hostname)) return [];
      // In a whole post, only a link the words before it are about.
      const before = text.slice(Math.max(0, match.index - 120), match.index);
      return askedOnly && !ASKS.test(before) ? [] : [address.url];
    },
  );
}

/**
 * The address to start from, or null when there is none and applying is a message or a comment.
 * It may still be a short link or a LinkedIn posting, which lead on to the company's form.
 */
export function applyAddress(
  job: Pick<Job, "source" | "url" | "how" | "form" | "strider" | "easyApply" | "applyPage">,
  description: string,
): string | null {
  if (job.strider || job.applyPage === "email") return null;
  if (job.form) return job.form.url;
  const said = [...linksIn(job.how ?? "", false), ...linksIn(description, true)];
  const known = said.find((url) => formIn(url));
  if (job.source === "linkedin-posts") return known ?? said[0] ?? null;
  if (job.easyApply) return known ?? null;
  const own = formAddress(job.url);
  return "url" in own ? own.url : null;
}

/**
 * The opening's own page, when `job.url` is only someone's post about it on LinkedIn. Null when
 * the post is all there is.
 */
export const openingPage = (job: Job, description: string): string | null =>
  job.source === "linkedin-posts"
    ? (job.form?.url ?? applyAddress({ ...job, applyPage: undefined }, description))
    : null;

/** What LinkedIn's page of one posting says about applying. It has other postings' data too. */
export function applyOnLinkedIn(html: string, id: string): { url: string } | "easy" | null {
  // The page keeps its data as text inside text, so every quote comes with backslashes.
  const page = html
    .replace(/\\+u002[fF]/g, "/")
    .replace(/\\+"/g, '"')
    .replace(/\\+\//g, "/");
  const own = page.match(new RegExp(`"jobId":"?${id}"?,"offsiteApplyUrl":"([^"]+)"`))?.[1];
  const link = page.match(/href="https:\/\/www\.linkedin\.com\/safety\/go\/?\?url=([^"&]+)[^>]*aria-label="Apply\b/)?.[1]; // prettier-ignore
  const text = own ? own.replace(/\\+u0026/g, "&").replaceAll("&amp;", "&") : link && decode(link);
  if (text) {
    const address = formAddress(text);
    if ("url" in address && !linkedinJobId(address.url)) return address;
  }
  return /"isOnsiteApply":true/.test(page) || page.includes(`/jobs/view/${id}/apply/`)
    ? "easy"
    : null;
}

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Where a lnkd.in link leads: LinkedIn shows a page with the address before letting you go. */
export function behindShortLink(html: string): string | null {
  const link =
    html.match(/<a[^>]*external_url_click[^>]*href="([^"]+)"/)?.[1] ??
    html.match(/<a[^>]*href="([^"]+)"[^>]*external_url_click/)?.[1];
  return link?.replaceAll("&amp;", "&") ?? null;
}
