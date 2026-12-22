import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firefox, type Browser, type BrowserContext } from "playwright";
import type { Connections, FormAnswer, Job } from "../core/types.ts";
import { Browsers } from "./browser.ts";
import { openDb } from "./db/client.ts";
import { firefoxLinkedInSession, firefoxStriderSession } from "./firefox.ts";
import { DEFAULT_SETTINGS, Store } from "./store.ts";
import { StriderSignedOut, submitForm, type StriderCall } from "./strider.ts";
import { Tasks } from "./tasks.ts";

const HOUR = 3_600_000;
const ID = "strider:inv-1";

interface RawAnswer {
  value: string | number | null;
  linkedWorkExperienceIds: string[];
}

/** Strider as its website sees it: one invitation, and the rules its server applies. */
class FakeStrider {
  percentage = 100;
  status = "pending";
  submittedAt: string | null = null;
  improvements: object | null = null;
  deadline = Date.now() + 48 * HOUR;
  answers: RawAnswer[] | null = null;
  submissions = 0;
  calls: string[] = [];
  signedOut = false;
  /** What happens to the submission: taken, taken but the reply is lost, refused, or ignored. */
  submit: "ok" | "lost" | "refused" | "ignored" = "ok";
  /** Changes what is saved, the way a server that cleans up text would. */
  mangle = (answers: RawAnswer[]) => answers;
  questions = [
    { title: "On-call?", type: "boolean", required: true, workExperienceRequired: false },
    { title: "Years with Go?", type: "numeric", required: true, workExperienceRequired: true },
    { title: "Anything else?", type: "long_text", required: false, workExperienceRequired: false },
  ];

  private get detail() {
    return {
      id: "inv-1",
      status: this.status,
      createdAt: new Date().toISOString(),
      deadlineAt: new Date(this.deadline).toISOString(),
      firstViewedAt: null,
      startedFillingAt: null,
      submittedAt: this.submittedAt,
      declinedAt: null,
      screening: { id: "scr-1", questions: this.questions },
      screeningAnswers: this.answers,
      profileImprovements: this.answers && this.improvements,
      englishCheck: { status: "current" },
      payRateWarning: null,
      jobDescription: {
        title: "Backend Engineer",
        detailedRequirements: "<ul><li>Go in production</li></ul>",
        requiredSkills: [{ id: "1", label: "Go" }],
        processSteps: [{ name: "Intro call", timing: "30 minutes" }],
      },
    };
  }

  call: StriderCall = async (method, path, body) => {
    if (this.signedOut) throw new StriderSignedOut("Sign in to Strider in Settings first");
    this.calls.push(`${method} ${path}`);
    const ok = (json: unknown = null) => ({ status: 200, json: structuredClone(json) });
    const own = "profile/me/";
    if (path === "profile")
      return ok({
        profile: {
          id: "me",
          fulfillment: { percentage: this.percentage },
          experiencesHistory: [
            {
              id: "exp-1",
              title: "Engineer",
              experienceOrganization: { name: "Acme" },
              startDate: "2021-02-01T00:00:00Z",
              endDate: null,
            },
          ],
        },
      });
    if (path === `${own}job-opportunities`)
      return ok([
        { id: "inv-1", status: this.status, deadlineAt: this.detail.deadlineAt, createdAt: null },
      ]);
    if (path === `${own}job-opportunities/inv-1`) return ok(this.detail);
    const step = `${method} ${path.replace(`${own}screening-assignments/scr-1/`, "")}`;
    if (step === "PATCH views" || step === "PATCH fills") return ok();
    if (step === "PATCH answers") {
      const { answers } = body as { answers: RawAnswer[] };
      if (this.submittedAt) return { status: 409, json: null };
      if (answers.length !== this.questions.length) return { status: 422, json: null };
      this.answers = this.mangle(structuredClone(answers));
      return ok();
    }
    if (step === "POST submissions") {
      if (this.submittedAt)
        return { status: 409, json: { message: "Screening assignment already submitted." } };
      if (this.submit === "refused") return { status: 500, json: null };
      if (this.submit === "ignored") return ok();
      this.submissions += 1;
      this.submittedAt = new Date().toISOString();
      this.status = "awaiting_review";
      if (this.submit === "lost") throw new Error("The connection dropped");
      return ok();
    }
    return { status: 404, json: null };
  };
}

