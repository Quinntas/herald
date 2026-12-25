import { applyOnLinkedIn, behindShortLink, isShortLink } from "../core/apply.ts";
import { formAddress, linkedinJobId } from "../core/fill.ts";
import type { Browsers } from "./browser.ts";
import { TaskError } from "./errors.ts";

/** The posting takes LinkedIn's own form and no other. */
export class EasyApplyOnly extends TaskError {}

const AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0";

/** One hop: where a lnkd.in link leads. */
export async function follow(short: string): Promise<string> {
  const response = await fetch(short, {
    redirect: "manual",
    headers: { "user-agent": AGENT },
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  const to = response?.headers.get("location") ?? behindShortLink((await response?.text()) ?? "");
  if (!to) throw new TaskError("That short link leads nowhere anymore. Open the posting to check");
  return to;
}

/**
 * From where an opening says to apply to the company's own page. LinkedIn shows that address only
 * to someone signed in, so its posting is read with your session. Nothing on it is pressed.
 */
export async function companyPage(
  address: string,
  read: Browsers["read"],
  fetchShort: (url: string) => Promise<string> = follow,
): Promise<string> {
  let url = address;
  for (let step = 0; step < 4; step += 1) {
    const checked = formAddress(url);
    if ("problem" in checked) throw new TaskError(checked.problem);
    url = checked.url;
    const id = linkedinJobId(url);
    if (id) {
      const page = await read((reader) => reader.get(`https://www.linkedin.com/jobs/view/${id}/`));
      if (!page || page.status === 401)
        throw new TaskError("LinkedIn asked to sign in again. Sign in from Settings");
      if (page.status !== 200)
        throw new TaskError(
          `LinkedIn did not show the posting (${page.status}). Try again in a few minutes`,
        );
      const found = applyOnLinkedIn(page.text, id);
      if (found === "easy")
        throw new EasyApplyOnly(
          "This one only takes LinkedIn's Easy Apply, which Herald leaves alone since it can get an account restricted. Open the posting to apply there",
        );
      if (!found)
        throw new TaskError(
          "LinkedIn shows no way to apply on this posting. It may be closed: open it to check",
        );
      return found.url;
    }
    if (!isShortLink(url)) return url;
    url = await fetchShort(url);
  }
  throw new TaskError("The link goes round in circles. Open the posting to check");
}
