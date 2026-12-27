import { describe, expect, test } from "bun:test";
import { fillPrompt, formPrompt } from "./prompts.ts";
import { DEFAULT_SETTINGS } from "./store.ts";
import { booleanProblem, linkedinQuery } from "../core/boolean.ts";
import { mime } from "./google.ts";
import { applyEmails, askedEmails, extractEmails, htmlToText } from "./jobs.ts";
import { urnFromUrl } from "./linkedin.ts";
import { scanText } from "./privacy.ts";
import { nextSlot } from "./tasks.ts";

describe("privacy", () => {
  const kinds = (text: string, blocked: string[] = []) =>
    scanText(text, blocked).map((flag) => flag.kind);

  test("a clean post passes", () => {
    expect(
      kinds("We cut p95 latency from 800 ms to 120 ms in 2026 by batching writes. #backend"),
    ).toEqual([]);
  });
  test("finds emails, phones, documents and keys", () => {
    expect(kinds("write to me@example.com")).toContain("email");
    expect(kinds("call +55 11 98765-4321")).toContain("phone");
    expect(kinds("cpf 123.456.789-09")).toContain("document");
    expect(kinds("key sk-abcdefghijklmnopqrstuvwx")).toContain("secret");
    expect(kinds("token = hunter22")).toContain("secret");
  });
  test("finds private links and blocked words, ignoring case", () => {
    expect(kinds("see https://github.com/acme/api/pull/12")).toContain("link");
    expect(kinds("ran it on billing.internal:8080")).toContain("link");
    expect(kinds("shipped at ACME this week", ["acme"])).toContain("term");
  });
  test("allowed values are not flagged", () => {
    expect(scanText("send to jobs@acme.io", [], ["jobs@acme.io"])).toEqual([]);
  });
});

describe("job emails", () => {
  test("plain and obfuscated addresses", () => {
    expect(extractEmails("Apply: Jobs@Acme.io.")).toEqual(["jobs@acme.io"]);
    expect(extractEmails("hiring [at] acme [dot] com")).toEqual(["hiring@acme.com"]);
    expect(extractEmails("talent at startup dot co")).toEqual(["talent@startup.co"]);
  });
  test("skips addresses nobody reads, and text that only looks like one", () => {
    expect(extractEmails("noreply@acme.io")).toEqual([]);
    expect(extractEmails("a key differentiator@application.openai stack")).toEqual([]);
    expect(extractEmails("vagas@empresa.com.br")).toEqual(["vagas@empresa.com.br"]);
  });
  test("html becomes readable text", () => {
    const text = htmlToText("<p>Hello&nbsp;<b>world</b></p><ul><li>one</li><li>two</li></ul>");
    expect(text).toContain("Hello world");
    expect(text).toContain("one");
    expect(text).toContain("two");
  });
});

describe("publishing slot", () => {
  const at = (iso: string) => new Date(iso).getTime();
  test("later the same day when the hour is ahead", () => {
    expect(nextSlot(at("2026-12-21T07:30:00"), 9, true)).toBe(at("2026-12-21T09:00:00"));
  });
  test("next day when the hour has passed", () => {
    expect(nextSlot(at("2026-12-21T10:00:00"), 9, true)).toBe(at("2026-12-22T09:00:00"));
  });
  test("skips the weekend when asked", () => {
    // 2026-12-25 is a Friday.
    expect(nextSlot(at("2026-12-25T10:00:00"), 9, true)).toBe(at("2026-12-28T09:00:00"));
    expect(nextSlot(at("2026-12-25T10:00:00"), 9, false)).toBe(at("2026-12-26T09:00:00"));
  });
});

describe("linkedin urls", () => {
  test("feed, encoded and slug forms", () => {
    expect(
      urnFromUrl("https://www.linkedin.com/feed/update/urn:li:activity:7412345678901234567/"),
    ).toBe("urn:li:activity:7412345678901234567");
    expect(
      urnFromUrl("https://www.linkedin.com/feed/update/urn%3Ali%3Ashare%3A7412345678901234567"),
    ).toBe("urn:li:share:7412345678901234567");
    expect(
      urnFromUrl("https://www.linkedin.com/posts/someone_topic-activity-7412345678901234567-AbCd"),
    ).toBe("urn:li:activity:7412345678901234567");
    expect(urnFromUrl("https://www.linkedin.com/pulse/some-article-someone")).toBeNull();
  });
});

describe("gmail message", () => {
  test("encodes text and attachments", () => {
    const raw = mime({
      from: "me@example.com",
      to: "jobs@acme.io",
      subject: "Candidatura — Engenheiro",
      text: "Olá, segue meu currículo.",
      attachments: [
        { name: "cv.pdf", type: "application/pdf", bytes: new Uint8Array([37, 80, 68, 70]) },
      ],
    });
    expect(raw).toContain("To: jobs@acme.io");
    expect(raw).toContain("=?UTF-8?B?");
    expect(raw).toContain(Buffer.from("Olá, segue meu currículo.").toString("base64"));
    expect(raw).toContain('filename="cv.pdf"');
    expect(raw).toContain(Buffer.from([37, 80, 68, 70]).toString("base64"));
  });
});

