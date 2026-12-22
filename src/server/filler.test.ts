import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firefox, type Browser } from "playwright";
import type { Connections, FillSession, FillValue, Job } from "../core/types.ts";
import { openDb } from "./db/client.ts";
import { Filler } from "./filler.ts";
import { DEFAULT_SETTINGS, Store } from "./store.ts";
import { Tasks } from "./tasks.ts";

/** Pages of a pretend company, in a real Firefox. What is sent to it ends up in `received`. */
const PAGES: Record<string, string> = {
  "/": `<h1>Backend Engineer</h1><p>Build our payments platform in Go.</p>
    <button type="button" onclick="document.querySelector('#over').hidden=false">Apply now</button>
    <input placeholder="Search jobs" type="search">
    <div id="over" role="dialog" hidden style="position:fixed;inset:20px;overflow:auto;background:#fff">
    <form method="post" action="/sent" enctype="multipart/form-data">
      <label for="n">Full name <i>*</i></label><input id="n" name="name">
      <label>Email *<input name="email" type="email"></label>
      <div><span>Resume *</span><label>Upload a file<input type="file" name="cv" style="opacity:0"></label></div>
      <div style="position:absolute;left:-9999px"><label>Leave this empty<input name="trap1"></label></div>
      <div style="height:0;overflow:hidden"><label>Website<input name="trap2"></label></div>
      <div aria-hidden="true"><label>Fax<input name="trap3"></label></div>
      <label>Years with Go *<input name="years" type="number"></label>
      <div style="height:1500px"></div>
      <label>Why did you leave your last job?<textarea name="left" maxlength="200"></textarea></label>
      <fieldset><legend>Do you need a visa? *</legend>
        <label><input type="radio" name="visa" value="1">Yes</label>
        <label><input type="radio" name="visa" value="0">No</label></fieldset>
      <label for="g">Gender</label><select id="g" name="gender"><option value="">Select</option><option value="f">Woman</option><option value="m">Man</option></select>
      <fieldset><legend>Which of these have you used?</legend>
        <label><input type="checkbox" name="used" value="go">Go</label>
        <label><input type="checkbox" name="used" value="rs">Rust</label>
        <label><input type="checkbox" name="used" value="pg">Postgres</label></fieldset>
      <label id="cl">Country *</label>
      <div><input id="country" name="country" role="combobox" aria-labelledby="cl" autocomplete="off"><ul id="list" role="listbox" hidden></ul></div>
      <label><input type="checkbox" name="agree" value="yes">I agree to the privacy policy *</label>
      <button>Submit application</button><button type="button">Exit</button>
    </form></div>
    <script>
      const list = document.querySelector('#list'), box = document.querySelector('#country');
      const draw = () => { list.hidden = false; list.innerHTML = '';
        for (const name of ['Argentina','Brazil','Chile'].filter((it) => it.toLowerCase().includes(box.value.toLowerCase()))) {
          const item = Object.assign(document.createElement('li'), { textContent: name });
          item.setAttribute('role', 'option');
          item.onmousedown = (event) => event.preventDefault();
          item.onclick = () => { box.value = name; list.hidden = true; };
          list.append(item);
        } };
      box.onfocus = box.oninput = draw; box.onclick = draw; box.onblur = () => (list.hidden = true);
    </script>`,
  "/steps": `<form id="f"><div id="one"><label>First name *<input name="first"></label>
      <label>Can you travel? *<select name="travel"><option></option><option>Yes</option><option>No</option></select></label>
      <div id="more"></div><button type="submit">Next</button></div></form>
    <script>
      const f = document.querySelector('#f');
      f.travel.onchange = () => (document.querySelector('#more').innerHTML = f.travel.value === 'Yes' ? '<label>How often?<input name="often"></label>' : '');
      f.onsubmit = (event) => { event.preventDefault();
        if (f.first.value === 'Ana') f.innerHTML = '<label>Last name *<input name="last"></label><button type="button" onclick="fetch(\\'/sent\\',{method:\\'POST\\',body:\\'steps\\'}).then(()=>document.body.innerHTML=\\'<h1>Thank you for applying</h1>\\')">Finish</button>'; };
    </script>`,
  "/framed": `<h1>Careers</h1><iframe src="/inner" width="600" height="400"></iframe>`,
  "/inner": `<form><label>Email<input name="email"></label><label>Password<input type="password"></label><button>Sign up</button></form>`,
  "/stubborn": `<form><label>Name<input id="n"></label><label>Sex<input role="combobox" id="s" readonly></label>
      <ul id="l" hidden><li role="option">Female</li><li role="option">Male</li></ul><button>Submit</button></form>
    <script>const s = document.querySelector('#s'), l = document.querySelector('#l'), n = document.querySelector('#n');
      s.onclick = () => (l.hidden = false); s.onblur = () => setTimeout(() => (l.hidden = true), 50);
      l.onclick = () => { s.value = 'Female'; l.hidden = true; };
      n.onblur = () => (n.value = n.value || 'Someone');</script>`,
  "/hangs": `<a href="/slow-tab" target="_blank">Apply now</a>`,
  "/slow-tab": `<label>Email *<input name="email"></label><button>Submit</button><iframe src="/never" width="300" height="200"></iframe>`,
  "/by-email": `<title>Data Engineer</title><div role="dialog" style="position:fixed;bottom:0"><p>Cookies</p><label><input type="checkbox">Ads</label><button>Accept</button></div>
    <div id="job"></div><script>setTimeout(() => (document.querySelector('#job').innerHTML = '<h1>Data Engineer</h1><p>Send your CV to jobs@example-pay.com</p>'), 300)</script>`,
  "/either": `<title>Data Engineer</title><p>Send your CV to jobs@example-pay.com or use the form.</p><form><label>Name *<input></label><label>Resume<input type="file"></label><button>Submit</button></form>`,
  "/many": `<h1>Openings</h1>${["a", "b", "c"].map((it) => `<p>Engineer ${it}</p><a href="mailto:${it}@example-pay.com">Apply</a>`).join("")}<button>More</button>`,
  "/closed": `<h1>Backend Engineer</h1><p>This job posting is closed.</p><button>Share</button>`,
  "/upload": `<form><div id="up"><span>Resume *</span><input type="file"></div><label>Name *<input></label><button>Submit</button></form>
    <script>const up = document.querySelector('#up'), file = up.querySelector('input');
      file.onchange = () => { const { name } = file.files[0]; up.innerHTML = 'Resume *';
        setTimeout(() => (up.innerHTML = 'Resume * <p>' + name + '</p><button type="button">Remove</button>'), 3000); };</script>`,
  "/picky": `<form onsubmit="event.preventDefault();const e=this.email;e.setAttribute('aria-invalid','true');document.querySelector('#say').innerHTML='<p role=alert>Use your work email</p>'">
      <label>Email *<input name="email"></label><div id="say"></div><button>Submit</button></form>`,
};

