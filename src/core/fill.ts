import type {
  Contact,
  FillButton,
  FillField,
  FillSession,
  FillValue,
  SavedAnswer,
} from "./types.ts";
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
  /\b(social security|ssn|passport|cpf|cnpj|rg|sin|tax(payer)? id|national id|identity (number|card)|driver.?s? licen[cs]e|bank|iban|account number|credit card|card number|cvv|password|senha|passaporte|conta banc[aá]ria|(verification|confirmation|security|access|one-?time|\d-?digit) (pass)?code|one-?time (password|pin)|otp|c[oó]digo de (verifica|confirma|seguran)\w*)\b/i;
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

/**
 * Never made up, whoever asks: being wrong on these is not a matter of wording. Who may work
 * where or lives there, what the law wants declared, and papers somebody else gives out.
 */
const NOT_TO_INVENT =
  /\b(authori[sz](ed|ation)|right to work|work permit|visa|sponsor\w*|clearance|convict\w*|criminal|felony|background check|non-?compete|licen[cs]es?|certificat\w*|certified|degree|diploma|gpa|residen(ts?|ce|cy)|immigration|legally|eligible to|employment agreements?|(previously|ever) (been )?(worked|employed)|autoriza[cç][aã]o|visto|antecedentes)\b/i;
/** Neither are the bare facts of a CV, which the company can look up. */
const CV_FACT =
  /\b(years?|anos) (of|with|using|in|working|de|com)\b|\bhow many years\b|\bquantos anos\b|^(your )?(current|most recent|last|previous) (company|employer|(job )?title|role|position)$/i;

/** Whether Claude may make up an answer to this, when you let it. */
export const canInvent = (
  field: Pick<FillField, "type" | "label" | "personal"> & { entry?: boolean },
) =>
  !field.personal &&
  // Your jobs, schools and languages are facts, one and all.
  !field.entry &&
  ["text", "long", "number", "date", "choice", "many"].includes(field.type) &&
  !NOT_TO_INVENT.test(field.label) &&
  !CV_FACT.test(field.label);