const folder = mkdtempSync(join(tmpdir(), "herald-strider-"));
let db: Awaited<ReturnType<typeof openDb>>;
let store: Store;
let tasks: Tasks;
let strider: FakeStrider;
let mail: { subject: string; text: string }[];
let asked: { system: string; prompt: string }[];
let draft: object[];
let written = { text: "", check: "" };
let sessions: { signedIn: boolean };

/** What Claude gives back: it knows the years, and leaves on-call to the user. */
const DRAFT = [
  { number: 1, source: "", known: false, value: "yes", experiences: [], why: "Not in the CV" },
  { number: 2, source: "Go, 2021 to now", known: true, value: "5", experiences: [1], why: "2021+" },
];

beforeAll(async () => {
  db = await openDb({ url: join(folder, "test.db") });
});
afterAll(() => {
  db.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});

beforeEach(async () => {
  store = new Store(db);
  store.connections = async () => ({}) as Connections;
  await store.db.run("delete from jobs");
  await store.db.run("delete from meta");
  await store.saveSettings({ ...DEFAULT_SETTINGS, cvs: [] });
  strider = new FakeStrider();
  mail = [];
  asked = [];
  draft = DRAFT;
  sessions = { signedIn: true };
  tasks = new Tasks({
    store,
    appUrl: "http://localhost:4620",
    browsers: {
      strider: sessions,
      askStrider: async (work: (call: StriderCall) => Promise<unknown>) => {
        try {
          return await work(strider.call);
        } catch (error) {
          if (error instanceof StriderSignedOut) sessions.signedIn = false;
          throw error;
        }
      },
    },
    google: {
      session: async () => ({ email: "me@example.com" }),
      canRead: async () => false,
      send: async (message: { subject: string; text: string }) => {
        mail.push(message);
        return { threadId: "t-1" };
      },
    },
    llm: {
      mode: "cli",
      ask: async (ask: { system: string; prompt: string }) => {
        asked.push(ask);
        if (ask.prompt.includes("=== The question")) return written;
        return { score: 82, fit: "Go in production", answers: draft };
      },
    },
  } as unknown as ConstructorParameters<typeof Tasks>[0]);
});

const job = async () => {
  const found = await store.job(ID);
  if (!found?.job.strider) throw new Error("The invitation is not in Herald");
  return { ...found.job, strider: found.job.strider };
};
const check = () => tasks.run("strider", { manual: true });
const edit = (index: number, value: FormAnswer["value"], experiences: string[] = []) =>
  tasks.updateStrider(ID, [
    { index, question: strider.questions[index]?.title ?? "", value, experiences },
  ]);
const approve = async () => {
  const { questions, answers } = (await job()).strider;
  await tasks.approveStrider(ID, { questions: questions.map((item) => item.title), answers });
  await settled();
};
/** Until the approved form has gone out or come back. */
const settled = async () => {
  for (let wait = 0; wait < 400; wait += 1) {
    if (!["scheduled", "sending"].includes((await job()).status)) return;
    await Bun.sleep(25);
  }
};
const writes = () => strider.calls.filter((call) => !call.startsWith("GET"));

test("a new invitation comes in drafted, with what the CV does not say left open, and nothing is sent", async () => {
  await check();
  const { status, score, strider: form, url, emails } = await job();
  expect({ status, score, url, emails }).toEqual({
    status: "drafted",
    score: 82,
    url: "https://app.onstrider.com/job-opportunities/inv-1",
    emails: [],
  });
  // Claude wrote "yes" while saying it does not know. That is a guess, and it is dropped.
  expect(form.answers.map(({ value, from }) => [value, from])).toEqual([
    [null, null],
    [5, "cv"],
    [null, null],
  ]);
  expect(form.answers[1]?.experiences).toEqual(["exp-1"]);
  expect(form.experiences).toEqual([{ id: "exp-1", label: "Engineer at Acme (Feb 2021 to now)" }]);
  expect(mail).toHaveLength(1);
  expect(mail[0]?.subject).toContain("answer by");
  expect(mail[0]?.text).toContain("1 question needs you");
  expect(writes()).toEqual([]);

  // Looking again changes nothing, asks Claude nothing and writes no second email.
  await check();
  expect(asked).toHaveLength(1);
  expect(mail).toHaveLength(1);
});

