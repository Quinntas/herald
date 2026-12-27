import { describe, expect, test } from "bun:test";
import {
  autoStep,
  basicAnswer,
  buttonKind,
  canInvent,
  canRedraft,
  fillProblem,
  fitValue,
  formAddress,
  isMoot,
  isPersonal,
  isSecret,
  listOf,
  optionFor,
  plainLabel,
  queriesFor,
  rowFor,
  SAYS_CLOSED,
  SAYS_SENT,
  savedAnswer,
  tagFor,
} from "./fill.ts";
import type { FillButton, FillField } from "./types.ts";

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
  id: "",
  section: "",
  entry: false,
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
  search: false,
  warning: null,
  filled: null,
  problem: null,
  note: null,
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

test("finds the skill meant among longer names", () => {
  const rows = ["Go (Game)", "Go (Programming Language)", "Python Tools", "Docker (Software)"];
  expect(tagFor(rows, "Go")).toBe("Go (Programming Language)");
  expect(tagFor(rows, "docker")).toBe("Docker (Software)");
  expect(tagFor(rows, "Go (Game)")).toBe("Go (Game)");
  expect(tagFor(["Artificial Intelligence (AI)", "AI Systems"], "AI")).toBe(
    "Artificial Intelligence (AI)",
  );
  expect(tagFor(["Java Servlets", "JavaScript"], "Java")).toBe("Java Servlets");
  expect(tagFor(["Rust Belt", "Rust Removal"], "Rust")).toBeNull();
  expect(tagFor(rows, "")).toBeNull();
});

test("takes a month the ways it is written", () => {
  const month = (text: string) => fitValue({ type: "month", options: [] }, [text]);
  expect(["2025-03", "2025-3", "3/2025", "2025-03-01"].map(month)).toEqual(
    Array.from({ length: 4 }, () => "2025-03"),
  );
  expect(["2025", "2025-13", "March"].map(month)).toEqual([null, null, null]);
});

