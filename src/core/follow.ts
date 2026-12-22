import type { EngageKind } from "./types.ts";

/**
 * Turns what you paste into the page Herald reads: a company, a topic, someone's post, a
 * newsletter or an article. `problem` says why an address cannot be used.
 */
export function followPage(
  input: string,
  kind: EngageKind,
): { path: string; problem: null } | { path: null; problem: string } {
  const path = input
    .trim()
    .replace(/^(?:https?:\/\/)?(?:[\w-]+\.)?linkedin\.com\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+|\/+$/g, "");
  const no = (problem: string) => ({ path: null, problem });
  if (!path) return no("Paste the address of a LinkedIn page");
  if (path.startsWith("in/"))
    return no("LinkedIn hides profiles from visitors. Paste one of their posts instead");
  if (kind === "article") {
    if (/^newsletters\/[\w%-]+-\d{12,}$/.test(path)) return { path, problem: null };
    if (/^pulse\/[\w%.-]+$/.test(path))
      return { path: `https://www.linkedin.com/${path}`, problem: null };
    return no("Paste a newsletter or an article from LinkedIn");
  }
  const company = path.match(/^(?:company|showcase|school)\/[\w%.-]+/)?.[0];
  if (company) return { path: company, problem: null };
  if (/^top-content\/[\w-]+(?:\/[\w-]+)*$/.test(path)) return { path, problem: null };
  if (/^posts\/[\w%.-]+$/.test(path))
    return { path: `https://www.linkedin.com/${path}`, problem: null };
  return no("Paste a company page, a topic page or someone's post from LinkedIn");
}

/** "company/nvidia-ai" reads as "nvidia ai". */
export const pageName = (path: string): string =>
  decodeURIComponent(path.split("/").filter(Boolean).pop() ?? path)
    .replace(/_.*$/, "")
    .replace(/-(?:\d{12,}|activity.*)$/, "")
    .replaceAll("-", " ");

export const pageKind = (path: string): string =>
  path.startsWith("company/")
    ? "Company"
    : path.startsWith("top-content/")
      ? "Topic"
      : path.startsWith("newsletters/")
        ? "Newsletter"
        : path.includes("/posts/")
          ? "Person"
          : path.includes("/pulse/")
            ? "Article"
            : "Page";