let browser: Browser;
let folder: string;
let db: Awaited<ReturnType<typeof openDb>>;
let server: ReturnType<typeof Bun.serve>;
let store: Store;
let filler: Filler;
let received: Record<string, unknown>[] = [];
let asked: { system: string; prompt: string }[] = [];
let statuses: string[][] = [];
let drafts: string[][] = [];
let answers: object[] = [];

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "herald-filler-"));
  writeFileSync(join(folder, "ana.pdf"), "%PDF-1.4 made up");
  db = await openDb({ url: join(folder, "test.db") });
  server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/never") await Bun.sleep(60_000);
      if (request.method === "POST") {
        const form = await request.formData().catch(() => null);
        received.push(
          form
            ? Object.fromEntries(
                [...new Set(form.keys())].map((key) => {
                  const all = form.getAll(key).map((it) => (it instanceof File ? it.name : it));
                  return [key, all.length > 1 ? all : all[0]];
                }),
              )
            : { sent: pathname },
        );
        return new Response("<h1>Thank you for applying!</h1>", {
          headers: { "content-type": "text/html" },
        });
      }
      return new Response(`<!doctype html><html lang="en"><body>${PAGES[pathname] ?? ""}`, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  });
  browser = await firefox.launch({ executablePath: process.env.FIREFOX_PATH });
}, 60_000);
afterAll(async () => {
  await browser?.close();
  void server?.stop(true);
  db?.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});