const web = (link: string) => (/^https?:\/\//i.test(link) ? link : `https://${link}`);

/** Your name, how to reach you and your links: read off the profile, never written by a model. */
export function basicAnswer(
  field: Pick<FillField, "label" | "type"> & { autocomplete?: string },
  labels: string[],
  { name, contact }: { name: string; contact: Contact },
): string | null {
  if (!["text", "long", "email", "tel", "url"].includes(field.type)) return null;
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
  field: Pick<FillField, "label" | "type" | "options"> & { search?: boolean },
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

/**
 * The row meant by a text among what a page offers while you type. Pages write a place their own
 * way, "Recife, State of Pernambuco, Brazil" for "Recife, Brazil", so every word has to be there
 * and the shortest such row wins. One word alone fits too many: it has to be the only one.
 */
export function rowFor(rows: string[], text: string): string | null {
  const direct = optionFor(rows, text);
  if (direct) return direct;
  const wordsOf = (value: string) => same(value).split(" ").filter(Boolean);
  const wanted = wordsOf(text);
  if (!wanted.length) return null;
  const holding = rows
    .map((row) => ({ row, words: wordsOf(row) }))
    // "Recife, Pernambuco, BRA" is in Brazil: a short last word may stand for the country.
    .filter(({ words }) => {
      const code = words.at(-1) ?? "";
      return wanted.every(
        (word, index) =>
          words.includes(word) || (index > 0 && code.length === 3 && word.startsWith(code)),
      );
    })
    .sort((a, b) => a.words.length - b.words.length);
  if (wanted.length === 1) return holding.length === 1 ? (holding[0]?.row ?? null) : null;
  const [first, second] = holding;
  if (first) return first.words.length === second?.words.length ? null : first.row;
  // "Federal University of Pernambuco (UFPE)" where the page leaves the short name out.
  const within = rows.filter((row) => {
    const words = wordsOf(row);
    return words.length > 1 && words.every((word, index) => word === wanted[index]);
  });
  return within.length === 1 ? (within[0] ?? null) : null;
}

/**
 * The skill, or other name to add to a list, meant by a text. Pages say what kind of thing it is
 * in brackets, "Python (Programming Language)", and offer longer names that merely start with it.
 */
export function tagFor(tags: string[], text: string): string | null {
  const bare = (value: string) => same(value.replace(/\([^)]*\)/g, " "));
  const wanted = same(text);
  if (!wanted) return null;
  const exact = tags.find((tag) => same(tag) === wanted);
  if (exact) return exact;
  // "Go (Game)" is only Go when the text says as much.
  const alike = tags.filter((tag) => bare(tag) === (bare(text) || wanted));
  const kind = alike.filter((tag) => /\((programming|software|framework|language|.*\bdatabase)/i.test(tag)); // prettier-ignore
  const short = tags.filter((tag) => tag.match(/\(([^)]*)\)/g)?.some((it) => same(it) === wanted));
  for (const some of [kind, alike, short]) if (some.length === 1) return some[0] ?? null;
  return kind[0] ?? (alike.length || short.length ? null : rowFor(tags, text));
}

/** Whether a row starts with, or has in it, the word a text starts with. */
export const isAbout = (row: string, text: string) => {
  const [first = ""] = same(text).split(" ");
  return first.length > 1 && same(row).split(" ").includes(first);
};

/** What to type to find it: all of it, then less, since many lists know only the start. */
export function queriesFor(text: string): string[] {
  const whole = text.trim();
  const start = whole.split(/[,(–—]| - /)[0]?.trim() ?? "";
  const word = start.split(/\s+/)[0] ?? "";
  return [...new Set([whole, start, ...(word.length > 3 ? [word] : [])])].filter(Boolean);
}

/** An answer in the form the field takes, or null when it is not one the field can hold. */
export function fitValue(
  { type, options, search }: Pick<FillField, "type" | "options"> & { search?: boolean },
  values: string[],
): FillValue {
  const text = (values[0] ?? "").trim();
  if (type === "many") {
    const chosen = values.flatMap(
      (value) => optionFor(options, value) ?? (search && value.trim() ? value.trim() : []),
    );
    return chosen.length ? [...new Set(chosen)] : null;
  }
  if (!text) return null;
  // A list to search holds more than it shows at first, so what is not there may still be found.
  if (type === "choice")
    return options.length ? (optionFor(options, text) ?? (search ? text : null)) : text;
  if (type === "check") return /^(yes|no)$/i.test(text) ? text.toLowerCase() : null;
  if (type === "number") return /^-?\d+([.,]\d+)?$/.test(text) ? text.replace(",", ".") : null;
  if (type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
  if (type === "month") {
    const [, year, month] = text.match(/^(\d{4})-(\d{1,2})(?:-\d{2})?$/) ?? [];
    const [, before, after] = text.match(/^(\d{1,2})\/(\d{4})$/) ?? [];
    const at = Number(month ?? before);
    return at >= 1 && at <= 12 ? `${year ?? after}-${String(at).padStart(2, "0")}` : null;
  }
  if (type === "entry") return /^(keep|remove)$/i.test(text) ? text.toLowerCase() : null;
  if (type === "add") return /^\d$/.test(text) ? text : null;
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

const CURRENT = /\b(current(ly)?|present(ly)?|still|atual(mente)?|actual(mente)?)\b/i;
const END = /^(to|until|end(ed)?|at[eé]|fim|t[eé]rmino|hasta|fin)(?!\p{L})|\bend(ing)? date\b|\bdata (de|do) (fim|t[eé]rmino)\b/iu; // prettier-ignore

/**
 * Whether other answers settle this question, so nobody has to: its entry is to be removed, or it
 * asks when a job ended that you still have.
 */
export function isMoot(
  field: FillField,
  fields: FillField[],
  valueOf: (field: FillField) => FillValue = (it) => it.value,
): boolean {
  if (!field.entry || field.type === "entry") return false;
  const beside = fields.filter((it) => it.entry && it.section === field.section);
  return beside.some(
    (it) =>
      (it.type === "entry" && valueOf(it) === "remove") ||
      (it.type === "check" &&
        valueOf(it) === "yes" &&
        CURRENT.test(it.label) &&
        END.test(field.label) &&
        ["date", "month", "number", "text"].includes(field.type)),
  );
}

/** "Work Experience" for "Work Experience 2": the list an entry is one of. */
export const listOf = (section: string) => section.replace(/[\s#]*\d+$/, "").trim();

/** How a question is called where the same one can come up in several entries. */
export const nameOf = ({ section, entry, label }: Pick<FillField, "section" | "entry" | "label">) =>
  entry ? `${section}, ${label}` : label;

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

/** Goes through another site's account, or puts it off. */
const ASIDE = /\b(with|via|using|com|con|later|depois)\b/i;

export type AutoStep =
  | { does: "fill" }
  | { does: "press"; button: FillButton }
  | { does: "done" }
  | { does: "stop"; why: string };

/**
 * What auto apply does next. It goes on only when nothing is left to you and there is one button
 * it can mean; anything else stops it, and it never presses a button that sends twice.
 */
export function autoStep(
  session: Pick<
    FillSession,
    "phase" | "fields" | "buttons" | "says" | "yours" | "error" | "closed" | "pressed"
  >,
  /** `sent`: a button that sends was pressed. `unseen`: made-up answers you have not looked at. */
  { sent, unseen }: { sent: boolean; unseen: string[] },
): AutoStep {
  const { phase, fields, says, yours, error } = session;
  const stop = (why: string): AutoStep => ({ does: "stop", why });
  const names = (some: string[]) =>
    `${some.slice(0, 3).join(", ")}${some.length > 3 ? ` and ${some.length - 3} more` : ""}`;
  if (session.closed) return stop(error ?? "The window was closed");
  if (error) return stop(error);
  if (phase === "next" && says?.good)
    return sent ? { does: "done" } : stop("The page says it is done. Look at it before you go on");
  if (yours) return stop(yours);
  if (phase === "answers") {
    const open = fields.filter(
      (field) => !isMoot(field, fields) && (fillProblem(field, field.value) ?? field.problem),
    );
    if (open.length) return stop(`Left to you: ${names(open.map(nameOf))}`);
    const named = fields.filter((field) => field.warning);
    if (named.length) return stop(`Check what it gives away: ${names(named.map(nameOf))}`);
    if (unseen.length) return stop(`Claude made these up, so look at them first: ${names(unseen)}`);
    return { does: "fill" };
  }
  if (says) return stop(`The page says: ${says.text}`);
  const undone = fields.filter((field) => field.problem);
  if (undone.length) return stop(`Not filled in: ${names(undone.map(nameOf))}`);
  const plain = session.buttons.filter((button) => !ASIDE.test(button.label));
  for (const kind of ["submit", "next", "open"] as const) {
    // Before anything is filled in, a button that sends belongs to something else on the page.
    if (kind === "submit" && !fields.length && !session.pressed.length) continue;
    if (kind === "open" && fields.length) continue;
    const some = plain.filter((button) => button.kind === kind);
    const [button] = some;
    if (!button) continue;
    if (new Set(some.map(({ label }) => label.toLowerCase())).size > 1)
      return stop(`Choose the button to press: ${names(some.map(({ label }) => label))}`);
    // One above and one below a posting are the same. More belong to a list of openings.
    if (kind === "open" && button.times > 2)
      return stop(`This page has ${button.times} “${button.label}” buttons. Open the one you mean`);
    if (kind === "submit" && sent)
      return stop("The page does not say whether it went out. Look at it before you press again");
    return { does: "press", button };
  }
  return stop("No button leads on from here. Go on in the window, then read the page again");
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
        "Paste the address of the job (linkedin.com/jobs/view/…), of the post, or of the company's form",
    };
  return { url: url.href };
}
