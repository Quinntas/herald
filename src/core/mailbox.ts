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

/** Why an application must not go to this recipient, or null. Whoever wrote the address in. */
export function recipientProblem(to: string, posting: string): string | null {
  const wrong = (to.match(/[^\s<>,;"']+@[^\s<>,;"']+/g) ?? []).find((email) =>
    wrongMailbox(email, posting),
  );
  return wrong
    ? `${wrong} is not for applications: it takes things like accommodation requests, privacy or fraud reports. Use another address, or apply on the website`
    : null;
}
