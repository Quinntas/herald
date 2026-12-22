import { describe, expect, test } from "bun:test";
import {
  basicAnswer,
  buttonKind,
  canRedraft,
  fillProblem,
  fitValue,
  formAddress,
  isPersonal,
  isSecret,
  optionFor,
  plainLabel,
  SAYS_CLOSED,
  SAYS_SENT,
  savedAnswer,
} from "./fill.ts";
import type { FillField } from "./types.ts";

const me = {
  name: "Ana Souza Lima",
  contact: {
    email: "ana@example.com",
    phone: "+55 11 90000-0000",
    location: "Recife, Brazil",
    links: ["linkedin.com/in/ana-example", "https://github.com/ana-example", "ana.example.dev"],
  },
};
const field = (patch: Partial<FillField>): FillField => ({
  key: "h0-1",
  label: "Question",
  hint: "",
  type: "text",
  required: false,
  options: [],
  limit: null,
  value: null,
  from: null,
  basis: "",
  personal: false,
  filled: null,
  problem: null,
  ...patch,
});
const basic = (label: string, labels: string[] = [], type: FillField["type"] = "text") =>
  basicAnswer({ label, type }, labels, me);

test("answers who you are and how to reach you", () => {
  expect(basic("First Name *")).toBe("Ana");
  expect(basic("LAST NAME (required)")).toBe("Souza Lima");
  expect(basic("Name", ["Name", "Email"])).toBe("Ana Souza Lima");
  expect(basic("Name", ["Name", "Surname"])).toBe("Ana");
  expect(basic("Nome completo")).toBe("Ana Souza Lima");
  expect(basic("Email Address *")).toBe("ana@example.com");
  expect(basic("Phone")).toBe("+55 11 90000-0000");
  expect(basic("LinkedIn Profile URL")).toBe("https://linkedin.com/in/ana-example");
  expect(basic("Website")).toBe("https://ana.example.dev");
});

test("leaves alone what only looks like it", () => {
  for (const label of [
    "Company name",
    "Name of a reference",
    "Emergency contact phone",
    "Referrer's email",
    "Which city would you like to work in?",
    "Mailing address",
  ])
    expect([label, basic(label)]).toEqual([label, null]);
  expect(basic("Email", [], "check")).toBeNull();
});

test("knows what is not to be answered for you, or kept", () => {
  const asked = (label: string, type: FillField["type"] = "choice") => ({ label, type, hint: "" });
  for (const label of ["Race / Ethnicity", "Disability status", "Veteran Status", "Gênero"])
    expect([label, isPersonal(asked(label)), isSecret(asked(label))]).toEqual([label, true, false]);
  expect(isSecret(asked("CPF", "text"))).toBe(true);
  expect(isSecret(asked("Social Security Number", "text"))).toBe(true);
  expect(isPersonal(asked("I agree to the privacy policy", "check"))).toBe(true);
  for (const label of ["Languages you use", "Describe a race condition you fixed", "Page speed"])
    expect([label, isPersonal(asked(label, "long"))]).toEqual([label, false]);
});

test("picks an option only when it is clear which one", () => {
  const options = ["Yes, I am", "No", "I prefer not to say", "Brazil", "Brazil (remote)"];
  expect(optionFor(options, "yes")).toBe("Yes, I am");
  expect(optionFor(options, "BRAZIL")).toBe("Brazil");
  expect(optionFor(options, "I prefer")).toBe("I prefer not to say");
  expect(optionFor(["Java 8", "Java 17"], "Java")).toBeNull();
  expect(optionFor(["JavaScript"], "Java")).toBeNull();
  expect(fitValue({ type: "many", options: ["Go", "Rust"] }, ["go", "Zig"])).toEqual(["Go"]);
  expect(fitValue({ type: "number", options: [] }, ["about 5"])).toBeNull();
  expect(fitValue({ type: "date", options: [] }, ["2026-02-01"])).toBe("2026-02-01");
});

test("uses what you answered before, if it still fits", () => {
  const saved = [{ question: "Notice period?", value: "30 days" }];
  expect(savedAnswer(field({ label: "Notice period? *" }), saved)).toBe("30 days");
  expect(
    savedAnswer(field({ label: "Notice period?", type: "choice", options: ["None"] }), saved),
  ).toBeNull();
});

test("says what is wrong with an answer", () => {
  expect(fillProblem(field({ required: true }), null)).toBe("Needs you");
  expect(fillProblem(field({}), null)).toBeNull();
  expect(fillProblem(field({ limit: 3 }), "four")).toBe("Too long by 1");
  expect(fillProblem(field({ required: true, type: "check" }), "no")).toBe("Needs you");
  expect(fillProblem(field({ required: true }), "no")).toBeNull();
  expect(fillProblem(field({ type: "password", required: true }), null)).toMatch(/window/);
});

describe("buttons", () => {
  test("whatever may send the form counts as sending it", () => {
    for (const [label, sends, hasFields, kind] of [
      ["SUBMIT APPLICATION", false, true, "submit"],
      ["Enviar candidatura", true, true, "submit"],
      ["Done", true, true, "submit"],
      ["Apply", false, true, "submit"],
      ["Apply for this job", false, false, "open"],
      ["Next", true, true, "next"],
      ["Save and continue", true, true, "next"],
      ["Close window", false, true, "other"],
      ["Next.js", false, false, "other"],
      ["Candidate Privacy", false, false, "other"],
      ["Candidatar-se", false, false, "open"],
      ["Candidate-se", false, false, "open"],
    ] as const)
      expect([label, buttonKind(label, sends, hasFields)]).toEqual([label, kind]);
  });
});

test("tells a confirmation from an invitation to apply", () => {
  expect(SAYS_SENT.test("Thank you for applying!")).toBe(true);
  expect(SAYS_SENT.test("Your application has been received.")).toBe(true);
  expect(SAYS_SENT.test("Candidatura enviada")).toBe(true);
  expect(SAYS_SENT.test("Submit your application today")).toBe(false);
});

test("tells when the opening is gone", () => {
  for (const text of [
    "This job posting is closed and the position is probably filled.",
    "This position has been filled",
    "We are no longer accepting applications",
    "Vaga encerrada",
  ])
    expect([text, SAYS_CLOSED.test(text)]).toEqual([text, true]);
  expect(SAYS_CLOSED.test("Apply before the role closes on Friday")).toBe(false);
});

test("opens public websites only, and no page of LinkedIn but a job", () => {
  expect(formAddress(" jobs.example.com/1 ")).toEqual({ url: "https://jobs.example.com/1" });
  for (const text of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://localhost:4620",
    "http://127.0.0.1",
    "http://[::1]/",
    "https://user:pass@example.com",
    "hello there",
    "https://www.linkedin.com/in/ana-example",
  ])
    expect([text, "problem" in formAddress(text)]).toEqual([text, true]);
});

test("plain labels", () => expect(plainLabel("  Full Name *: ")).toBe("Full Name"));

test("only a text to write can be written again", () => {
  const field = (type: FillField["type"], label: string, personal = false) =>
    canRedraft({ type, label, personal });
  expect(field("long", "Cover letter")).toBe(true);
  expect(field("text", "Why do you want to work here?")).toBe(true);
  expect(field("text", "Por que você quer trabalhar aqui?")).toBe(true);
  for (const label of ["Current company", "LinkedIn Profile", "How did you hear about this job?"])
    expect([label, field("text", label)]).toEqual([label, false]);
  expect(field("choice", "Why?")).toBe(false);
  expect(field("long", "Tell us about a disability", true)).toBe(false);
});
