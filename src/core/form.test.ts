import { expect, test } from "bun:test";
import { answerProblem, carryAnswers, EMPTY_ANSWER, formProblem, questionKey } from "./form.ts";
import type { FormAnswer, FormQuestion, StriderForm } from "./types.ts";

const ask = (over: Partial<FormQuestion> = {}): FormQuestion => ({
  title: "Years with Go?",
  description: "",
  type: "numeric",
  required: true,
  needsExperience: false,
  ...over,
});
const jobs = [{ id: "a", label: "Engineer at Acme" }];
const problem = (question: FormQuestion, value: FormAnswer["value"], experiences: string[] = []) =>
  answerProblem(question, { value, experiences }, jobs);

test("an unanswered question holds the form back only when it is required", () => {
  for (const empty of [null, "", "  "]) {
    expect(problem(ask({ type: "long_text" }), empty)).toBe("Needs your answer");
    expect(problem(ask({ type: "long_text", required: false }), empty)).toBeNull();
  }
  expect(problem(ask(), 0)).toBeNull();
});

test("each kind of question takes only its kind of answer", () => {
  expect(problem(ask({ type: "boolean" }), "maybe")).toBe("Pick yes or no");
  expect(problem(ask({ type: "boolean" }), "no")).toBeNull();
  for (const bad of ["5", -1, Number.NaN]) expect(problem(ask(), bad)).toContain("number");
  expect(problem(ask({ type: "short_text" }), "x".repeat(301))).toBe("Too long by 1 characters");
  expect(problem(ask({ type: "long_text" }), "x".repeat(800))).toBeNull();
});

test("a job is needed behind every text, every yes and every number over 0", () => {
  const linked = (type: FormQuestion["type"]) => ask({ type, needsExperience: true });
  const missing = "Pick the job this is about";
  expect(problem(linked("boolean"), "yes")).toBe(missing);
  expect(problem(linked("boolean"), "no")).toBeNull();
  expect(problem(linked("numeric"), 3)).toBe(missing);
  expect(problem(linked("numeric"), 0)).toBeNull();
  expect(problem(linked("long_text"), "I built it")).toBe(missing);
  expect(problem(linked("numeric"), 3, ["a"])).toBeNull();
  // One removed from the profile since.
  expect(problem(linked("numeric"), 3, ["gone"])).toContain("again");
});

test("a form is held back by a block, a deadline or an open question, in that order", () => {
  const form: StriderForm = {
    invitation: "1",
    deadline: 100,
    questions: [ask()],
    answers: [EMPTY_ANSWER],
    experiences: jobs,
    blocked: "Finish your profile",
    note: null,
    remindedAt: null,
  };
  expect(formProblem(form, 50)).toBe("Finish your profile");
  expect(formProblem({ ...form, blocked: null }, 100)).toContain("deadline");
  expect(formProblem({ ...form, blocked: null }, 50)).toBe("1 question still needs you.");
  const answers = [{ ...EMPTY_ANSWER, value: 4 }];
  expect(formProblem({ ...form, blocked: null, answers }, 50)).toBeNull();
});

test("when questions change, only one asked the same way keeps its answer", () => {
  const go = { ...EMPTY_ANSWER, value: 4, from: "you" as const };
  const from = { questions: [ask(), ask({ title: "On call?", type: "boolean" })], answers: [go] };
  expect(
    carryAnswers(from, [ask({ title: "New?" }), ask(), ask({ type: "short_text" }), ask()]),
  ).toEqual([EMPTY_ANSWER, go, EMPTY_ANSWER, EMPTY_ANSWER]);
});

test("the same question is recognised whatever its case and punctuation", () => {
  expect(questionKey("Are you OK with on-call?")).toBe(questionKey("are you ok with on call"));
  expect(questionKey("Years with C++?")).not.toBe(questionKey("Years with C?"));
});
