/** One address per post or article: no country host, no tracking. */
export function cleanUrl(url: string): string | null {
  const plain = url.replaceAll(/%3A/gi, ":").replaceAll(/%2F/gi, "/");
  const feed = plain.match(/linkedin\.com\/feed\/update\/(urn:li:(?:activity|share|ugcPost):\d+)/i);
  if (feed) return `https://www.linkedin.com/feed/update/${feed[1]}`;
  const path = plain.match(
    /linkedin\.com\/(posts\/[\w%.-]+-(?:activity|share|ugcPost)-\d{19}(?:-[\w-]+)?|pulse\/[\w%.-]+)/i,
  )?.[1];
  // linkedin.com/pulse/topics is a listing, not an article.
  if (!path || /^pulse\/topics\b/.test(path)) return null;
  return `https://www.linkedin.com/${path}`;
}

/** The post on LinkedIn an address you pasted opens, without what the share link adds about you. */
export function postAddress(text: string): string | null {
  const url = URL.parse(/^https?:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
  if (!url || !/(^|\.)linkedin\.com$/.test(url.hostname)) return null;
  return /^\/(posts|feed\/update)\//.test(url.pathname) ? cleanUrl(url.href) : null;
}