test("a question another answer settles is nobody's to answer", () => {
  const job = (label: string, patch: Partial<FillField>) =>
    field({ label, entry: true, section: "Work Experience 2", required: true, ...patch });
  const to = job("To", { type: "month" });
  const from = job("From", { type: "month" });
  const here = job("I currently work here", { type: "check", value: "yes" });
  expect([to, from, here].map((it) => isMoot(it, [to, from, here]))).toEqual([true, false, false]);
  const other = { ...here, section: "Work Experience 3" };
  expect(isMoot(to, [to, other])).toBe(false);
  expect(isMoot(to, [to, { ...here, value: "no" }])).toBe(false);
  const entry = job("Keep this entry", { type: "entry", value: "remove" });
  expect([from, entry].map((it) => isMoot(it, [from, entry]))).toEqual([true, false]);
  expect([listOf("Work Experience 12"), listOf("Resume")]).toEqual(["Work Experience", "Resume"]);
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

test("finds the row a page means while you type", () => {
  const places = [
    "Recife Antigo, Recife, PE, Brazil",
    "Recife, PE, Brazil",
    "Brazil, Indiana, USA",
  ];
  expect(rowFor(places, "Recife, Brazil")).toBe("Recife, PE, Brazil");
  // One word fits several, and nothing says which.
  expect(rowFor(places, "Recife")).toBeNull();
  expect(rowFor(["UTC-03:00 Recife", "UTC+00:00 Lisbon"], "lisbon")).toBe("UTC+00:00 Lisbon");
  expect(rowFor(["São Paulo, Brazil", "Santos, Brazil"], "Sao Paulo")).toBe("São Paulo, Brazil");
  expect(rowFor(["Springfield, IL, USA", "Springfield, MA, USA"], "Springfield, USA")).toBeNull();
  expect(rowFor(["Recife, PE, BRA", "Recife, Jussara, Bahia, BRA"], "Recife, Brazil")).toBe(
    "Recife, PE, BRA",
  );
  expect(rowFor(["Recife, PE, BRA"], "Recife, Portugal")).toBeNull();
  expect(rowFor(["Ohio State University"], "Oxford University")).toBeNull();
  expect(queriesFor("Recife, Brazil")).toEqual(["Recife, Brazil", "Recife"]);
  expect(queriesFor("Go")).toEqual(["Go"]);
});

test("a list to search takes an answer it does not show yet", () => {
  const list = { type: "choice" as const, options: ["Argentina", "Brazil"] };
  expect(fitValue(list, ["Chile"])).toBeNull();
  expect(fitValue({ ...list, search: true }, ["Chile"])).toBe("Chile");
});

test("never makes up what has to be true", () => {
  const may = (label: string, type: FillField["type"] = "text", personal = false) =>
    canInvent({ label, type, personal });
  for (const label of [
    "Tell us about a conflict",
    "What did you like in your last role?",
    "Notice period",
    "How did you hear about us?",
  ])
    expect([label, may(label)]).toEqual([label, true]);
  for (const label of [
    "Are you authorized to work in the US?",
    "Will you require sponsorship?",
    "Have you ever been convicted of a crime?",
    "Highest degree",
    "Certifications and certificates",
    "Are you a Singapore permanent resident?",
    "Have you previously worked at Acme?",
    "How many years of Python do you have?",
    "Years of experience with Go",
    "Current company",
  ])
    expect([label, may(label)]).toEqual([label, false]);
  expect(may("Gender", "choice", true)).toBe(false);
  expect(may("Resume", "file")).toBe(false);
});

describe("auto apply", () => {
  const button = (label: string, kind: FillButton["kind"], times = 1): FillButton => ({
    key: label,
    label,
    kind,
    times,
  });
  const session = {
    phase: "next" as const,
    fields: [field({ value: "x", filled: true })],
    buttons: [] as FillButton[],
    says: null,
    yours: null,
    error: null,
    closed: false,
    pressed: ["Next"],
  };
  const fresh = { sent: false, unseen: [] };
  const step = (patch: object, state = fresh as Parameters<typeof autoStep>[1]) => {
    const next = autoStep({ ...session, ...patch }, state);
    return next.does === "press" ? next.button.label : next.does;
  };

  test("goes on when one button is meant", () => {
    const google = button("Continue with Google", "next");
    expect(step({ buttons: [button("Next", "next"), google] })).toBe("Next");
    expect(step({ buttons: [button("Next", "next"), button("Submit", "submit")] })).toBe("Submit");
    expect(step({ fields: [], pressed: [], buttons: [button("Apply", "open", 2)] })).toBe("Apply");
    expect(step({ phase: "answers" })).toBe("fill");
    expect(step({ says: { good: true, text: "" } }, { ...fresh, sent: true })).toBe("done");
  });

  test("stops at anything else", () => {
    const submit = [button("Submit", "submit")];
    for (const [patch, state] of [
      [{ closed: true, buttons: submit }],
      [{ error: "It failed", buttons: submit }],
      [{ yours: "A captcha", buttons: submit }],
      [{ says: { good: false, text: "Wrong" }, buttons: submit }],
      [{ says: { good: true, text: "Thank you" }, buttons: submit }],
      [{ buttons: submit }, { ...fresh, sent: true }],
      [{ buttons: [...submit, button("Send", "submit")] }],
      [{ fields: [field({ problem: "Not kept" })], buttons: submit }],
      [{ fields: [], pressed: [], buttons: submit }],
      [{ fields: [], pressed: [], buttons: [button("Apply", "open", 3)] }],
      [{ phase: "answers", fields: [field({ required: true })] }],
      [{ phase: "answers", fields: [field({ value: "x", warning: "Says “x”" })] }],
      [{ phase: "answers" }, { ...fresh, unseen: ["Why?"] }],
      [{}],
    ] as [object, Parameters<typeof autoStep>[1]?][])
      expect([patch, step(patch, state)]).toEqual([patch, "stop"]);
  });
});
