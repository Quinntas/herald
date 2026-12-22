import { join } from "node:path";
import type { BrowserContext, Frame, Page } from "playwright";
import {
  basicAnswer,
  buttonKind,
  canRedraft,
  fillProblem,
  fitValue,
  isEmpty,
  isPersonal,
  isSecret,
  optionFor,
  plainLabel,
  SAYS_CLOSED,
  SAYS_SENT,
  savedAnswer,
} from "../core/fill.ts";
import { questionKey } from "../core/form.ts";
import type { FillField, FillSession, FillValue, Job, Settings } from "../core/types.ts";
import { emailsToApply, type ApplyPage } from "./apply-page.ts";
import { CV_DIR, cvText } from "./cv.ts";
import { readForm, type RawField, type RawForm } from "./form-page.ts";
import type { Llm } from "./llm.ts";
import { fillPrompt, fillSchema } from "./prompts.ts";
import type { Store } from "./store.ts";
import { fitText, MOST_ANSWERS, TaskError, type Tasks } from "./tasks.ts";

/**
 * Fills in an application form on any website, in a window of its own that you can see and use at
 * the same time. It stops before every step. Reading the page is all it does without being told:
 * typing the answers in, going on and sending each wait for you, and count only for the page as
 * you saw it.
 */

export interface FillerDeps {
  store: Store;
  llm: Llm;
  tasks: Pick<Tasks, "setJobStatus" | "jobByEmail" | "draftApplication">;
  /** Opens the window the form is filled in. */
  open: () => Promise<BrowserContext>;
  cvFolder?: string;
}

/** A field on the page, with where it is. */
type Spot = RawField & { key: string; frame: Frame };
interface Press {
  key: string;
  label: string;
  frame: Frame;
  ref: string;
  sends: boolean;
}
interface View {
  spots: Spot[];
  presses: Press[];
  text: string;
  alerts: string[];
  lang: string;
  captcha: boolean;
  whole: RawForm["whole"];
}
interface Window {
  context: BrowserContext;
  page: Page;
  view: View;
  /** Fails when the form is closed, to stop waiting for Claude. */
  over: Promise<never>;
}

const CAPTCHA =
  /recaptcha\/(api2|enterprise)\/anchor(?!.*size=invisible)|hcaptcha\.com.*frame=checkbox|challenges\.cloudflare\.com/;
const EMPTY: View = {
  spots: [],
  presses: [],
  text: "",
  alerts: [],
  lang: "",
  captcha: false,
  whole: { text: "", mail: [] },
};
/** Answers this short are facts about you. A longer one was written for one company. */
const WORTH_KEEPING = 300;

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
const digits = (text: string) => text.replace(/\D/g, "");
const asList = (value: FillValue) =>
  value === null ? [] : typeof value === "string" ? [value] : value;
const kindOf = ({ label, type }: Pick<RawField, "label" | "type">) => `${type}|${label}`;

/** The field's place on the page as it is now: the same element, or else one asking the same. */
function placeOf(field: FillField, spots: Spot[]): number {
  const label = (spot: Spot) => plainLabel(spot.label);
  const kin = (one: string, other: string) =>
    one.startsWith(other.slice(0, 16)) || other.startsWith(one.slice(0, 16));
  const same = spots.findIndex(
    (spot) =>
      spot.key === field.key &&
      spot.type === field.type &&
      // One box can be used again for the next question.
      (field.type === "file" || kin(label(spot), field.label)),
  );
  return same >= 0
    ? same
    : spots.findIndex((spot) => label(spot) === field.label && spot.type === field.type);
}
/** Where each field is now, and what the page has besides. */
function match(fields: FillField[], view: View) {
  const left = [...view.spots];
  const places = fields.map((field) => {
    const at = placeOf(field, left);
    return at < 0 ? undefined : left.splice(at, 1)[0];
  });
  return { places, left };
}
const shapeOf = (view: View) =>
  JSON.stringify([view.spots.map(kindOf), view.presses.map((it) => it.label)]);

/**
 * Where the page says to send an application. A list of openings names an address for each, and
 * nothing tells which one is meant, so more than two count as none.
 */
function mailOf({ whole }: View) {
  const to = emailsToApply(whole.text, whole.mail);
  return to.emails.length && to.emails.length <= 2 ? to : null;
}
/** An application form, or a button that leads to one, and not a search or a newsletter. */
const hasForm = (view: View) =>
  view.spots.some((spot) => spot.type === "file") ||
  view.spots.length > 2 ||
  view.presses.some(({ label }) => buttonKind(label, false, false) === "open");