beforeEach(async () => {
  [received, asked, statuses, drafts, answers] = [[], [], [], [], []];
  store = new Store(db);
  const real = new Tasks({ store } as ConstructorParameters<typeof Tasks>[0]);
  store.connections = async () => ({}) as Connections;
  await store.db.run("delete from jobs");
  await store.db.run("delete from meta");
  await store.saveSettings({
    ...DEFAULT_SETTINGS,
    profile: {
      ...DEFAULT_SETTINGS.profile,
      name: "Ana Souza",
      contact: { email: "ana@example.com", phone: "", location: "Recife", links: [] },
    },
    cvs: [{ id: "cv-1", name: "Ana CV", lang: "en", file: "ana.pdf", driveId: null }],
    strider: {
      ...DEFAULT_SETTINGS.strider,
      answers: [
        { question: "Do you need a visa?", value: "No" },
        { question: "Veteran status", value: "PRIVATE-ANSWER" },
      ],
    },
  });
  filler = new Filler({
    store,
    cvFolder: folder,
    open: () => browser.newContext(),
    tasks: {
      setJobStatus: async (...args: string[]) => void statuses.push(args),
      jobByEmail: real.jobByEmail.bind(real),
      draftApplication: async (...args: string[]) => void drafts.push(args),
    },
    llm: {
      mode: "cli",
      ask: async (ask: { system: string; prompt: string }) => {
        asked.push(ask);
        return { role: "Backend Engineer", company: "Example Pay", answers };
      },
    },
  } as unknown as ConstructorParameters<typeof Filler>[0]);
});
afterEach(() => filler.close());

const ready = async (): Promise<FillSession> => {
  const until = Date.now() + 25_000;
  while (filler.state?.phase === "working") {
    if (Date.now() > until) throw new Error(`Still ${filler.state.doing}`);
    await Bun.sleep(50);
  }
  if (!filler.state) throw new Error("No form is open");
  return filler.state;
};
const open = async (path: string, jobId: string | null = null) => {
  await filler.start({ url: `${server.url.origin}${path}`, jobId });
  return ready();
};
const press = async (label: string) => {
  const { step, buttons } = await ready();
  const button = buttons.find((item) => item.label === label);
  if (!button) throw new Error(`No ${label} among ${buttons.map((it) => it.label).join(", ")}`);
  filler.press(step, button.key, label);
  return ready();
};
/** Approves the answers shown, with these changed. */
const approve = async (changes: Record<string, FillValue> = {}) => {
  const { step, fields } = await ready();
  const values = Object.fromEntries(
    fields.map((field) => [
      field.key,
      field.label in changes ? (changes[field.label] ?? null) : field.value,
    ]),
  );
  await filler.fill(step, values);
  return ready();
};
const shown = (state: FillSession) =>
  Object.fromEntries(state.fields.map((field) => [field.label, field.value]));

test("fills in a whole form, one approved step at a time", async () => {
  let state = await open("/");
  expect(state.phase).toBe("next");
  expect(state.fields).toEqual([]);
  expect(state.buttons[0]).toMatchObject({ label: "Apply now", kind: "open" });

  answers = [
    { number: 1, known: true, source: "2020-2025 Go", values: ["5"], why: "2020 to 2025" },
    { number: 2, known: false, source: "", values: [], why: "Only you know why" },
    { number: 3, known: true, source: "Go, Postgres", values: ["Go", "Postgres"], why: "Listed" },
    { number: 4, known: true, source: "Recife, Brazil", values: ["Brazil"], why: "Lives there" },
  ];
  state = await press("Apply now");
  expect(state.phase).toBe("answers");
  // Traps for robots are not even shown.
  expect(shown(state)).toEqual({
    "Full name": "Ana Souza",
    Email: "ana@example.com",
    Resume: "cv-1",
    "Years with Go": "5",
    "Why did you leave your last job?": null,
    "Do you need a visa?": "No",
    Gender: null,
    "Which of these have you used?": ["Go", "Postgres"],
    Country: "Brazil",
    "I agree to the privacy policy": null,
  });
  expect(state).toMatchObject({ title: "Backend Engineer", company: "Example Pay" });
  expect(state.fields.find((field) => field.label === "Country")?.options).toEqual([
    "Argentina",
    "Brazil",
    "Chile",
  ]);
  // What is yours to say never reaches Claude, and neither does what you said about it before.
  const sent = `${asked[0]?.system}${asked[0]?.prompt}`;
  expect(asked).toHaveLength(1);
  expect(sent).not.toContain("PRIVATE-ANSWER");
  expect(sent.split("=== Questions")[1]).not.toMatch(/Gender|privacy policy/);
  expect(state.fields.filter((field) => field.problem).map((field) => field.label)).toEqual([
    "I agree to the privacy policy",
  ]);

  state = await approve({ "I agree to the privacy policy": "yes", Gender: "Woman" });
  expect(state.phase).toBe("next");
  // All of them, also those the page has scrolled past.
  expect(state.fields).toHaveLength(10);
  expect(state.fields.filter((field) => field.value !== null && !field.filled)).toEqual([]);
  expect(received).toEqual([]);
  expect(state.buttons[0]).toMatchObject({ label: "Submit application", kind: "submit" });

  state = await press("Submit application");
  expect(received).toEqual([
    {
      name: "Ana Souza",
      email: "ana@example.com",
      cv: "ana.pdf",
      trap1: "",
      trap2: "",
      trap3: "",
      years: "5",
      left: "",
      visa: "0",
      gender: "f",
      used: ["go", "pg"],
      country: "Brazil",
      agree: "yes",
    },
  ]);
  expect(state.says).toMatchObject({ good: true, text: "Thank you for applying!" });

  // Kept for the next form: what you said yourself, but no promise.
  const kept = (await store.settings()).strider.answers.map((item) => item.question);
  expect(kept).toContain("Gender");
  expect(kept).not.toContain("I agree to the privacy policy");
  await filler.finish();
  const jobs = (await store.snapshot()).jobs;
  expect(jobs).toMatchObject([
    { source: "added", status: "applied", title: "Backend Engineer", company: "Example Pay" },
  ]);
  expect(filler.state).toBeNull();
}, 60_000);

