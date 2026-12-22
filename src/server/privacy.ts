import type { PrivacyFlag } from "../core/types.ts";

/**
 * The last check before anything leaves your machine. Drafting already tells Claude to keep
 * personal data and project internals out; this catches what slips through, and an approval with
 * open flags asks you to confirm. It errs on the side of flagging.
 */

const PATTERNS: { kind: PrivacyFlag["kind"]; note: string; pattern: RegExp }[] = [
  {
    kind: "secret",
    note: "Looks like a key or token",
    pattern:
      /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|[A-Fa-f0-9]{40,})\b/g,
  },
  {
    kind: "secret",
    note: "A password or secret assignment",
    pattern: /\b(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{4,}/gi,
  },
  {
    kind: "email",
    note: "An email address",
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  },
  {
    kind: "phone",
    note: "A phone number",
    pattern: /(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,3}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}\b/g,
  },
  {
    kind: "document",
    note: "A CPF or CNPJ",
    pattern: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g,
  },
  {
    kind: "address",
    note: "An IP address",
    pattern: /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g,
  },
  {
    kind: "link",
    note: "An internal or private address",
    pattern:
      /\b(?:https?:\/\/)?(?:localhost|[\w-]+\.(?:internal|local|corp|lan)|[\w.-]+\.(?:svc\.cluster\.local))(?::\d+)?\S*/gi,
  },
  {
    kind: "link",
    note: "A link to a private repository or workspace",
    pattern:
      /https?:\/\/(?:github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues|blob|tree)\/\S+|[\w-]+\.slack\.com\/\S+|[\w-]+\.atlassian\.net\/\S+|linear\.app\/\S+|docs\.google\.com\/\S+)/gi,
  },
];

export function scanText(
  text: string,
  blockedTerms: string[],
  allow: string[] = [],
): PrivacyFlag[] {
  const flags: PrivacyFlag[] = [];
  const seen = new Set<string>();
  const allowed = new Set(allow.map((item) => item.toLowerCase()));
  const add = (flag: PrivacyFlag) => {
    const key = `${flag.kind}:${flag.match.toLowerCase()}`;
    if (seen.has(key) || allowed.has(flag.match.toLowerCase())) return;
    seen.add(key);
    flags.push(flag);
  };
  for (const { kind, note, pattern } of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const value = match[0].trim();
      // Years, versions and plain counts look like phone numbers to a regex. Keep real ones.
      if (kind === "phone" && value.replace(/\D/g, "").length < 10) continue;
      if (
        kind === "address" &&
        !value
          .split(/[.:]/)
          .slice(0, 4)
          .every((part) => Number(part) <= 255)
      )
        continue;
      add({ kind, note, match: value });
    }
  }
  const lower = text.toLowerCase();
  for (const term of blockedTerms) {
    const needle = term.trim().toLowerCase();
    if (needle.length >= 2 && lower.includes(needle)) {
      add({ kind: "term", note: "On your private list", match: term.trim() });
    }
  }
  return flags;
}

/** Plain-language rules for every prompt that writes something public. */
export function privacyRules(blockedTerms: string[]): string {
  return [
    "Privacy rules. These override everything else:",
    "- Never include personal data: no names of private people, emails, phone numbers, addresses, documents, salaries or health details.",
    "- Never include project internals: no repository names, internal service or codenames, file paths, hostnames, URLs to private systems, database or table names, customer or client names, frontier-lab names, revenue, prices, or exact metrics that are not already public.",
    "- Generalize instead: say 'a WhatsApp CRM', 'an evaluation platform', 'a payments system', 'a client'. Describe the technique and the lesson, never the business.",
    "- What went wrong inside a product is internal too: a billing or revenue mistake, an outage, a security hole, anything a customer paid, lost or saw. Tell the pattern (what kind of bug, why it hides, how to catch it) with a neutral example, never as something that happened to 'our' customers, revenue or chart.",
    "- Never include code that comes from a private repository. Write a fresh, generic snippet that shows the idea.",
    blockedTerms.length
      ? `- Never write these words or names in any form: ${blockedTerms.map((term) => `"${term}"`).join(", ")}.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}