/** The fields with what you changed in them. */
const withYours = (
  fields: FillField[],
  values: Record<string, FillValue>,
  drafted: Map<string, string>,
) =>
  fields.map((field): FillField => {
    const given = values[field.key];
    if (given === undefined) return field;
    const value = isEmpty(given, field.type) && field.type !== "check" ? null : given;
    if (JSON.stringify(value) === JSON.stringify(field.value)) return field;
    const why = typeof value === "string" ? drafted.get(value) : undefined;
    return {
      ...field,
      value,
      from: value === null ? null : why === undefined ? "you" : "redraft",
      basis: why ?? "",
      problem: fillProblem(field, value),
    };
  });

export class Filler {
  state: FillSession | null = null;
  picture: Uint8Array<ArrayBuffer> | null = null;
  private window: Window | null = null;
  /** What Claude wrote when asked again, with why. Approved as it is, it is not your own words. */
  private readonly drafted = new Map<string, string>();
  /** The posting: the longest text seen on the way to the form. */
  private about = "";
  private busy: Promise<void> = Promise.resolve();
  private closing: Promise<void> = Promise.resolve();

  constructor(private readonly deps: FillerDeps) {}

  private update(patch: Partial<FillSession>) {
    if (this.state) this.state = { ...this.state, ...patch };
    this.deps.store.changed();
  }

  /** Does one thing at a time and says how it went. What fails leaves the form as it was. */
  private work(doing: string, job: () => Promise<void>) {
    const before = this.state;
    if (!before) return;
    this.update({ phase: "working", doing, error: null });
    this.busy = job().catch((error: unknown) => {
      const { state } = this;
      if (state?.id !== before.id) return;
      this.update({
        // A step that got as far as reading the page again has said what comes next.
        ...(state.phase === "working"
          ? { phase: before.fields.length && before.phase === "answers" ? "answers" : "next" }
          : {}),
        error: state.closed ? state.error : errorText(error),
      });
    });
  }

  // ———————————————————————————————————————— opening and closing

  /** Asked before looking for a form, which can take a while. */
  mustBeFree() {
    if (this.state && !this.state.closed)
      throw new TaskError("Another form is open. Finish it or close it first");
  }

  /** A new session. The one before it goes when its window is gone. */
  private async begin(url: string, job: Job | undefined): Promise<string> {
    if (this.state?.closed) await this.close();
    await this.closing;
    this.mustBeFree();
    const id = crypto.randomUUID();
    this.about = "";
    this.drafted.clear();
    this.state = {
      id,
      step: 0,
      jobId: job?.id ?? null,
      address: url,
      title: job?.title ?? "",
      company: job?.company ?? "",
      phase: "working",
      doing: "Opening the page",
      fields: [],
      buttons: [],
      says: null,
      yours: null,
      error: null,
      closed: false,
      pressed: [],
      picture: 0,
      email: null,
      byEmail: false,
    };
    return id;
  }

  /** A page that takes applications by email needs no window: the email is written instead. */
  async startEmail(page: ApplyPage, jobId: string | null) {
    this.mustBeFree();
    const job = await this.deps.tasks.jobByEmail(page, jobId);
    await this.begin(page.url, job);
    this.writeEmail(job);
  }

  /** The form on the page stays unsent, and the application goes to the address it also names. */
  switchToEmail(step: number) {
    const { email } = this.at(step);
    if (!email) throw new TaskError("This page names no address to send an application to");
    this.work("Writing the email", async () => {
      const { view } = this.mustWindow();
      await this.leaveForEmail(view, mailOf(view) ?? { emails: [email], how: null });
    });
  }

  private async leaveForEmail(view: View, to: Pick<ApplyPage, "emails" | "how">) {
    const window = this.mustWindow();
    const { state } = this;
    if (!state) return;
    const job = await this.deps.tasks.jobByEmail(
      {
        ...to,
        url: window.page.url(),
        title: state.title || (await window.page.title().catch(() => "")).slice(0, 160),
        company: state.company,
        text: view.whole.text.slice(0, 20_000),
        form: hasForm(view),
      },
      state.jobId,
    );
    if (this.state?.id !== state.id) return;
    // Let go first, so its closing is not taken for you closing it.
    this.window = null;
    this.picture = null;
    this.writeEmail(job);
    await window.context.close().catch(() => {});
  }

  /** From here on it is the job's own email, which you check and send like any other. */
  private writeEmail(job: Job) {
    const id = this.state?.id;
    this.update({
      jobId: job.id,
      title: job.title,
      company: job.company,
      phase: "working",
      doing: "Writing the email",
      byEmail: true,
      closed: true,
      fields: [],
      buttons: [],
      says: null,
      yours: null,
      picture: 0,
    });
    const written = job.email
      ? Promise.resolve()
      : this.deps.tasks.draftApplication(job.id, "email");
    void written
      .then(() => null, errorText)
      .then((error) => {
        if (this.state?.id === id) this.update({ phase: "next", error });
      });
  }

