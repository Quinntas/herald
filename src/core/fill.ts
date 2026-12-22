import type { Contact, FillButton, FillField, FillValue, SavedAnswer } from "./types.ts";
import { questionKey } from "./form.ts";

/** What Herald can answer on any application form without asking anyone, and what it never may. */

/** "First Name *" and "First name (required)" ask the same. */
export const plainLabel = (label: string) =>
  label
    .replace(/\((required|optional|obrigat[oó]ri[oa]|opcional)\)/gi, " ")
    .replace(/[*✱•]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s:]+$/, "")
    .trim();

/** Numbers that open accounts. Typed by you each time, kept nowhere. */
const SECRET =
  /\b(social security|ssn|passport|cpf|cnpj|rg|sin|tax(payer)? id|national id|identity (number|card)|driver.?s? licen[cs]e|bank|iban|account number|credit card|card number|cvv|password|senha|passaporte|conta banc[aá]ria)\b/i;
/** About who you are, not what you do. Asked for statistics, and nobody's to guess. */
const ABOUT_YOU =
  /\b(race(?! condition)|racial|hispanic|latin[oax]|citizen(ship)?|ethnic\w*|gender|sex|sexual|pronouns?|transgender|lgbt\w*|disabilit(y|ies)|disabled|veteran|religio\w*|marital|date of birth|birth ?date|birthday|age|nationality|ra[cç]a|etnia|g[eê]nero|defici[eê]ncia|data de nascimento|estado civil|orienta[cç][aã]o)\b/i;
/** A promise made in your name. */
const PROMISE =
  /\b(i (hereby |have read |understand|agree|consent|certify|confirm|acknowledge|accept|authori[sz]e|declare|attest)|agree to|consent|privacy (policy|notice)|terms (of|and)|gdpr|lgpd|signature|attestation|acknowledge?ment|concordo|aceito|autorizo|declaro|li e|pol[ií]tica de privacidade|assinatura)/i;

type Asked = Pick<FillField, "label" | "type" | "hint">;
export const isSecret = ({ label, type }: Asked) => type === "password" || SECRET.test(label);
export const isPersonal = (field: Asked) =>
  isSecret(field) ||
  ABOUT_YOU.test(field.label) ||
  (["check", "choice"].includes(field.type) && PROMISE.test(`${field.label} ${field.hint}`)) ||
  /\b(electronic )?signature\b|\bassinatura\b/i.test(field.label);

const WRITTEN =
  /\b(why|describe|tell|explain|share|describa|descreva|conte|explique|cu[eé]nt[ae]\w*)\b|\bpor ?qu[eê]/i;

/** Whether an answer is a text to write, which Claude may write again, and not a fact or a choice. */
export const canRedraft = (field: Pick<FillField, "type" | "label" | "personal">) =>
  !field.personal &&
  (field.type === "long" || (field.type === "text" && WRITTEN.test(field.label)));

