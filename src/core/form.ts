import type { FormAnswer, FormQuestion, StriderForm } from "./types.ts";

/**
 * What makes an application form ready to send. The page uses it to mark what still needs you, and
 * the server uses it again before anything goes out, so neither can disagree with the other.
 */

/** Strider's own limits, in characters. */
export const TEXT_LIMIT: Partial<Record<FormQuestion["type"], number>> = {
  short_text: 300,
  long_text: 800,
};

export const EMPTY_ANSWER: FormAnswer = { value: null, experiences: [], from: null, basis: "" };

export const answered = ({ value }: Pick<FormAnswer, "value">) =>
  typeof value === "number" || Boolean(value?.trim());

/** Strider wants a job from your profile behind every text, every yes and every number over 0. */
export function wantsExperience(
  question: FormQuestion,
  { value }: Pick<FormAnswer, "value">,
): boolean {
  if (!question.needsExperience || !answered({ value })) return false;
  if (question.type === "boolean") return value === "yes";
  if (question.type === "numeric") return Number(value) > 0;
  return true;
}

/** What is wrong with one answer, in a few words, or null when Strider will take it. */
export function answerProblem(
  question: FormQuestion,
  answer: Pick<FormAnswer, "value" | "experiences"> | undefined,
  experiences: StriderForm["experiences"],
): string | null {
  if (!answer || !answered(answer)) return question.required ? "Needs your answer" : null;
  const { value } = answer;
  if (question.type === "boolean" && value !== "yes" && value !== "no") return "Pick yes or no";
  if (
    question.type === "numeric" &&
    (typeof value !== "number" || !Number.isFinite(value) || value < 0)
  )
    return "Write a number, 0 or more";
  const limit = TEXT_LIMIT[question.type];
  if (limit) {
    if (typeof value !== "string") return "Needs your answer";
    if (value.length > limit) return `Too long by ${value.length - limit} characters`;
  }
  const known = answer.experiences.filter((id) => experiences.some((item) => item.id === id));
  if (known.length !== answer.experiences.length) return "Pick the job this is about again";
  if (wantsExperience(question, answer) && !known.length) return "Pick the job this is about";
  return null;
}

/** For each question, what is wrong with its answer. */
export const answerProblems = (form: Pick<StriderForm, "questions" | "answers" | "experiences">) =>
  form.questions.map((question, index) =>
    answerProblem(question, form.answers[index], form.experiences),
  );

/** Why the form cannot be sent as it is, in a sentence, or null when it can. */
export function formProblem(form: StriderForm, now: number): string | null {
  if (form.blocked) return form.blocked;
  if (form.deadline !== null && form.deadline <= now)
    return "The deadline for this invitation has passed.";
  const open = answerProblems(form).filter(Boolean).length;
  return open
    ? `${open} ${open === 1 ? "question still needs" : "questions still need"} you.`
    : null;
}

/** Two askings of the same question, whatever the case, the spacing or the full stop. */
export const questionKey = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim();

const sameQuestion = (a: FormQuestion, b: FormQuestion) =>
  a.title === b.title &&
  a.description === b.description &&
  a.type === b.type &&
  a.required === b.required &&
  a.needsExperience === b.needsExperience;

export const sameQuestions = (a: FormQuestion[], b: FormQuestion[]) =>
  a.length === b.length && a.every((question, index) => sameQuestion(question, b[index]!));

/** Moves answers to a form whose questions changed. Only a question asked the same way keeps one. */
export function carryAnswers(
  from: Pick<StriderForm, "questions" | "answers">,
  to: FormQuestion[],
): FormAnswer[] {
  const left = from.questions.map((question, index) => ({
    question,
    answer: from.answers[index] ?? EMPTY_ANSWER,
  }));
  return to.map((question) => {
    const at = left.findIndex((item) => sameQuestion(item.question, question));
    return at < 0 ? EMPTY_ANSWER : left.splice(at, 1)[0]!.answer;
  });
}

/** A text over the limit ends at its last whole sentence, or is left as it is for you to cut. */
export function fitText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max).match(/^[\s\S]*[.!?](?=\s|$)/)?.[0];
  return cut && cut.length > max / 2 ? cut : text;
}