test("a form with an open question cannot be approved", async () => {
  await check();
  await expect(approve()).rejects.toThrow("1 question still needs you");
  expect((await job()).status).toBe("drafted");
  expect(writes()).toEqual([]);
});

test("once approved it goes out exactly as shown, once, and your answer is kept for the next form", async () => {
  await check();
  await edit(0, "no");
  await approve();
  expect((await job()).status).toBe("sent");
  expect(strider.submissions).toBe(1);
  expect(strider.answers).toEqual([
    { value: "no", linkedWorkExperienceIds: [] },
    { value: 5, linkedWorkExperienceIds: ["exp-1"] },
    { value: null, linkedWorkExperienceIds: [] },
  ]);
  expect(writes().map((call) => call.replace(/ .*\//, " "))).toEqual([
    "PATCH views",
    "PATCH fills",
    "PATCH answers",
    "POST submissions",
  ]);
  expect((await store.settings()).strider.answers).toEqual([{ question: "On-call?", value: "no" }]);
  await expect(edit(0, "yes")).rejects.toThrow("already went out");
  await expect(approve()).rejects.toThrow("already went out");

  // The next form gets it, marked as an answer from before.
  await store.db.run("delete from jobs");
  strider = new FakeStrider();
  draft = [
    { ...DRAFT[0], source: "answered before", known: true, value: "no" },
    DRAFT[1] as object,
  ];
  await check();
  expect(asked.at(-1)?.system).toContain("On-call?\n  no");
  expect((await job()).strider.answers[0]).toMatchObject({ value: "no", from: "saved" });
});

test("a redraft leaves your own answers alone", async () => {
  await check();
  await edit(1, 7, ["exp-1"]);
  await tasks.draftStrider(ID);
  expect((await job()).strider.answers[1]).toMatchObject({ value: 7, from: "you" });
  expect(asked.at(-1)?.prompt).not.toContain("Years with Go?");
});

test("writes a text you ask for, which a redraft leaves alone and the next form does not get", async () => {
  strider.questions.push({ title: "Any disability?", type: "short_text", required: false, workExperienceRequired: false }); // prettier-ignore
  await check();
  written = { text: "I keep a Go ledger running.", check: "Say if you still do" };
  expect(await tasks.writeStrider(ID, 2, "Anything else?", "go ledger")).toEqual(written);
  expect(asked.at(-1)?.prompt).toContain("so far\ngo ledger");
  // It is on the form once you leave it there.
  expect((await job()).strider.answers[2]?.value).toBeNull();
  await edit(2, written.text);
  expect((await job()).strider.answers[2]).toMatchObject({ from: "written", value: written.text });

  const count = asked.length;
  await expect(tasks.writeStrider(ID, 0, "On-call?", "")).rejects.toThrow("nothing to write");
  await expect(tasks.writeStrider(ID, 2, "Another?", "")).rejects.toThrow("questions changed");
  await expect(tasks.writeStrider(ID, 3, "Any disability?", "yes")).rejects.toThrow("yours");
  expect(asked).toHaveLength(count);

  await tasks.draftStrider(ID);
  expect((await job()).strider.answers[2]?.value).toBe(written.text);
  await edit(0, "no");
  await approve();
  expect(strider.answers?.[2]?.value).toBe(written.text);
  expect((await store.settings()).strider.answers).toEqual([{ question: "On-call?", value: "no" }]);
});

test("an approval counts only for what was on the screen", async () => {
  await check();
  await edit(0, "no");
  const { questions, answers } = (await job()).strider;
  await edit(0, "yes");
  await expect(
    tasks.approveStrider(ID, { questions: questions.map((item) => item.title), answers }),
  ).rejects.toThrow("changed while you were looking");
  expect(writes()).toEqual([]);
});

const ready = async () => {
  await check();
  await edit(0, "no");
};

test("questions that changed since the approval stop it, and come back for review", async () => {
  await ready();
  strider.questions[1] = { ...strider.questions[1]!, title: "Years with Rust?" };
  await approve();
  const { status, error, strider: form } = await job();
  expect(status).toBe("failed");
  expect(error).toContain("changed the questions");
  expect(form.questions[1]?.title).toBe("Years with Rust?");
  expect(form.answers.map((answer) => answer.value)).toEqual(["no", null, null]);
  expect(writes()).toEqual([]);
});

test("one you already answered on Strider is not sent again", async () => {
  await ready();
  strider.submittedAt = new Date().toISOString();
  strider.status = "awaiting_review";
  await approve();
  expect((await job()).status).toBe("sent");
  expect(writes()).toEqual([]);
});

test("a lost reply is looked up, not sent twice", async () => {
  await ready();
  strider.submit = "lost";
  await approve();
  expect((await job()).status).toBe("sent");
  expect(strider.submissions).toBe(1);
});

test("answers saved differently are not submitted", async () => {
  await ready();
  strider.mangle = (answers) => answers.map((answer) => ({ ...answer, value: "yes" }));
  await approve();
  expect(await job()).toMatchObject({ status: "failed" });
  expect((await job()).error).toContain("Nothing was sent");
  expect(writes().some((call) => call.endsWith("submissions"))).toBe(false);
});

test("Strider asking for profile changes after the answers stops before the submission", async () => {
  await ready();
  strider.improvements = { skills: ["Go"] };
  await approve();
  expect((await job()).error).toContain("improve your profile");
  expect(writes().some((call) => call.endsWith("submissions"))).toBe(false);
});

test("a submission Strider refuses is reported to you, and not tried again", async () => {
  await ready();
  strider.submit = "refused";
  await approve();
  expect((await job()).status).toBe("failed");
  expect(mail.at(-1)?.subject).toContain("not sent");
  expect(writes().filter((call) => call.endsWith("submissions"))).toHaveLength(1);
});

test("a submission that never shows up is waited for, then left to you, and sent only once", async () => {
  await ready();
  strider.submit = "ignored";
  const waits: number[] = [];
  const { strider: form } = await job();
  await expect(submitForm(strider.call, form, async (ms) => void waits.push(ms))).rejects.toThrow(
    "did not confirm",
  );
  expect(waits).toEqual([2_000, 5_000]);
  expect(writes().filter((call) => call.endsWith("submissions"))).toHaveLength(1);
});

test("a closed invitation leaves the list, and one you answered yourself counts as applied", async () => {
  await check();
  strider.status = "expired";
  await check();
  expect(await job()).toMatchObject({ status: "dismissed" });
  expect((await job()).strider.blocked).toContain("closed");

  await store.db.run("delete from jobs");
  strider = new FakeStrider();
  await check();
  strider.status = "awaiting_review";
  strider.submittedAt = new Date().toISOString();
  await check();
  expect((await job()).status).toBe("applied");
});

test("one reminder when the deadline is close", async () => {
  await check();
  strider.deadline = Date.now() + 5 * HOUR;
  await check();
  await check();
  expect(mail.map((message) => message.subject).filter((s) => s.includes("soon"))).toHaveLength(1);
});

test("an incomplete Strider profile or an unknown kind of question blocks sending", async () => {
  strider.percentage = 80;
  await ready();
  await expect(approve()).rejects.toThrow("profile is not complete");

  strider.percentage = 100;
  strider.questions[2] = { ...strider.questions[2]!, type: "file_upload" };
  await check();
  await expect(approve()).rejects.toThrow("does not know this kind of question");
});

test("signed out: said once by email, and not checked again until you sign in", async () => {
  await check();
  mail = [];
  strider.signedOut = true;
  await expect(check()).rejects.toThrow("Sign in to Strider");
  await expect(check()).rejects.toThrow("Sign in to Strider");
  expect(mail.map((message) => message.subject)).toEqual(["Herald: Sign in to Strider again"]);
  expect(tasks.states.strider.next).toBeNull();
});

test("one cut short while going out is taken up again without sending it twice", async () => {
  await ready();
  const { strider: form, ...rest } = await job();
  await store.saveJob({ ...rest, strider: form, status: "sending" } as Job);
  strider.submittedAt = new Date().toISOString();
  strider.status = "awaiting_review";
  await tasks.start();
  tasks.stop();
  expect((await job()).status).toBe("scheduled");
  await tasks.sendDue();
  expect((await job()).status).toBe("sent");
  expect(strider.submissions).toBe(0);
});

test("the session comes from your everyday Firefox, that site's cookies only", () => {
  const profile = mkdtempSync(join(folder, "ff-"));
  const cookies = new Database(join(profile, "cookies.sqlite"));
  cookies.run(
    "create table moz_cookies (name, value, host, path, expiry, isSecure, isHttpOnly, sameSite)",
  );
  const later = Math.floor(Date.now() / 1000) + 86_400;
  const add = (name: string, value: string, host: string) =>
    cookies.run("insert into moz_cookies values (?, ?, ?, '/', ?, 1, 1, 1)", [
      name,
      value,
      host,
      later,
    ]);
  add("li_at", "a-long-enough-token", ".www.linkedin.com");
  add("__client", "clerk", ".clerk.onstrider.com");
  add("__client_uat", "0", ".onstrider.com");
  add("_analytics", "x", ".onstrider.com");
  add("__client", "other", ".notonstrider.com");
  const before = process.env.FIREFOX_PROFILE;
  process.env.FIREFOX_PROFILE = profile;
  try {
    // 0 is how a signed-out browser looks.
    expect(firefoxStriderSession()).toBeNull();
    cookies.run("update moz_cookies set value = '1797962276' where name = '__client_uat'");
    expect(firefoxStriderSession()?.map((cookie) => cookie.domain)).toEqual([
      ".clerk.onstrider.com",
      ".onstrider.com",
    ]);
    expect(firefoxLinkedInSession()?.map((cookie) => cookie.name)).toEqual(["li_at"]);
  } finally {
    cookies.close();
    if (before === undefined) delete process.env.FIREFOX_PROFILE;
    else process.env.FIREFOX_PROFILE = before;
  }
});

/** Strider's page, answered from here: the sign-in service it carries, and one address. */
async function pretend(browser: Browser, signedIn: boolean): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.route("https://app.onstrider.com/**", (route) => {
    const request = route.request();
    if (!request.url().includes("/api/"))
      return route.fulfill({
        contentType: "text/html",
        body: `<script>setTimeout(() => { window.Clerk = { loaded: true, session: ${
          signedIn ? "{ getToken: async (o) => 'token-for-' + o.template }" : "null"
        } } }, 200)</script>`,
      });
    return route.fulfill({
      status: 201,
      json: {
        method: request.method(),
        path: new URL(request.url()).pathname,
        auth: request.headers().authorization,
        body: request.postDataJSON(),
      },
    });
  });
  return context;
}

test(
  "requests go out from inside Strider's page, as you; without a session there are none",
  async () => {
    const browser = await firefox.launch({ headless: true });
    try {
      const lend = (context: BrowserContext) => {
        const browsers = new Browsers();
        (browsers as unknown as { openProfile: () => Promise<BrowserContext> }).openProfile =
          async () => context;
        return browsers;
      };
      const on = lend(await pretend(browser, true));
      expect(await on.askStrider((call) => call("PATCH", "profile/me", { a: 1 }))).toEqual({
        status: 201,
        json: {
          method: "PATCH",
          path: "/api/profile/me",
          auth: "Bearer token-for-token-with-email",
          body: { a: 1 },
        },
      });
      expect(on.strider.signedIn).toBe(true);

      const off = lend(await pretend(browser, false));
      let called = false;
      await expect(
        off.askStrider(async () => {
          called = true;
        }),
      ).rejects.toBeInstanceOf(StriderSignedOut);
      expect({ called, signedIn: off.strider.signedIn }).toEqual({
        called: false,
        signedIn: false,
      });
    } finally {
      await browser.close();
    }
  },
  { timeout: 60_000 },
);
