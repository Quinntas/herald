import type { Job, JobReply, ReplyKind } from "../core/types.ts";
import { htmlToText } from "./jobs.ts";

/**
 * Which emails are about which application. Herald only asks Gmail for mail that names a company
 * you applied to, or that confirms an application, and settles most of it by address. Claude reads
 * what is left to say what each one means. Nothing here writes to your mailbox.
 */

export interface Mail {
  id: string;
  threadId: string;
  /** "Ana Souza <ana@acme.com>" */
  from: string;
  subject: string;
  at: number;
  text: string;
}

/** A message as Gmail returns it, only the parts used here. */
export interface GmailMessage {
  id: string;
  threadId: string;
  internalDate?: string;
  snippet?: string;
  payload?: GmailPart & { headers?: { name: string; value: string }[] };
}
interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

const decode = (data: string) => Buffer.from(data, "base64url").toString("utf8");

function textOf(part: GmailPart | undefined, type: string): string {
  if (!part) return "";
  if (part.mimeType === type && part.body?.data) return decode(part.body.data);
  return (part.parts ?? [])
    .map((inner) => textOf(inner, type))
    .filter(Boolean)
    .join("\n");
}

/** Everything under the reply is what you wrote yourself, or older mail. */
const QUOTED =
  /\n\s*(?:>.*|On .{5,120}\bwrote:|Em .{5,120}\bescreveu:|El .{5,120}\bescribi[oó]:|-{2,} ?(?:Original Message|Mensagem original|Forwarded message).*)[\s\S]*$/i;

export function readMail(message: GmailMessage): Mail {
  const header = (name: string) =>
    message.payload?.headers?.find((item) => item.name.toLowerCase() === name)?.value ?? "";
  const plain = textOf(message.payload, "text/plain");
  const text = plain.trim() || htmlToText(textOf(message.payload, "text/html"));
  return {
    id: message.id,
    threadId: message.threadId,
    from: header("from"),
    subject: header("subject"),
    at: Number(message.internalDate) || 0,
    text: (`\n${text}`.replace(/\r/g, "").replace(QUOTED, "").trim() || message.snippet) ?? "",
  };
}

export const addressOf = (from: string) =>
  (from.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? from.match(/[^\s<>]+@[^\s<>]+/)?.[0] ?? "")
    .trim()
    .toLowerCase();
const domainOf = (address: string) => address.split("@")[1] ?? "";
/** "jobs.acme.com" belongs to "acme.com". */
const within = (domain: string, other: string) => domain === other || domain.endsWith(`.${other}`);

/** Mailboxes anyone can have, so the domain says nothing about the company. */
const SHARED =
  /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail|uol|bol|terra|aol|gmx)\.|(^|\.)(linkedin\.com|greenhouse(-mail)?\.io|lever\.co|ashbyhq\.com|workable(mail)?\.com|myworkday\.com|smartrecruiters\.com|gupy\.(io|com\.br)|onstrider\.com)$/;

/** The company without what never shows up in a subject: "Acme (YC S24), Inc." is "Acme". */
export function companyName(company: string): string {
  const name = company
    .replace(/\([^)]*\)/g, " ")
    .replace(/,?\s+(inc|llc|ltd|ltda|gmbh|s\.?a|corp|co|technologies|labs?)\.?$/i, "")
    .replace(/["{}()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return name.length < 3 || /^(unknown company|confidential|stealth|startup)/i.test(name)
    ? ""
    : name;
}

/** Applied to, or on its way. Older than this, nobody answers any more. */
const OPEN_FOR = 120 * 86_400_000;
export const isApplied = (job: Job, now = Date.now()) =>
  (job.status === "sent" || job.status === "applied") &&
  (job.sentAt ?? job.foundAt) > now - OPEN_FOR;

/** Addresses you wrote to, and the domains that are the company's own. */
function addresses(job: Job) {
  const all = [job.email?.to ?? "", ...job.emails].map(addressOf).filter(Boolean);
  const domains = all.map(domainOf).filter((domain) => domain && !SHARED.test(domain));
  return { all, domains: [...new Set(domains)] };
}

const quoted = (words: string) => `"${words.replaceAll('"', " ").trim()}"`;

const CONFIRMED = [
  "application was sent to",
  "your application to",
  "your application for",
  "application received",
  "received your application",
  "thank you for applying",
  "thanks for applying",
  "recebemos sua candidatura",
  "sua candidatura",
  "obrigado por se candidatar",
];

/**
 * Gmail searches that bring mail about your applications and little else, a few companies to a
 * search. The last one brings confirmations, to notice jobs you applied to outside Herald.
 */
export function mailSearches(applied: Job[], since: number): string[] {
  const after = `after:${Math.floor(since / 1000)} -in:sent -in:drafts -in:chats -from:me`;
  const terms = applied.flatMap((job) => {
    const { all, domains } = addresses(job);
    const name = companyName(job.company);
    return [
      ...all.filter((address) => SHARED.test(domainOf(address))).map((it) => `from:${it}`),
      ...domains.map((domain) => `from:${domain}`),
      ...(name ? [`subject:${quoted(name)}`, `from:${quoted(name)}`] : []),
    ];
  });
  const unique = [...new Set(terms)];
  const searches: string[] = [];
  for (let at = 0; at < unique.length; at += 30)
    searches.push(`{${unique.slice(at, at + 30).join(" ")}} ${after}`);
  searches.push(`{${CONFIRMED.map((words) => `subject:${quoted(words)}`).join(" ")}} ${after}`);
  return searches;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const names = (text: string, name: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, "iu").test(text);

/**
 * The jobs an email could be about. By conversation or address it is certain; by the company's
 * name it is a guess for Claude to check, since the name may be an ordinary word.
 */
export function jobsFor(mail: Mail, jobs: Job[]): { jobs: Job[]; sure: boolean } {
  const thread = jobs.filter(
    (job) =>
      job.threadId === mail.threadId ||
      job.replies?.some((reply) => reply.threadId === mail.threadId),
  );
  if (thread.length) return { jobs: thread, sure: true };
  const from = addressOf(mail.from);
  const direct = jobs.filter((job) => {
    const { all, domains } = addresses(job);
    return all.includes(from) || domains.some((domain) => within(domainOf(from), domain));
  });
  if (direct.length) return { jobs: direct.slice(0, 6), sure: direct.length === 1 };
  const head = `${mail.from}\n${mail.subject}`;
  const named = jobs.filter((job) => {
    const name = companyName(job.company);
    // Short or common names count only in the subject or the sender, never deep in the text.
    return name && (names(head, name) || (name.length > 6 && names(mail.text.slice(0, 600), name)));
  });
  return { jobs: named.slice(0, 6), sure: false };
}

/**
 * Where an application stands after these emails: the last one that says something new. A receipt
 * never takes back an interview.
 */
export function stageOf(replies: JobReply[]): ReplyKind | null {
  const ordered = [...replies].sort((a, b) => a.at - b.at);
  return (ordered.findLast((reply) => reply.kind !== "received") ?? ordered.at(-1))?.kind ?? null;
}

/** "Ana Souza accepted your invitation": LinkedIn's email when someone says yes. */
export const ACCEPTED_SEARCH = (since: number) =>
  `from:linkedin.com {subject:accepted subject:aceitou subject:aceptó} after:${Math.floor(since / 1000)}`;
export const saysAccepted = (mail: Pick<Mail, "from" | "subject">, name: string) =>
  within(domainOf(addressOf(mail.from)), "linkedin.com") &&
  /\b(accepted|aceitou|acept[oó])(?!\p{L})/iu.test(mail.subject) &&
  names(mail.subject, name);