describe("LinkedIn Boolean search", () => {
  test("plain words become an AND search, syntax is kept", () => {
    expect(linkedinQuery("senior ai  engineer")).toBe("senior AND ai AND engineer");
    expect(linkedinQuery('senior AND ("machine learning" OR llm)')).toBe(
      'senior AND ("machine learning" OR llm)',
    );
  });
  test("accepts what the help page allows", () => {
    for (const ok of [
      "senior AND ai",
      'senior AND (ai OR llm OR "machine learning") NOT (intern OR junior)',
      "(staff OR lead) AND NOT junior",
      '"founding engineer"',
      "python",
    ])
      expect(booleanProblem(ok)).toBeNull();
  });
  test("explains what LinkedIn would misread", () => {
    expect(booleanProblem("senior and ai")).toContain("AND in capitals");
    expect(booleanProblem('"founding engineer')).toBe("A quote is not closed.");
    expect(booleanProblem("(ai OR llm")).toBe("Parentheses do not match.");
    expect(booleanProblem("ai) OR (llm")).toContain("before");
    expect(booleanProblem("engineer*")).toContain("wildcards");
    expect(booleanProblem("senior AND")).toContain("nothing on one side");
    expect(booleanProblem("OR ai")).toContain("nothing on one side");
    expect(booleanProblem("+senior")).toContain("not supported");
    expect(booleanProblem('"rock and roll" AND music')).toBeNull();
  });
});

test("what you said about race, health or identity numbers stays out of both form prompts", () => {
  const settings = {
    ...DEFAULT_SETTINGS,
    strider: {
      ...DEFAULT_SETTINGS.strider,
      answers: [
        { question: "Gender", value: "SECRET-1" },
        { question: "CPF", value: "SECRET-2" },
        { question: "Notice period?", value: "30 days" },
      ],
    },
  };
  const job = { title: "Engineer", company: "Acme" };
  const form = { questions: [], answers: [], experiences: [] };
  const prompts = [
    fillPrompt(settings, [], job, "", [], { history: [], invent: false }),
    formPrompt(settings, [], job as never, "", form as never, new Set()),
  ];
  for (const { system, prompt } of prompts) {
    expect(system + prompt).toContain("30 days");
    expect(system + prompt).not.toContain("SECRET");
  }
});

test("an application goes only to an address that takes them", () => {
  for (const [text, emails] of [
    ["If you need help applying, write to reasonableaccommodations@acme.com.", []],
    [
      "Our recruiters write from @acme.com. For a disability accommodation, contact people@acme.com.",
      [],
    ],
    [
      "Report suspicious messages to trust@acme.com.\nSend your CV to jobs@acme.com",
      ["jobs@acme.com"],
    ],
    ["We welcome people with disabilities. Send your CV to talent@acme.com", ["talent@acme.com"]],
    [
      "Accommodation requests: people@acme.com.\nTo apply, email people@acme.com",
      ["people@acme.com"],
    ],
    ["To apply or ask for an accommodation, email hiring@acme.com", ["hiring@acme.com"]],
    ["Envie seu currículo para vagas@acme.com.br", ["vagas@acme.com.br"]],
  ] as const)
    expect([text, applyEmails(text)]).toEqual([text, [...emails]]);
});

test("two sentences without a space between them are no address", () => {
  for (const [text, emails] of [
    ["You have run services at scale.We are a small team.", []],
    ["Curious, and good at it.Work with us", []],
    ["It is the differentiator of the application.If you want more, see acme.com", []],
    ["Read more at acme.com or on our page at careers.acme.com", []],
    ["Write to people@acme.com.We answer everyone.", ["people@acme.com"]],
    ["Write to people@acme.com.AI use in interviews: none", ["people@acme.com"]],
    ["Write to ana at acme dot io", ["ana@acme.io"]],
  ] as const)
    expect([text, extractEmails(text)]).toEqual([text, [...emails]]);
});

test("an address counts only when the posting asks for applications there", () => {
  const asked = (text: string) => askedEmails(text).map(({ email }) => email);
  for (const text of [
    "Apply by 22 Dec: ana@acme.com, with the role in the subject.",
    "Apply on the role page, or email ana@acme.com. We read every note.",
    "How to apply\nEmail your portfolio to ana@acme.com",
    "Email ana@acme.com with a link to something you built",
    "Send three links to ana at acme dot com: GitHub and two projects",
    "Tem interesse? Mande para ana@acme.com",
    "We are ten people.\nContact: jobs@acme.com",
  ])
    expect([text, asked(text)]).toEqual([text, [expect.stringContaining("@acme.com")]]);
  for (const text of [
    "One number to pay, anywhere. Email: hello@acme.com",
    "Please apply through our careers page.If you are unsure whether a message is legitimate, contact our recruiting team at talent@acme.com",
    "Offers only originate from an @acme.com address (e.g. jsmith@acme.com). To check one, email careers@acme.com to verify it.",
    "If you have questions or need an accommodation at any step, email us at careers@acme.com",
    "If you're a recruiting agency and want to work with us, reach out to recruiting@acme.com",
    "Any questions, feel free to e-mail me at tim@acme.com",
  ])
    expect([text, asked(text)]).toEqual([text, []]);
});
