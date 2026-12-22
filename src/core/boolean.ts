/**
 * LinkedIn's Boolean search, as its help page describes it: AND, OR and NOT in capitals, "quotes"
 * for an exact phrase, parentheses to group. Evaluated quotes first, then parentheses, NOT, AND,
 * OR. There are no wildcards, and + - { } [ ] < > are not supported.
 */

const OPERATOR = /^(AND|OR|NOT)$/;

/** Splits a query into phrases, parentheses and words, so quoted text is never read as syntax. */
function tokens(query: string): string[] {
  return query.match(/"[^"]*"?|\(|\)|[^\s()"]+/g) ?? [];
}

/** What is wrong with a search, in a sentence, or null when LinkedIn will read it as meant. */
export function booleanProblem(query: string): string | null {
  const text = query.trim();
  if (!text) return null;
  if ((text.match(/"/g) ?? []).length % 2) return "A quote is not closed.";
  const parts = tokens(text);
  let depth = 0;
  for (const part of parts) {
    if (part === "(") depth += 1;
    if (part === ")") depth -= 1;
    if (depth < 0) return "A ) comes before its (.";
  }
  if (depth) return "Parentheses do not match.";
  if (/\(\s*\)/.test(text)) return "Empty parentheses.";
  const bare = parts.filter((part) => !part.startsWith('"'));
  if (bare.some((part) => part.includes("*")))
    return "LinkedIn has no wildcards. Write each form and join them with OR.";
  if (bare.some((part) => /[{}[\]<>]/.test(part)))
    return "LinkedIn ignores { } [ ] < >. Group with parentheses.";
  if (bare.some((part) => /^[+-]/.test(part))) return "+ and - are not supported. Use AND and NOT.";
  const lower = bare.find((part) => /^(and|or|not)$/i.test(part) && !OPERATOR.test(part));
  if (lower)
    return `Write ${lower.toUpperCase()} in capitals, or LinkedIn searches for the word “${lower}”.`;
  for (const [i, part] of parts.entries()) {
    if (!OPERATOR.test(part)) continue;
    const before = parts[i - 1];
    const after = parts[i + 1];
    const startsGroup = before === undefined || before === "(" || OPERATOR.test(before);
    const endsGroup =
      after === undefined || after === ")" || (OPERATOR.test(after) && after !== "NOT");
    // NOT may open a clause ("NOT intern", "AND NOT junior"); AND and OR need words on both sides.
    if (endsGroup || (part !== "NOT" && startsGroup)) return `${part} has nothing on one side.`;
  }
  return null;
}

/** Plain words ("senior ai engineer") become an AND search; anything with syntax is kept as written. */
export function linkedinQuery(search: string): string {
  if (/\b(AND|OR|NOT)\b|["()]/.test(search)) return search.trim();
  return search.trim().split(/\s+/).join(" AND ");
}