test("writes an answer again with what you say, and types it in only once approved", async () => {
  await open("/");
  const state = await press("Apply now");
  const key = (label: string) => state.fields.find((field) => field.label === label)?.key ?? "";
  const left = key("Why did you leave your last job?");

  answers = [{ number: 1, known: false, source: "", values: [], why: "Only you know why" }];
  expect(await filler.redraft(state.step, left, "", "")).toEqual({
    value: null,
    why: "Only you know why",
  });
  answers = [
    { number: 1, known: true, source: "you", values: ["The team was closed."], why: "You said so" },
  ];
  const draft = await filler.redraft(state.step, left, "Old words", "the team was closed");
  expect(draft).toEqual({ value: "The team was closed.", why: "You said so" });
  const prompt = asked.at(-1)?.prompt ?? "";
  expect(prompt).toContain("Old words");
  expect(prompt).toContain("the team was closed");
  expect(prompt.split("=== Questions")[1]).not.toContain("Years with Go");
  // The rest of the form stays as it was, and nothing is on the page yet.
  expect(filler.state).toMatchObject({ step: state.step, phase: "answers" });
  expect(await browser.contexts().at(-1)?.pages()[0]?.inputValue("textarea")).toBe("");

  // Longer than the page takes: cut after a whole sentence.
  answers = [{ number: 1, known: true, source: "you", values: ["One more. ".repeat(40)], why: "" }];
  const long = await filler.redraft(state.step, left, "", "");
  expect(long.value?.length).toBeLessThanOrEqual(200);

  for (const label of ["Gender", "Full name", "I agree to the privacy policy"])
    await expect(filler.redraft(state.step, key(label), "", "")).rejects.toThrow("yours");
  await expect(filler.redraft(state.step - 1, left, "", "")).rejects.toThrow("changed");

  const done = await approve({
    "Why did you leave your last job?": draft.value,
    "I agree to the privacy policy": "yes",
  });
  expect(done.fields.find((field) => field.key === left)).toMatchObject({
    value: "The team was closed.",
    from: "redraft",
    filled: true,
  });
  // Claude's words are not kept as an answer of yours.
  const kept = (await store.settings()).strider.answers.map((item) => item.question);
  expect(kept).not.toContain("Why did you leave your last job?");
}, 60_000);

test("goes through steps, and asks about questions an answer brings up", async () => {
  await open("/steps");
  let state = await approve({ "Can you travel?": "Yes" });
  expect(state.phase).toBe("answers");
  expect(shown(state)).toEqual({
    "First name": "Ana",
    "Can you travel?": "Yes",
    "How often?": null,
  });
  state = await approve({ "How often?": "Monthly" });
  expect(state.phase).toBe("next");
  state = await press("Next");
  expect(shown(state)).toEqual({ "Last name": "Souza" });
  await approve();
  expect(received).toEqual([]);
  state = await press("Finish");
  expect(received).toEqual([{ sent: "/sent" }]);
  expect(state.says?.good).toBe(true);
  expect(state.pressed).toEqual(["Next", "Finish"]);
}, 60_000);

test("an approval counts only for what you saw", async () => {
  const state = await open("/steps");
  await expect(filler.fill(state.step - 1, {})).rejects.toThrow("changed");
  await expect(open("/steps")).rejects.toThrow("Another form is open");
  const filled = await approve({ "Can you travel?": "No" });
  expect(() => filler.press(filled.step, "h0-99", "Next")).toThrow("no longer there");

  // Something on the page changes an answer after you looked at it.
  await open2("/");
  const page = browser.contexts().at(-1)?.pages()[0];
  await press("Apply now");
  await approve({ "I agree to the privacy policy": "yes" });
  await page?.fill("#n", "Someone Else");
  const stopped = await press("Submit application");
  expect(stopped.error).toMatch(/^Not sent: Full name changed/);
  expect(received).toEqual([]);
}, 60_000);
const open2 = async (path: string) => {
  await filler.close();
  return open(path);
};

