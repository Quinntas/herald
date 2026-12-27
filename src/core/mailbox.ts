/** Mailboxes for something other than applying. An application sent there is lost, or worse. */
const NOT_HIRING =
  /accommodat|accessib|adjustment|disabilit|adaapplicant|\beeoc?\b|gdpr|lgpd|\bdpo\b|dataprotection|datenschutz|fraud|phishing|scam|complian|ethics|whistle|unsubscribe/i;
/** "If you need an accommodation, write to …" gives a fitting name to a mailbox that is not. */
const ABOUT_ELSE =
  /accommodat|disabilit|special needs|adjustments?\b|privacy|personal data|fraud|scam|phishing|impersonat|suspicious/i;
const ABOUT_APPLYING =
  /\b(apply|send|submit|email|share|forward|envi[ea]r?|mand[ea]r?|encaminh\w+)\b.{0,60}\b(cv|resume|r[eé]sum[eé]|curr[ií]culo|portfolio|application|candidatura)\b|\bto apply\b/i;

/** Whether an address in a posting is there for something other than applying. */
export function wrongMailbox(email: string, posting: string): boolean {
  if (NOT_HIRING.test(email.split("@")[0] ?? "")) return true;
  const parts = posting.toLowerCase().split(email.toLowerCase()).slice(0, -1);
  let end = 0;
  // Given twice, once for applying is enough.
  return (
    parts.length > 0 &&
    parts.every((part) => {
      end += part.length;
      // The sentence it is in, without the dots inside addresses ending it.
      const before =
        posting
          .slice(Math.max(0, end - 260), end)
          .split(/[.!?]\s|\n/)
          .at(-1) ?? "";
      end += email.length;
      return ABOUT_ELSE.test(before) && !ABOUT_APPLYING.test(before);
    })
  );
}

/** What an application is made of, and the words for sending one. */
const APPLYING =
  /\b(apply|applying|aplicar|applications?\b|candidat|inscri|inscrev|interessad|interested|interesad|cvs?\b|resumes?\b|r[eé]sum[eé]|curr[ií]cul|postul|hoja de vida|portfolios?\b|cover letter)/i;
/** "Trouble applying? Write to …" is for something else, and so is telling real mail from fake. */
const HELP =
  /\b(questions?|trouble|unable|problems?|issues?|problemas?|dificuldades?|legitima\w*|verify|unsure|originate|agenc(y|ies)|only (come|contact|email|reach)\w*)\b|\bd[uú]vidas?\b/i;
const EMAIL_IT = /\b(e-?mail|write|escrev\w+|escrib\w+)( (to|us|me|para|a))*( at)?[\s:]*$/i;
const SEND_TO = /\b(send|envi[ea]r?|mand[ea]r?)\b.{0,80}\b(to|para|a)\s*$/i;
const WITH = /^[\s,(]*(with|including|your|and (tell|include|attach|send|say)|com|con)\b/i;
/** A mailbox named for hiring, given without another word: "Contact: jobs@acme.com". */
const FOR_HIRING =
  /^(jobs?|careers?|hiring|recruit\w*|recrut\w*|talent\w*|vagas?|cvs?|curr[ií]cul\w*|selec\w*|apply)([._+-]|@)/i;

/**
 * Whether these words ask for applications at the address between them. `heading` is the sentence
 * or line before, which often says what a short one is about.
 */
export function asksToApply(email: string, before: string, after: string, heading = ""): boolean {
  if (ABOUT_APPLYING.test(before)) return true;
  const said = `${before} ${after}`;
  if (HELP.test(said) || ABOUT_ELSE.test(said)) return false;
  const short = before.length < 90;
  if (short && (HELP.test(heading) || ABOUT_ELSE.test(heading))) return false;
  return (
    APPLYING.test(short ? `${heading}\n${said}` : said) ||
    (EMAIL_IT.test(before) && WITH.test(after)) ||
    SEND_TO.test(before) ||
    (short && FOR_HIRING.test(email))
  );
}

/** Why an application must not go to this recipient, or null. Whoever wrote the address in. */
export function recipientProblem(to: string, posting: string): string | null {
  const wrong = (to.match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? []).find((email) =>
    wrongMailbox(email, posting),
  );
  return wrong
    ? `${wrong} is not for applications: it takes things like accommodation requests, privacy or fraud reports. Use another address, or apply on the website`
    : null;
}