const web = (link: string) => (/^https?:\/\//i.test(link) ? link : `https://${link}`);

/** Your name, how to reach you and your links: read off the profile, never written by a model. */
export function basicAnswer(
  field: Pick<FillField, "label" | "type"> & { autocomplete?: string },
  labels: string[],
  { name, contact }: { name: string; contact: Contact },
): string | null {
  if (["choice", "many", "check", "file", "password", "date", "number"].includes(field.type))
    return null;
  const label = plainLabel(field.label).toLowerCase();
  const auto = (field.autocomplete ?? "").toLowerCase();
  const [first = "", ...rest] = name.trim().split(/\s+/);
  const last = rest.join(" ");
  const link = (test: RegExp) => contact.links.find((item) => test.test(item));
  const is = (pattern: RegExp) => pattern.test(label);
  const hasLast = labels.some((other) => /^(last|family) name|^surname|^sobrenome/i.test(other));
  const answer = (() => {
    if (auto === "given-name" || is(/^((legal|preferred) )?(first|given) name\b|^primeiro nome$/))
      return first;
    if (auto === "family-name" || is(/^(legal )?(last|family) name\b|^surname$|^sobrenome$/))
      return last;
    if (is(/^(name|nome)$/)) return hasLast ? first : name;
    if (auto === "name" || is(/^((your|legal) )?full (legal )?name$|^your name$|^nome completo$/))
      return name;
    if (is(/^(your |personal |confirm (your )?|contact )?e-?mail( address)?$/))
      return contact.email;
    if (
      is(
        /^(your |mobile |cell |contact )?(phone|telephone|mobile|telefone|celular|whatsapp)( number)?$/,
      )
    )
      return contact.phone;
    if (is(/linkedin/)) return link(/linkedin\.com/i);
    if (is(/github/)) return link(/github\.com/i);
    if (
      is(
        /^((your|personal|portfolio) )*(web ?site|portfolio|site|blog)( url| link)?$|^portfolio\b.*\b(url|link)$/,
      )
    )
      return link(/^(?!.*(linkedin|github)\.com)/i);
    if (is(/^(current |your )?(location|city|cidade)\b(?!.*\?)/)) return contact.location;
    return null;
  })();
  if (!answer?.trim()) return null;
  return contact.links.includes(answer) ? web(answer) : answer;
}

/** An answer you gave to the same question before, when it still fits this field. */
export function savedAnswer(
  field: Pick<FillField, "label" | "type" | "options">,
  saved: SavedAnswer[],
): FillValue {
  const key = questionKey(plainLabel(field.label));
  const found = saved.findLast((item) => questionKey(plainLabel(item.question)) === key);
  return found ? fitValue(field, [String(found.value)]) : null;
}

const same = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#%]+/gu, " ")
    .trim();

/** The option meant by a text, or null. A short text never picks a longer option by accident. */
export function optionFor(options: string[], text: string): string | null {
  const wanted = same(text);
  if (!wanted) return null;
  const exact = options.find((option) => same(option) === wanted);
  if (exact) return exact;
  const close = options.filter((option) => same(option).startsWith(`${wanted} `));
  return close.length === 1 ? (close[0] ?? null) : null;
}

/** An answer in the form the field takes, or null when it is not one the field can hold. */
export function fitValue(
  { type, options }: Pick<FillField, "type" | "options">,
  values: string[],
): FillValue {
  const text = (values[0] ?? "").trim();
  if (type === "many") {
    const chosen = values.flatMap((value) => optionFor(options, value) ?? []);
    return chosen.length ? [...new Set(chosen)] : null;
  }
  if (!text) return null;
  if (type === "choice") return options.length ? optionFor(options, text) : text;
  if (type === "check") return /^(yes|no)$/i.test(text) ? text.toLowerCase() : null;
  if (type === "number") return /^-?\d+([.,]\d+)?$/.test(text) ? text.replace(",", ".") : null;
  if (type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
  return text;
}

/** A box left unticked is as good as no answer. */
export const isEmpty = (value: FillValue, type?: FillField["type"]) =>
  value === null ||
  (typeof value === "string"
    ? !value.trim() || (type === "check" && value === "no")
    : !value.length);

/** What is wrong with an answer, in a few words, or null when it can be typed in. */
export function fillProblem(field: FillField, value: FillValue): string | null {
  if (field.type === "password") return field.required ? "Type it in the window" : null;
  if (isEmpty(value, field.type)) return field.required ? "Needs you" : null;
  if (field.limit && typeof value === "string" && value.length > field.limit)
    return `Too long by ${value.length - field.limit}`;
  if (field.type === "file") return null;
  const fits = fitValue(field, Array.isArray(value) ? value : [value ?? ""]);
  if (field.type === "many" && Array.isArray(value) && Array.isArray(fits))
    return fits.length === value.length ? null : "Pick from the list";
  return fits === null
    ? field.options.length
      ? "Pick from the list"
      : "Not in the right form"
    : null;
}

const SUBMIT =
  /\bsubmit\b|\bsend\b(?!.*\b(link|code|again)\b)|\bfinish\b|\benviar\b|\bfinalizar\b|\bcomplete application\b/i;
const NEXT = /^(next(?!\.)|continue|proceed|save (and|&) (continue|next)|review|pr[oó]xim\w+|continuar|avan[cç]ar|siguiente)\b/i; // prettier-ignore
const OPEN =
  /\bapply\b|\bcandidat(ar|ura|e-se|ar-se)\b|\binscrev\w+|\bpostular\w*|\bi.?m interested\b|\bstart application\b/i;

/** What a button does, from its words. Whatever may send the form counts as sending it. */
export function buttonKind(label: string, sends: boolean, hasFields: boolean): FillButton["kind"] {
  if (SUBMIT.test(label)) return "submit";
  if (NEXT.test(label)) return "next";
  if (hasFields && (sends || OPEN.test(label))) return "submit";
  return OPEN.test(label) ? "open" : "other";
}

/** The opening is gone, in the words of its own page. */
export const SAYS_CLOSED =
  /\b((job|posting|position|role|opening|vacancy|vaga)( posting)? (is|has been|was|foi|est[aá]) (now )?(closed|filled|expired|encerrada|fechada|preenchida)|no longer (accepting applications|available|open|active|exists?)|(job|page) (was )?not found|vaga encerrada)\b/i;

export const SAYS_SENT =
  /\b(thank(s| you) for (applying|your (application|interest|submission))|application (has been |was |is )?(successfully )?(received|submitted|sent|complete)|we.?ve (received|got) your application|successfully (applied|submitted)|(candidatura|inscri[cç][aã]o) (foi )?(enviada|recebida|realizada)|obrigad[oa] por se candidatar)\b/i;

/** The number of a posting on LinkedIn, from any address that shows it. */
export function linkedinJobId(url: string): string | null {
  if (!/^https?:\/\/([a-z]+\.)?linkedin\.com\/jobs\b/i.test(url)) return null;
  return (
    url.match(/\/jobs\/view\/(?:[^/?#]*-)?(\d{6,})/)?.[1] ??
    url.match(/[?&]currentJobId=(\d{6,})/)?.[1] ??
    null
  );
}

/** The address to open, or why it cannot be. A posting on LinkedIn leads on to the company's. */
export function formAddress(text: string): { url: string } | { problem: string } {
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
  } catch {
    return { problem: "That is not a web address" };
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!/^https?:$/.test(url.protocol) || url.username || !/[.:]/.test(host))
    return { problem: "That is not a web address" };
  if (/^[\d.]+$/.test(host) || host.includes(":") || /\.(local|internal|localhost)$/i.test(host))
    return { problem: "Herald only opens forms on public websites" };
  const posting = linkedinJobId(url.href);
  if (posting) return { url: `https://www.linkedin.com/jobs/view/${posting}/` };
  if (/(^|\.)linkedin\.com$/i.test(host))
    return {
      problem:
        "Paste the address of the job itself (linkedin.com/jobs/view/…), or of the company's form",
    };
  return { url: url.href };
}