  async start({ url, jobId }: { url: string; jobId: string | null }) {
    const job = jobId ? (await this.deps.store.job(jobId))?.job : undefined;
    if (jobId && !job) throw new TaskError("That job no longer exists");
    const id = await this.begin(url, job);
    this.work("Opening the page", async () => {
      const context = await this.deps.open();
      if (this.state?.id !== id) {
        await context.close();
        return;
      }
      const page = context.pages()[0] ?? (await context.newPage());
      let end: (error: Error) => void = () => {};
      const over = new Promise<never>((_, reject) => (end = reject));
      over.catch(() => {});
      const mine: Window = { context, page, view: EMPTY, over };
      this.window = mine;
      const gone = () => {
        end(new TaskError("The window was closed"));
        if (this.window !== mine) return;
        this.window = null;
        this.update({ phase: "next", closed: true, buttons: [], error: "The window was closed" });
      };
      context.on("close", gone);
      // "Apply" often opens the form in a tab of its own.
      context.on("page", (opened) => {
        mine.page = opened;
        opened.on("close", () => {
          const left = context.pages().at(-1);
          if (left) mine.page = left;
        });
      });
      page.on("close", () => {
        if (!context.pages().length) gone();
      });
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => {
        throw new TaskError("The page did not open. Check the address");
      });
      await this.look();
    });
  }

  async close() {
    const { window } = this;
    this.window = null;
    this.state = null;
    this.picture = null;
    this.deps.store.changed();
    // The next form waits for this one to let go, so the two never mix.
    this.closing = (async () => {
      await window?.context.close().catch(() => {});
      await this.busy;
    })();
    await this.closing;
  }

  /** You saw it go out: the job counts as applied, so replies to it are followed. */
  async finish() {
    const { state } = this;
    if (!state) throw new TaskError("No form is open");
    const { store, tasks } = this.deps;
    if (state.jobId) await tasks.setJobStatus(state.jobId, "applied");
    else {
      const now = Date.now();
      const job: Job = {
        id: `added:${state.id}`,
        source: "added",
        title: state.title || "Application",
        company: state.company || new URL(state.address).hostname.replace(/^www\./, ""),
        location: "",
        remote: false,
        url: state.address,
        excerpt: this.about.slice(0, 400),
        emails: [],
        salary: null,
        postedAt: null,
        foundAt: now,
        score: null,
        fit: null,
        lang: "en",
        status: "applied",
        email: null,
        flags: [],
        sentAt: now,
        error: null,
      };
      await store.saveJob(job, this.about.slice(0, 20_000));
    }
    await this.close();
  }

  // ———————————————————————————————————————— reading

  private mustWindow(): Window {
    if (!this.window) throw new TaskError("The window was closed");
    return this.window;
  }

  private async view(): Promise<View> {
    const { page } = this.mustWindow();
    const parts = await Promise.all(
      page.frames().map(async (frame, index) => {
        if (CAPTCHA.test(frame.url())) {
          const box = await frame.frameElement().then((item) => item.boundingBox()).catch(() => null); // prettier-ignore
          return { captcha: Boolean(box && box.width > 30 && box.height > 30), form: null };
        }
        if (frame !== page.mainFrame()) {
          const shown = await frame.frameElement().then((item) => item.isVisible()).catch(() => false); // prettier-ignore
          if (!shown) return null;
        }
        const raw = await frame.evaluate(readForm, `h${index}-`).catch(() => null);
        return { captcha: false, form: raw && { frame, raw } };
      }),
    );
    const view: View = {
      ...EMPTY,
      spots: [],
      presses: [],
      alerts: [],
      whole: { text: "", mail: [] },
    };
    for (const part of parts) {
      view.captcha ||= part?.captcha ?? false;
      if (!part?.form) continue;
      const { frame, raw } = part.form;
      view.spots.push(...raw.fields.map((field) => ({ ...field, key: field.ref, frame })));
      view.presses.push(
        ...raw.buttons.map(({ ref, label, sends }) => ({ key: ref, ref, label, sends, frame })),
      );
      view.text = `${view.text}\n${raw.text}`.trim();
      view.alerts.push(...raw.alerts);
      view.whole.text = `${view.whole.text}\n${raw.whole.text}`.trim();
      view.whole.mail.push(...raw.whole.mail);
      view.lang ||= raw.lang;
    }
    return view;
  }

  /** Reads until the page stops changing, since most forms are drawn after the page has loaded. */
  private async settled(): Promise<View> {
    const window = this.mustWindow();
    await window.page.waitForLoadState("domcontentloaded", { timeout: 15_000 }).catch(() => {});
    const started = Date.now();
    let last = "";
    let calm = 0;
    for (;;) {
      const view = await this.view();
      const shape = shapeOf(view);
      calm = shape === last ? calm + 1 : 0;
      last = shape;
      const waited = Date.now() - started;
      const some = view.spots.length || view.presses.length || SAYS_SENT.test(view.text);
      if ((calm >= 2 && (some || (view.text && waited > 5000))) || waited > 12_000) {
        window.view = view;
        if (view.text.length > this.about.length) this.about = view.text;
        return view;
      }
      await Bun.sleep(600);
    }
  }

  private async takePicture() {
    const window = this.mustWindow();
    const picture = await window.page
      .screenshot({ type: "jpeg", quality: 70, timeout: 10_000 })
      .catch(() => null);
    if (!picture || !this.state) return;
    this.picture = new Uint8Array(picture);
    this.update({ picture: this.state.picture + 1 });
  }

  /** The lists that only show their options once opened. Opening one changes nothing. */
  private async openLists(spots: Spot[]) {
    for (const spot of spots
      .filter((it) => it.how === "search" && !it.options.length)
      .slice(0, 12)) {
      const list = spot.frame.locator(`[data-herald="${spot.ref}"]`);
      try {
        await list.click({ timeout: 2500 });
        await Bun.sleep(350);
        spot.options = (await this.shownOptions(spot.frame)).slice(0, 300);
        await list.evaluate((item) => (item as HTMLElement).blur());
        await Bun.sleep(120);
        // Not Escape first: it would also close a form that is itself a window over the page.
        if ((await this.shownOptions(spot.frame)).length) await list.press("Escape");
      } catch {
        // Left as a list to type in.
      }
    }
  }

  private async shownOptions(frame: Frame): Promise<string[]> {
    const texts = await frame.locator('[role="option"]:visible').allInnerTexts();
    return texts.map((text) => text.replace(/\s+/g, " ").trim()).filter(Boolean);
  }

  private notes(view: View): Pick<FillSession, "says" | "yours"> {
    const sent = view.text.match(SAYS_SENT);
    const line = sent && view.text.split("\n").find((item) => item.includes(sent[0]));
    // A form still on the page may only be thanking you for your interest.
    const good = Boolean(line) && !view.spots.some((spot) => spot.required);
    const over = view.spots.length ? undefined : view.text.split("\n").find((it) => SAYS_CLOSED.test(it)); // prettier-ignore
    if (!good && over) view.alerts.unshift(over.trim());
    return {
      says: good
        ? { text: (line ?? "").trim().slice(0, 300), good: true }
        : view.alerts.length
          ? { text: [...new Set(view.alerts)].join(" · ").slice(0, 500), good: false }
          : null,
      yours: view.captcha
        ? "This page has a captcha. Solve it in the window before you go on."
        : view.spots.some((spot) => spot.type === "password")
          ? "This page asks for a password. Sign in or create the account in the window, then read the page again."
          : null,
    };
  }

  private buttons(view: View): FillSession["buttons"] {
    const order = { submit: 0, next: 1, open: 2, other: 3 };
    const kinds = view.presses.map(({ label, sends }) =>
      buttonKind(label, sends, view.spots.length > 0),
    );
    // Beside a real "Submit application", an "Apply" is the tab or link that led here.
    const plain = view.presses.map(({ label }) => buttonKind(label, false, false));
    const named = plain.includes("submit");
    return view.presses
      .map(({ key, label, sends }, index) => ({
        key,
        label,
        kind: named && plain[index] === "open" && !sends ? "other" : (kinds[index] ?? "other"),
      }))
      .sort((a, b) => order[a.kind] - order[b.kind])
      .slice(0, 14);
  }

  /** Reads the page and answers what it asks. Answers of an earlier look at it are kept. */
  private async look(keep: FillField[] = [], seen?: View) {
    const view = seen ?? (await this.settled());
    const mail = mailOf(view);
    // Once something is typed in or sent, it is a form whatever else the page says.
    if (mail && !keep.length && !hasForm(view) && !SAYS_SENT.test(view.text))
      return this.leaveForEmail(view, mail);
    await this.openLists(view.spots);
    await this.takePicture();
    const settings = await this.deps.store.settings();
    const left = [...keep];
    const labels = view.spots.map((spot) => spot.label);
    const fields = view.spots.map((spot): FillField => {
      const at = left.findIndex((field) => placeOf(field, [spot]) === 0);
      const old = at < 0 ? undefined : left.splice(at, 1)[0];
      const field = this.answer(spot, labels, settings, view.lang);
      const kept = old && !isEmpty(old.value, old.type) ? old : null;
      return kept ? { ...field, value: kept.value, from: kept.from, basis: kept.basis } : field;
    });
    const open = fields.filter((field) => field.value === null && !field.personal && field.type !== "file"); // prettier-ignore
    if (open.length && this.deps.llm.mode !== "none") {
      this.update({ doing: `Answering ${open.length} questions from your CV` });
      await this.askClaude(open, fields, settings).catch((error: unknown) =>
        this.update({ error: `Claude could not answer: ${errorText(error)}` }),
      );
    }
    if (!this.state) return;
    this.update({
      step: this.state.step + 1,
      fields: fields.map((field) => ({ ...field, problem: fillProblem(field, field.value) })),
      buttons: this.buttons(view),
      phase: fields.length ? "answers" : "next",
      email: mail?.emails[0] ?? null,
      ...this.notes(view),
    });
  }

  /** What needs no thought: what the page already has, your details, your CV, an earlier answer. */
  private answer(spot: Spot, labels: string[], settings: Settings, lang: string): FillField {
    const field: FillField = {
      key: spot.key,
      label: plainLabel(spot.label),
      hint: spot.hint,
      type: spot.type,
      required: spot.required,
      options: spot.options,
      limit: spot.limit,
      value: null,
      from: null,
      basis: "",
      personal: isPersonal(spot),
      filled: null,
      problem: null,
    };
    if (field.type === "password") return field;
    if (field.type === "file") {
      const portuguese = /^pt/i.test(lang);
      const cv = settings.cvs.find((it) => it.lang === (portuguese ? "pt" : "en")) ?? settings.cvs[0]; // prettier-ignore
      // "Autofill from resume" would write over the answers.
      return cv &&
        !/auto-?fill|pre-?fill|parse/i.test(field.label) &&
        /\b(resum[eé]|r[eé]sum[eé]|cv|curr[ií]cul\w*|curriculum)\b/i.test(field.label)
        ? { ...field, value: cv.id, from: "profile" }
        : field;
    }
    const basic = basicAnswer(spot, labels, settings.profile);
    if (basic) return { ...field, value: basic, from: "profile" };
    const saved = isSecret(spot) ? null : savedAnswer(field, settings.strider.answers);
    if (saved !== null) return { ...field, value: saved, from: "saved" };
    if (spot.value.length) {
      const value = field.type === "many" ? spot.value : (spot.value[0] ?? null);
      return { ...field, value, from: "page" };
    }
    return field;
  }

  /** Has Claude answer the questions given, or write one of them again. */
  private async ask(open: FillField[], settings: Settings, again?: { now: string; note: string }) {
    const { store, llm } = this.deps;
    const state = this.state as FillSession;
    const { over } = this.mustWindow();
    const found = state.jobId ? await store.job(state.jobId) : null;
    const cvs = (
      await Promise.all(settings.cvs.map(async (cv) => ({ lang: cv.lang, text: await cvText(cv) })))
    ).filter((cv) => cv.text);
    const asked = llm.ask({
      ...fillPrompt(
        settings,
        cvs,
        { title: state.title, company: state.company },
        [found?.description, this.about].filter(Boolean).join("\n\n").slice(0, 9000),
        open,
        again,
      ),
      schema: fillSchema,
      model: settings.llm.model,
      effort: settings.llm.effort,
      label: again ? "form answer" : "application form",
    });
    return Promise.race([asked, over]);
  }

  /**
   * Writes one answer again, or for the first time, with what you say about it. It comes back to
   * you and is not on the page: like any other answer, it is typed in once you approve.
   */
  async redraft(step: number, key: string, now: string, note: string) {
    const state = this.at(step);
    const field = state.fields.find((item) => item.key === key);
    if (state.phase !== "answers" || !field)
      throw new TaskError("The form changed. Look at it again");
    if (!canRedraft(field)) throw new TaskError("This one is yours to answer");
    if (this.deps.llm.mode === "none") throw new TaskError("Connect Claude first");
    const settings = await this.deps.store.settings();
    const { answers } = await this.ask([field], settings, { now: now.trim(), note: note.trim() });
    const answer = answers.find((item) => item.number === 1);
    const why = fitText(answer?.why.trim() ?? "", 300);
    const text = answer?.known && answer.source.trim() ? (answer.values[0]?.trim() ?? "") : "";
    const value = fitValue(field, [field.limit ? fitText(text, field.limit) : text]);
    if (typeof value !== "string") return { value: null, why };
    this.drafted.set(value, why);
    return { value, why };
  }

  private async askClaude(open: FillField[], all: FillField[], settings: Settings) {
    const { state } = this;
    if (!state) return;
    const result = await this.ask(open, settings);
    if (this.state?.id !== state.id) return;
    this.update({
      title: state.title || result.role.slice(0, 160),
      company: state.company || result.company.slice(0, 120),
    });
    for (const { number, known, source, values, why } of result.answers) {
      const field = open[number - 1];
      const target = field && all.find((other) => other.key === field.key);
      if (!target) continue;
      target.basis = fitText(why.trim(), 300);
      if (!known || !source.trim()) continue;
      const value = fitValue(
        target,
        values.map((text) => (target.limit ? fitText(text.trim(), target.limit) : text.trim())),
      );
      if (value === null) continue;
      target.value = value;
      target.from = /answered before/i.test(source) ? "saved" : "cv";
    }
  }

  // ———————————————————————————————————————— steps you approve

  private at(step: number): FillSession {
    const { state } = this;
    if (!state) throw new TaskError("No form is open");
    if (state.closed) throw new TaskError("The window was closed");
    if (state.phase === "working") throw new TaskError("Herald is still busy with this form");
    if (state.step !== step) throw new TaskError("The form changed. Look at it again");
    return state;
  }

  reread(step: number, values: Record<string, FillValue> = {}) {
    const fields = withYours(this.at(step).fields, values, this.drafted);
    this.work("Reading the page again", () => this.look(fields));
  }

  /** Back to the answers, to change some and type them in again. */
  edit(step: number) {
    const state = this.at(step);
    if (state.fields.length) this.update({ phase: "answers", error: null });
  }

  /** Types in the answers you approved. Nothing is pressed. */
  async fill(step: number, values: Record<string, FillValue>) {
    const state = this.at(step);
    if (state.phase !== "answers") throw new TaskError("There is nothing to fill in here");
    const settings = await this.deps.store.settings();
    // What went wrong the last time it was typed in is no reason not to try again.
    const fields = withYours(state.fields, values, this.drafted).map((field) => ({
      ...field,
      problem: fillProblem(field, field.value),
    }));
    const bad = fields.find(
      (field) => field.problem && !isEmpty(field.value, field.type) && field.type !== "password",
    );
    if (bad) throw new TaskError(`${bad.label}: ${bad.problem}`);
    if (
      fields.some(
        (it) =>
          it.type === "file" && it.value !== null && !settings.cvs.some((cv) => cv.id === it.value),
      )
    )
      throw new TaskError("That CV is no longer in Settings");
    await this.remember(fields, settings);
    this.update({ fields });
    this.work("Filling in your answers", () => this.type(fields, settings));
  }

  /** Your own short answers are kept for the next form. Identity numbers and promises are not. */
  private async remember(fields: FillField[], settings: Settings) {
    const yours = fields.flatMap(({ label, hint, type, value, from }) =>
      from === "you" &&
      typeof value === "string" &&
      value.length <= WORTH_KEEPING &&
      !["file", "password", "check"].includes(type) &&
      !isSecret({ label, type, hint })
        ? [{ question: label, value }]
        : [],
    );
    if (!yours.length) return;
    const again = new Set(yours.map((item) => questionKey(item.question)));
    const answers = [
      ...settings.strider.answers.filter((item) => !again.has(questionKey(item.question))),
      ...yours,
    ].slice(-MOST_ANSWERS);
    const fresh = await this.deps.store.settings();
    await this.deps.store.saveSettings({ ...fresh, strider: { ...fresh.strider, answers } });
  }

  private async type(fields: FillField[], settings: Settings) {
    const window = this.mustWindow();
    const spots = await this.sameSpots(fields, settings);
    if (!spots) {
      await this.look(fields);
      this.update({ error: "The form changed since you looked at it. Check it again" });
      return;
    }
    const failed = new Map<string, string>();
    // Files first: some sites read the CV and write over what was typed before it.
    const order = fields.flatMap((field, index) => {
      const spot = spots[index];
      return spot ? [{ field, spot }] : [];
    });
    order.sort((a, b) => Number(b.field.type === "file") - Number(a.field.type === "file"));
    let uploading = order.some(({ field }) => field.type === "file" && field.value);
    let done = 0;
    for (const { field, spot } of order) {
      if (uploading && field.type !== "file") {
        uploading = false;
        await Bun.sleep(2000);
      }
      if (field.type === "password") continue;
      const wanted = asList(field.value);
      if (JSON.stringify(wanted) === JSON.stringify(spot.value)) continue;
      if (!wanted.length && !spot.value.length) continue;
      this.update({ doing: `Filling in ${field.label.slice(0, 60)}` });
      await this.put(spot, field, settings).catch((error: unknown) =>
        failed.set(
          field.key,
          error instanceof TaskError ? error.message : "Could not be filled in",
        ),
      );
      done += 1;
    }
    if (done) await Bun.sleep(500);
    await this.check(fields, failed, window);
  }

  /** The fields as they are on the page now, or null when they are not the ones you saw. */
  private async sameSpots(
    fields: FillField[],
    settings: Settings,
  ): Promise<(Spot | undefined)[] | null> {
    const view = await this.view();
    this.mustWindow().view = view;
    const { places, left } = match(fields, view);
    // An attached file often takes the place of the button that asked for it.
    const known = places.every((spot, index) => {
      const field = fields[index] as FillField;
      return spot || this.attached(field, view.text, settings);
    });
    return known && !left.length ? places : null;
  }

  private attached(field: FillField, text: string, settings: Settings) {
    const file = field.type === "file" && settings.cvs.find((cv) => cv.id === field.value)?.file;
    return Boolean(file && text.includes(file));
  }

  private async put(spot: Spot, field: FillField, settings: Settings) {
    const { frame, ref } = spot;
    const item = frame.locator(`[data-herald="${ref}"]`);
    const wanted = asList(field.value);
    const text = wanted[0] ?? "";
    switch (spot.how) {
      case "file": {
        const cv = settings.cvs.find((it) => it.id === text);
        await item.setInputFiles(cv ? join(this.deps.cvFolder ?? CV_DIR, cv.file) : []);
        return;
      }
      case "select":
        await item.selectOption(
          wanted.map((label) => ({ label })),
          { timeout: 5000 },
        );
        return;
      case "type":
        await item.fill(text, { timeout: 5000 });
        await item.blur().catch(() => {});
        return;
      case "search": {
        if (!text) return;
        await item.click({ timeout: 5000 });
        const typed = await item.evaluate((it) => it instanceof HTMLInputElement && !it.readOnly);
        const pick = async () => {
          const options = await this.shownOptions(frame);
          const option = optionFor(options, text) ?? (options.length === 1 && !field.options.length ? options[0] : null); // prettier-ignore
          if (!option) return false;
          await frame.locator('[role="option"]:visible').nth(options.indexOf(option)).click({ timeout: 3000 }); // prettier-ignore
          return true;
        };
        await Bun.sleep(300);
        if (await pick()) return;
        if (typed) {
          await item.pressSequentially(text, { delay: 25 });
          for (let wait = 0; wait < 8; wait += 1) {
            await Bun.sleep(400);
            if (await pick()) return;
          }
          await item.fill("").catch(() => {});
        }
        await item.blur().catch(() => {});
        throw new TaskError("Not in its list. Pick it in the window");
      }
      case "click": {
        const click = (target: ReturnType<Frame["locator"]>) =>
          target.evaluate((it) => (it as HTMLElement).click());
        if (field.type === "check") {
          if ((text === "yes") !== (spot.value[0] === "yes")) await click(item);
          return;
        }
        for (const [index, option] of spot.options.entries())
          if (wanted.includes(option) !== spot.value.includes(option))
            // Picking another radio button lets go of the first by itself.
            if (field.type === "many" || wanted.includes(option))
              await click(frame.locator(`[data-herald="${ref}.${index}"]`));
      }
    }
  }

  private holds(field: FillField, spot: Spot | undefined, settings: Settings, text: string) {
    if (this.attached(field, text, settings)) return true;
    if (!spot) return false;
    const now = spot.value;
    if (field.type === "file")
      return now.includes(settings.cvs.find((cv) => cv.id === field.value)?.file ?? "");
    const wanted = asList(field.value);
    if (field.type === "check") return (now[0] === "yes") === (wanted[0] === "yes");
    if (field.type === "tel")
      return digits(now[0] ?? "").endsWith(digits(wanted[0] ?? "").slice(-8));
    if (field.type === "many")
      return now.length === wanted.length && wanted.every((option) => now.includes(option));
    const plain = (value = "") => questionKey(value);
    const within = (part: string, whole: string) => ` ${whole} `.includes(` ${part} `);
    // A list may show a choice longer or shorter than its option: "+1" for "United States +1".
    if (spot.how === "search") {
      const [is, was] = [plain(now[0]), plain(wanted[0])];
      return Boolean(is && was) && (within(was, is) || within(is, was));
    }
    return plain(now[0]) === plain(wanted[0]);
  }

  /** Reads the page back, so what you see here is what the form holds and not what was meant. */
  private async check(fields: FillField[], failed: Map<string, string>, window: Window) {
    const settings = await this.deps.store.settings();
    let view = await this.view();
    let { places, left } = match(fields, view);
    const uploading = () =>
      fields.some(
        (field, index) =>
          field.type === "file" &&
          field.value !== null &&
          !failed.has(field.key) &&
          !this.holds(field, places[index], settings, view.text),
      );
    for (let wait = 0; wait < 12 && uploading(); wait += 1) {
      await Bun.sleep(700);
      view = await this.view();
      ({ places, left } = match(fields, view));
    }
    window.view = view;
    const checked = fields.map((field, index) => {
      const spot = places[index];
      const key = spot?.key ?? field.key;
      if (!spot && !(field.type === "file" && field.value))
        return { field: { ...field, filled: null }, there: false };
      if (field.type !== "password" && isEmpty(field.value, field.type) && spot?.value.length)
        return {
          field: {
            ...field,
            key,
            filled: false,
            problem: `The page still has “${spot.value.join(", ").slice(0, 60)}”`,
          },
          there: true,
        };
      if (field.type === "password" || isEmpty(field.value, field.type))
        return { field: { ...field, key, filled: null }, there: true };
      const filled = this.holds(field, spot, settings, view.text);
      const problem = filled
        ? null
        : (failed.get(field.key) ??
          (field.type === "file"
            ? "Check in the window that it is attached"
            : spot?.value[0]
              ? `The page has “${spot.value[0].slice(0, 60)}”`
              : "The page did not keep it. Do it in the window"));
      return { field: { ...field, key, filled, problem }, there: true };
    });
    const gone = checked.flatMap(({ field, there }) => (there ? [] : [field.label]));
    await this.takePicture();
    if (left.length) {
      // An answer can bring up more questions.
      await this.look(checked.filter((item) => item.there).map((item) => item.field));
      this.update({
        says: { text: `Your answers brought up ${left.length} more to look at.`, good: true },
      });
      return;
    }
    if (!this.state) return;
    this.update({
      step: this.state.step + 1,
      fields: checked.filter((item) => item.there).map((item) => item.field),
      buttons: this.buttons(view),
      phase: "next",
      ...this.notes(view),
      ...(gone.length ? { error: `The page no longer asks: ${gone.join(", ")}` } : {}),
    });
  }

  /** Presses the one button you chose, if it and the answers are still what you saw. */
  press(step: number, key: string, label: string) {
    const state = this.at(step);
    const button = state.buttons.find((item) => item.key === key && item.label === label);
    if (!button) throw new TaskError("That button is no longer there");
    this.work(`Pressing “${label}”`, async () => {
      const settings = await this.deps.store.settings();
      const view = await this.view();
      const window = this.mustWindow();
      window.view = view;
      // The page may have gained or lost a button elsewhere: the words are what you approved.
      const alike = view.presses.filter((item) => item.label === label);
      const now = alike.find((item) => item.key === key) ?? (alike.length === 1 ? alike[0] : undefined); // prettier-ignore
      if (!now) {
        await this.look(state.fields);
        throw new TaskError("The page changed since you looked at it. Check it again");
      }
      if (button.kind === "submit") {
        const { places } = match(state.fields, view);
        const changed = state.fields.filter(
          (field, index) => field.filled && !this.holds(field, places[index], settings, view.text),
        );
        if (changed.length) {
          await this.check(state.fields, new Map(), window);
          throw new TaskError(
            `Not sent: ${changed.map((field) => field.label).join(", ")} changed on the page since you looked. Check, then press again`,
          );
        }
      }
      const page = window.page;
      await now.frame
        .locator(`[data-herald="${now.ref}"]`)
        .click({ timeout: 8000, noWaitAfter: true })
        .catch(() => {
          throw new TaskError(
            `“${label}” may not have been pressed. Look at the window, then read the page again`,
          );
        });
      this.update({ pressed: [...state.pressed, label], doing: "Waiting for the page" });
      await Bun.sleep(1500);
      const next = await this.settled();
      const same = window.page === page && JSON.stringify(next.spots.map(kindOf)) === JSON.stringify(view.spots.map(kindOf)); // prettier-ignore
      if (same && next.spots.length) {
        // Still here: either it wants something changed, or it is slow. The answers stay.
        const wrong = new Set(next.spots.filter((spot) => spot.invalid).map((spot) => spot.label));
        await this.check(state.fields, new Map(), window);
        if (wrong.size && this.state)
          this.update({
            phase: "answers",
            fields: this.state.fields.map((field) =>
              [...wrong].some((it) => plainLabel(it) === field.label)
                ? { ...field, problem: "The page does not accept this" }
                : field,
            ),
          });
        return;
      }
      await this.look([], next);
    });
  }
}