test("reads a form inside a frame and leaves the password to you", async () => {
  const state = await open("/framed");
  expect(shown(state)).toEqual({ Email: "ana@example.com", Password: null });
  expect(state.yours).toMatch(/password/);
  await expect(approve()).resolves.toMatchObject({ phase: "next" });
  const { fields } = await ready();
  expect(fields.map((field) => field.filled)).toEqual([true, null]);
}, 60_000);

test("says so when the page holds something other than your answer", async () => {
  await open("/stubborn");
  let state = await approve({ Sex: "Male" });
  expect(state.fields.map((field) => [field.label, field.filled, field.problem])).toEqual([
    ["Name", true, null],
    ["Sex", false, "The page has “Female”"],
  ]);
  filler.edit(state.step);
  state = await approve({ Name: null });
  expect(state.fields[0]).toMatchObject({ filled: false, problem: "The page still has “Someone”" });
}, 60_000);

test("a part of the page that never loads holds nothing up", async () => {
  await open("/hangs");
  const state = await press("Apply now");
  expect(shown(state)).toEqual({ Email: "ana@example.com" });
}, 60_000);

test("says when the opening is closed", async () => {
  const state = await open("/closed");
  expect(state.says).toEqual({ text: "This job posting is closed.", good: false });
}, 60_000);

test("waits for a file to be taken, also when its button goes away", async () => {
  await open("/upload");
  const state = await approve();
  expect(state).toMatchObject({ phase: "next", error: null });
  expect(state.fields.map((field) => [field.label, field.filled])).toEqual([
    ["Resume", true],
    ["Name", true],
  ]);
}, 60_000);

test("shows what the page does not accept", async () => {
  await open("/picky");
  await approve();
  const state = await press("Submit");
  expect(state.phase).toBe("answers");
  expect(state.says).toEqual({ text: "Use your work email", good: false });
  expect(state.fields[0]?.problem).toBe("The page does not accept this");
}, 60_000);

test("a job of Herald's is marked as applied, and a closed window is said so", async () => {
  const job = { id: "remotive:1", source: "remotive", title: "Go Engineer", company: "Acme", status: "new", url: "x", foundAt: 1, emails: [], flags: [] } as unknown as Job; // prettier-ignore
  await store.saveJob(job, "A posting");
  const state = await open("/picky", job.id);
  expect(state).toMatchObject({ title: "Go Engineer", company: "Acme" });
  await browser.contexts().at(-1)?.close();
  expect(filler.state).toMatchObject({ closed: true, error: "The window was closed" });
  expect(() => filler.press(state.step, "a", "b")).toThrow("window was closed");
  await filler.finish();
  expect(statuses).toEqual([[job.id, "applied"]]);
  expect(filler.state).toBeNull();
}, 60_000);

test("a page that only takes emails becomes an email, cookie window or not", async () => {
  const state = await open("/by-email");
  expect(state).toMatchObject({ byEmail: true, closed: true, error: null, title: "Data Engineer" });
  expect(asked).toEqual([]);
  expect(drafts).toEqual([[state.jobId ?? "", "email"]]);
  const found = await store.job(state.jobId ?? "");
  expect(found?.job).toMatchObject({
    source: "added",
    status: "new",
    emails: ["jobs@example-pay.com"],
    how: "Send your CV to jobs@example-pay.com",
  });
  // The same link again is the same job, and the finished session is in nobody's way.
  expect((await open("/by-email")).jobId).toBe(state.jobId);
  await store.saveJob({ ...(found?.job as Job), status: "sent" });
  expect((await open("/by-email")).error).toContain("already applied");
});

test("with a form and an address, the form opens and the email is one press away", async () => {
  const state = await open("/either");
  expect(state).toMatchObject({ byEmail: false, phase: "answers", email: "jobs@example-pay.com" });
  expect(() => filler.switchToEmail(state.step + 1)).toThrow("changed");
  filler.switchToEmail(state.step);
  const next = await ready();
  expect(next).toMatchObject({ byEmail: true, error: null });
  expect((await store.job(next.jobId ?? ""))?.job.applyPage).toBe("form");
  expect(received).toEqual([]);
});

test("a list of openings does not pick an address for you", async () => {
  expect(await open("/many")).toMatchObject({ byEmail: false, email: null });
});
