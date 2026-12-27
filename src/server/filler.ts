import { join } from "node:path";
import type { BrowserContext, Frame, Page } from "playwright";
import {
  autoStep,
  basicAnswer,
  buttonKind,
  canInvent,
  canRedraft,
  fillProblem,
  fitValue,
  isAbout,
  isEmpty,
  isMoot,
  isPersonal,
  isSecret,
  listOf,
  nameOf,
  optionFor,
  plainLabel,
  queriesFor,
  rowFor,
  SAYS_CLOSED,
  SAYS_SENT,
  savedAnswer,
  tagFor,
} from "../core/fill.ts";
import { questionKey } from "../core/form.ts";
import type {
  ActivityItem,
  FillField,
  FillSession,
  FillValue,
  Job,
  Settings,
} from "../core/types.ts";
import { emailsToApply, type ApplyPage } from "./apply-page.ts";
import { CV_DIR, cvFileName, cvText } from "./cv.ts";
import { readForm, readRows, type RawField, type RawForm } from "./form-page.ts";
import type { Llm } from "./llm.ts";
import { scanText } from "./privacy.ts";
import { fillPrompt, fillSchema, type FillAnswer } from "./prompts.ts";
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
  tasks: Pick<
    Tasks,
    "setJobStatus" | "jobByEmail" | "draftApplication" | "recentWork" | "findWork"
  >;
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
  times: number;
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

/** Boxes that look a place up as you type, whether or not they say so. */
const PLACE = /\b(location|city|town|address|cidade|localiza[cç][aã]o|endere[cç]o)\b/i;
/** Others that often do, and take what you typed as well. */
const LOOKS_UP =
  /\b(school|university|college|institution|company|employer|country|state|region|skills?|universidade|faculdade|empresa|pa[ií]s|estado)\b/i;
/** A box that opens with this many options or more may hold others it does not show yet. */
const MAY_HOLD_MORE = 10;
/** Asks for a code it sent you. */
const CODE =
  /\b(enter|type|check|sent|digite|enviamos)\b[^.\n]{0,80}\b(code|otp|c[oó]digo)\b|\bverification code\b|\b\d-digit code\b/i;
const OTHER_ACCOUNT =
  /\b(with|using|via|com|con) (google|linkedin|github|apple|facebook|microsoft)\b/i;

/** The page's list has nothing that is surely what was meant. */
class NotListed extends TaskError {
  constructor(readonly offered: string[]) {
    super(offered.length ? "Pick the one you mean" : "Not in its list. Pick it in the window");
  }
}

const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
const digits = (text: string) => text.replace(/\D/g, "");
const asList = (value: FillValue) =>
  value === null ? [] : typeof value === "string" ? [value] : value;
const kindOf = ({ label, type, section }: Pick<RawField, "label" | "type" | "section">) =>
  `${type}|${section}|${label}`;
/** A CV by its name, whatever a website or Drive put around it: "CV.docx.pdf" is "CV.pdf". */
const sameFile = (one: string, other: string) => {
  const bare = (file: string) =>
    cvFileName({ file })
      .replace(/(\.(pdf|docx?|odt|rtf|txt))+$/i, "")
      .toLowerCase();
  return bare(one) === bare(other);
};
/** Changes what the form asks, and is no question of its own. */
const isPart = ({ type }: Pick<FillField, "type">) => type === "entry" || type === "add";
/** Answers the website put in by reading a CV, which it does badly enough to go over them. */
const isGuess = (field: FillField) =>
  field.from === "page" && !field.personal && (field.entry || (field.type === "many" && field.search)); // prettier-ignore
/** A text about what you did. What one job was is told by the CV alone. */
const tellsOfWork = (field: FillField) => !field.entry && canRedraft(field);
/** This many questions about one list are asked by themselves, beside the rest. */
const OWN_ASK = 12;

/**
 * Where each field is now, and what the page has besides. The same element comes first, by Herald's
 * mark and then by the page's own name for it, since some pages draw a box again once it is filled
 * in. What asks the same in the same part of the form comes last.
 */
function match(fields: FillField[], view: Pick<View, "spots">) {
  const left = [...view.spots];
  const places: (Spot | undefined)[] = fields.map(() => undefined);
  const label = (spot: Spot) => plainLabel(spot.label);
  const kin = (one: string, other: string) =>
    one.startsWith(other.slice(0, 16)) || other.startsWith(one.slice(0, 16));
  // One box can be used again for the next question.
  const alike = (field: FillField, spot: Spot) =>
    field.type === "file" || kin(label(spot), field.label);
  for (const is of [
    (field: FillField, spot: Spot) => spot.key === field.key && alike(field, spot),
    (field: FillField, spot: Spot) => Boolean(field.id) && spot.id === field.id && alike(field, spot), // prettier-ignore
    (field: FillField, spot: Spot) => label(spot) === field.label && spot.section === field.section,
    (field: FillField, spot: Spot) => label(spot) === field.label && !field.entry && !spot.entry && !isPart(field), // prettier-ignore
  ])
    fields.forEach((field, index) => {
      if (places[index]) return;
      const at = left.findIndex((spot) => spot.type === field.type && is(field, spot));
      if (at >= 0) places[index] = left.splice(at, 1)[0];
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

/** What Claude wrote when asked about one question. */
interface Draft {
  why: string;
  warning: string | null;
  from: "redraft" | "invented";
}

/** The fields with what you changed in them. */
const withYours = (
  fields: FillField[],
  values: Record<string, FillValue>,
  drafted: Map<string, Draft>,
) => {
  const changed = fields.map((field): FillField => {
    const given = values[field.key];
    if (given === undefined) return field;
    const value = isEmpty(given, field.type) && field.type !== "check" ? null : given;
    if (JSON.stringify(value) === JSON.stringify(field.value)) return field;
    const draft = value === null ? undefined : drafted.get(JSON.stringify(value));
    return {
      ...field,
      value,
      from: value === null ? null : (draft?.from ?? "you"),
      basis: draft?.why ?? "",
      warning: draft?.warning ?? null,
      note: null,
      problem: fillProblem(field, value),
    };
  });
  return changed.map((field) => (isMoot(field, changed) ? { ...field, problem: null } : field));
};

export class Filler {
  state: FillSession | null = null;
  picture: Uint8Array<ArrayBuffer> | null = null;
  private window: Window | null = null;
  /** What Claude wrote when asked again, with why. Approved as it is, it is not your own words. */
  private readonly drafted = new Map<string, Draft>();
  /** What you worked on lately, as the posts use it. Read while the page opens. */
  private history: Promise<ActivityItem[]> = Promise.resolve([]);
  /** Made-up answers that were on your screen when you approved the form. */
  private readonly seen = new Set<string>();
  /** Questions of an entry whose box offered no list, so the next entry's is not tried again. */
  private readonly plain = new Set<string>();
  /** A button that sends was pressed. */
  private sent = false;
  /** Something is being typed into a list to see what it offers. */
  private finding: Promise<unknown> = Promise.resolve();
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
    // A list being looked up is let finish first.
    this.busy = this.finding.then(job).catch((error: unknown) => {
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
    void this.busy.then(() => this.goOn(before.id));
  }

  // ———————————————————————————————————————— auto apply

  /** The next step on its own, or a stop with the reason. Nothing happens unless it is on. */
  private async goOn(id: string) {
    const { state } = this;
    if (!state?.auto || state.id !== id || state.phase === "working") return;
    const unseen = state.fields
      .filter((field) => field.from === "invented" && !this.seen.has(JSON.stringify(field.value)))
      .map((field) => field.label);
    const next = autoStep(state, { sent: this.sent, unseen });
    try {
      if (next.does === "stop") this.update({ auto: false, paused: next.why });
      else if (next.does === "fill") await this.fill(state.step, {}, false);
      else if (next.does === "press")
        this.press(state.step, next.button.key, next.button.label, false);
      else {
        await this.markApplied();
        this.update({ auto: false, applied: true });
      }
    } catch (error) {
      if (this.state?.id === id) this.update({ auto: false, paused: errorText(error) });
    }
  }

  /**
   * Turns auto apply on or off. Turned on over the answers, it takes them as you see them, and
   * where it had stopped it looks at the page again first, since you may have gone on by hand.
   */
  async setAuto(step: number, on: boolean, values: Record<string, FillValue> = {}) {
    if (!on) {
      if (!this.state) throw new TaskError("No form is open");
      this.update({ auto: false, paused: null });
      return;
    }
    if (this.state?.phase === "working") {
      this.update({ auto: true, paused: null });
      return;
    }
    const state = this.at(step);
    if (state.phase === "answers") {
      const open = withYours(state.fields, values, this.drafted).find(
        (field, _, all) => !isMoot(field, all) && fillProblem(field, field.value) !== null,
      );
      if (open) throw new TaskError(`${nameOf(open)}: ${fillProblem(open, open.value)}`);
      this.update({ auto: true, paused: null });
      await this.fill(step, values).catch((error: unknown) => {
        this.update({ auto: false });
        throw error;
      });
      return;
    }
    const again = state.paused !== null || state.error !== null;
    this.update({ auto: true, paused: null });
    if (again) this.reread(step);
    else await this.goOn(state.id);
  }

  /** Whether Claude may make answers up. Turned on, it fills in what it left open. */
  setInvent(on: boolean, values: Record<string, FillValue> = {}) {
    const { state } = this;
    if (!state) throw new TaskError("No form is open");
    this.update({ invent: on });
    if (!on || state.closed || state.phase !== "answers") return;
    const fields = withYours(state.fields, values, this.drafted);
    if (fields.some((field) => isEmpty(field.value, field.type) && canInvent(field)))
      this.work("Making up what is missing", () => this.look(fields));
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
    this.seen.clear();
    this.plain.clear();
    this.sent = false;
    const { fill } = await this.deps.store.settings();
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
      ...fill,
      paused: null,
      applied: false,
    };
    return id;
  }

  /** What takes applications by email needs no window: the email is written instead. */
  async startEmail(address: string, job: Job) {
    await this.begin(address, job);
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
      auto: false,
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
    if (this.deps.llm.mode !== "none") this.history = this.deps.tasks.recentWork().catch(() => []);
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
        this.update({
          phase: "next",
          closed: true,
          auto: false,
          buttons: [],
          error: "The window was closed",
        });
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
    await this.markApplied();
    await this.close();
  }

  /** You are not going on with it: the job leaves your list, where it can be brought back. */
  async giveUp() {
    const { state } = this;
    if (!state) throw new TaskError("No form is open");
    if (!state.jobId) throw new TaskError("This form belongs to no job in your list");
    await this.deps.tasks.setJobStatus(state.jobId, "dismissed");
    await this.close();
  }

  private async markApplied() {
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
      view.presses.push(...raw.buttons.map((button) => ({ ...button, key: button.ref, frame })));
      view.text = `${view.text}\n${raw.text}`.trim();
      view.alerts.push(...raw.alerts);
      view.whole.text = `${view.whole.text}\n${raw.whole.text}`.trim();
      view.whole.mail.push(...raw.whole.mail);
      view.lang ||= raw.lang;
    }
    if (view.captcha) view.captcha = !(await this.solved(page));
    return view;
  }

  /** A captcha stays on the page once solved, and leaves its answer in the form. */
  private solved(page: Page): Promise<boolean> {
    return page
      .evaluate(() =>
        [
          ...document.querySelectorAll<HTMLInputElement>(
            '[name="g-recaptcha-response"],[name="h-captcha-response"],[name="cf-turnstile-response"]',
          ),
        ].some((item) => item.value.length > 20),
      )
      .catch(() => false);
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
    // Every language has the same levels: one look does for all.
    const known = new Map<string, string[]>();
    for (const spot of spots
      .filter((it) => it.how === "search" && !it.options.length)
      .slice(0, 40)) {
      const same = spot.entry && !spot.typed ? `${listOf(spot.section)}|${spot.label}` : "";
      const seen = known.get(same);
      if (seen) {
        spot.options = seen;
        continue;
      }
      const list = spot.frame.locator(`[data-herald="${spot.ref}"]`);
      try {
        await this.rows(spot, true);
        await list.click({ timeout: 2500 });
        await Bun.sleep(350);
        spot.options = await this.rows(spot);
        if (same && spot.options.length) known.set(same, spot.options);
        await this.leaveList(spot);
      } catch {
        // Left as a list to type in.
      }
    }
  }

  /** Closes a list. While one is open, some pages hide the rest of the form from readers. */
  private async leaveList(spot: Spot) {
    const list = spot.frame.locator(`[data-herald="${spot.ref}"]`);
    const blur = () => list.evaluate((item) => (item as HTMLElement).blur(), null, { timeout: 2500 }); // prettier-ignore
    await blur();
    await Bun.sleep(120);
    // Not Escape first: it would also close a form that is itself a window over the page.
    const open = (await list.getAttribute("aria-expanded", { timeout: 2500 })) === "true";
    if (!open && !(await this.rows(spot)).length) return;
    await list.press("Escape", { timeout: 2500 });
    await blur();
  }

  /** What a list offers now. With `mark`, only notes what is on the page before it is touched. */
  private rows({ frame, ref }: Spot, mark = false): Promise<string[]> {
    return frame.evaluate(readRows, { ref, mark });
  }

  /** Types in a list and waits for what it offers, which often comes from a server. */
  private async offered(
    spot: Spot,
    text: string,
    fits: (rows: string[]) => boolean,
    most = 12,
    /** Whether it is settled without a list, looked at now and then while none shows. */
    settled?: () => Promise<boolean>,
  ) {
    const item = spot.frame.locator(`[data-herald="${spot.ref}"]`);
    await item.fill("", { timeout: 5000 });
    await item.pressSequentially(text, { delay: 25 });
    if (spot.enter) await item.press("Enter");
    let rows: string[] = [];
    let calm = 0;
    for (let wait = 0; wait < most; wait += 1) {
      await Bun.sleep(300);
      const now = await this.rows(spot);
      calm = now.length && JSON.stringify(now) === JSON.stringify(rows) ? calm + 1 : 0;
      rows = now;
      // What was there before the last letter goes away a moment later.
      if (settled && !rows.length && wait % 3 === 2 && (await settled())) break;
      if ((rows.length && fits(rows) && calm >= 1) || calm >= (spot.enter ? 8 : 5)) break;
    }
    return rows;
  }

  /** Presses the row meant by a text, trying shorter searches when the whole finds nothing. */
  private async choose(spot: Spot, text: string, most = 12): Promise<string> {
    let offered: string[] = [];
    for (const [index, query] of queriesFor(text).entries()) {
      const rows = await this.offered(spot, query, (some) => rowFor(some, text) !== null, most);
      // One answer to the whole text is the answer, however the page writes it.
      const row =
        rowFor(rows, text) ??
        (index === 0 && rows.length === 1 && isAbout(rows[0] ?? "", text) ? rows[0] : null);
      if (row) return this.pressRow(spot, rows, row);
      if (rows.length) offered = rows;
    }
    throw new NotListed(offered.slice(0, 30));
  }

  private async pressRow({ frame }: Spot, rows: string[], row: string) {
    await frame.locator(`[data-herald-row="${rows.indexOf(row)}"]`).click({ timeout: 3000 });
    return row;
  }

  /** What the page's own list offers for a text, for you to choose from. Leaves the box empty. */
  async find(step: number, key: string, text: string): Promise<string[]> {
    const state = this.at(step);
    const field = state.fields.find((item) => item.key === key);
    if (state.phase !== "answers" || !field?.search)
      throw new TaskError("The form changed. Look at it again");
    const look = async () => {
      const view = await this.view();
      this.mustWindow().view = view;
      const spot = match(state.fields, view).places[state.fields.indexOf(field)];
      if (!spot) throw new TaskError("The form changed. Read the page again");
      const item = spot.frame.locator(`[data-herald="${spot.ref}"]`);
      await this.rows(spot, true);
      await item.click({ timeout: 5000 });
      try {
        const rows = await this.offered(spot, text.trim(), () => false, spot.enter ? 20 : 12);
        if (spot.how !== "pick" || rows.length) return rows.slice(0, 50);
        // The only one there is goes in by itself. Filling in takes it out again if you do not want it.
        const now = match([field], await this.view()).places[0];
        return (now?.value ?? []).filter((tag) => !spot.value.includes(tag));
      } finally {
        await item.fill("").catch(() => {});
        await this.leaveList(spot).catch(() => {});
      }
    };
    const found = this.finding.catch(() => {}).then(look);
    this.finding = found.catch(() => {});
    return found;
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
          : this.asksForCode(view)
            ? "This page sent you a code. Type it in the window and go on there, then read the page again."
            : this.asksToSignIn(view)
              ? "This site wants you to sign in first. Do it in the window, then read the page again. It stays signed in for the next form."
              : null,
    };
  }

  /** One box for the code, or one for each digit, and nothing else to fill in. */
  private asksForCode({ spots, text }: View) {
    return (
      spots.length > 0 &&
      spots.every((spot) => spot.how === "type" && ["text", "number", "tel"].includes(spot.type)) &&
      (spots.length === 1 || spots.every((spot) => spot.limit === 1)) &&
      CODE.test(`${spots[0]?.label} ${text}`)
    );
  }

  /** Only other sites' accounts to go on with, and no form or address to type in. */
  private asksToSignIn({ spots, presses }: View) {
    return !spots.length && presses.some(({ label }) => OTHER_ACCOUNT.test(label));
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
      .map(({ key, label, sends, times }, index) => ({
        key,
        label,
        times,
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
    const old = new Map<Spot, FillField>();
    match(keep, view).places.forEach((spot, index) => {
      if (spot) old.set(spot, keep[index] as FillField);
    });
    const labels = view.spots.map((spot) => spot.label);
    const fields = view.spots.map((spot): FillField => {
      const field = this.answer(spot, labels, settings, view.lang);
      const before = old.get(spot);
      const kept = before && !isEmpty(before.value, before.type) ? before : null;
      return kept
        ? { ...field, value: kept.value, from: kept.from, basis: kept.basis, warning: kept.warning, note: kept.note } // prettier-ignore
        : field;
    });
    const kept = new Set([...old.keys()].map((spot) => spot.key));
    const open = fields.filter(
      (field) =>
        (field.value === null && !field.personal && field.type !== "file") ||
        (isGuess(field) && !kept.has(field.key)),
    );
    if (open.length && this.deps.llm.mode !== "none") {
      this.update({
        doing: `Answering ${open.length} questions from your ${open.some(tellsOfWork) ? "CV and your repositories" : "CV"}`,
      });
      await this.askClaude(open, fields, settings).catch((error: unknown) =>
        this.update({ error: `Claude could not answer: ${errorText(error)}` }),
      );
    }
    if (!this.state) return;
    for (const field of fields)
      if (isPart(field)) field.value ??= field.type === "entry" ? "keep" : "0";
    this.update({
      step: this.state.step + 1,
      fields: fields.map((field) => ({
        ...field,
        problem: isMoot(field, fields) ? null : fillProblem(field, field.value),
      })),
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
      id: spot.id,
      section: spot.section,
      entry: spot.entry,
      label: plainLabel(spot.label),
      hint: spot.hint,
      type: spot.type,
      required: spot.required,
      options: spot.options,
      search: spot.typed && (!spot.options.length || spot.options.length >= MAY_HOLD_MORE),
      limit: spot.limit,
      value: null,
      from: null,
      basis: "",
      personal: isPersonal(spot),
      warning: null,
      filled: null,
      problem: null,
      note: null,
    };
    if (field.type === "password" || isPart(field)) return field;
    if (field.type === "file") {
      const held = settings.cvs.find((it) =>
        spot.value.some((name) => sameFile(name, cvFileName(it))),
      );
      if (held) return { ...field, value: held.id, from: "page" };
      // What is attached is not one of yours that Herald knows, so it is left as it is.
      if (spot.value.length)
        return { ...field, required: false, hint: `Attached already: ${spot.value.join(", ")}` };
      const portuguese = /^pt/i.test(lang);
      const cv = settings.cvs.find((it) => it.lang === (portuguese ? "pt" : "en")) ?? settings.cvs[0]; // prettier-ignore
      // "Autofill from resume" would write over the answers.
      return cv &&
        !/auto-?fill|pre-?fill|parse/i.test(field.label) &&
        /\b(resum[eé]|r[eé]sum[eé]|cv|curr[ií]cul\w*|curriculum)\b/i.test(field.label)
        ? { ...field, value: cv.id, from: "profile" }
        : field;
    }
    // Where a job was is not where you live, and one job's answer is not another's.
    const basic = spot.entry ? null : basicAnswer(spot, labels, settings.profile);
    if (basic) return { ...field, value: basic, from: "profile" };
    const saved =
      isSecret(spot) || spot.entry ? null : savedAnswer(field, settings.strider.answers);
    if (saved !== null) return { ...field, value: saved, from: "saved" };
    if (spot.value.length) {
      const value = field.type === "many" ? spot.value : (spot.value[0] ?? null);
      return { ...field, value, from: "page" };
    }
    return field;
  }

  /** Your work on what these questions ask. The answers do without when it takes too long. */
  private async findWork(...about: Parameters<Tasks["findWork"]>): Promise<ActivityItem[]> {
    const search = this.deps.tasks.findWork(...about).catch((error: unknown) => {
      console.error("[herald] work search:", errorText(error));
      return [];
    });
    return Promise.race([search, Bun.sleep(45_000).then(() => [])]);
  }

  /** Has Claude answer the questions given, or write one of them again. */
  private async ask(
    open: FillField[],
    settings: Settings,
    { invent, again }: { invent: boolean; again?: { now: string; note: string } },
    all: FillField[] = [],
  ) {
    const { store, llm } = this.deps;
    const state = this.state as FillSession;
    const { over } = this.mustWindow();
    const found = state.jobId ? await store.job(state.jobId) : null;
    const cvs = (
      await Promise.all(settings.cvs.map(async (cv) => ({ lang: cv.lang, text: await cvText(cv) })))
    ).filter((cv) => cv.text);
    // Only a text can tell what you worked on. Facts come from the CV.
    const page = [found?.description, this.about].filter(Boolean).join("\n\n").slice(0, 9000);
    const job = { title: state.title, company: state.company };
    const texts = open.filter(tellsOfWork).map(({ label, hint }) => [label, hint, again?.note].filter(Boolean).join("\n")); // prettier-ignore
    const [history, work] = texts.length
      ? await Promise.race([Promise.all([this.history, this.findWork(job, page, texts)]), over])
      : [[], []];
    const asked = llm.ask({
      ...fillPrompt(settings, cvs, job, page, open, {
        history,
        found: work,
        invent,
        again,
        // One more job is only right beside the jobs already there, and a text about one job
        // needs to know which.
        beside: all.filter(
          (field) =>
            field.entry &&
            !isPart(field) &&
            !isEmpty(field.value, field.type) &&
            !open.some((it) => it.key === field.key) &&
            open.some((it) =>
              again ? it.section === field.section : listOf(it.section) === listOf(field.section),
            ),
        ),
      }),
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
  async redraft(step: number, key: string, now: string, note: string, invent = false) {
    const state = this.at(step);
    const field = state.fields.find((item) => item.key === key);
    if (state.phase !== "answers" || !field)
      throw new TaskError("The form changed. Look at it again");
    if (!(invent ? canInvent(field) : canRedraft(field)))
      throw new TaskError("This one is yours to answer");
    if (this.deps.llm.mode === "none") throw new TaskError("Connect Claude first");
    const settings = await this.deps.store.settings();
    const { answers } = await this.ask(
      [field],
      settings,
      { invent, again: { now: now.trim(), note: note.trim() } },
      state.fields,
    );
    const answer = answers.find((item) => item.number === 1);
    const why = fitText(answer?.why.trim() ?? "", 300);
    const read = answer && this.valueOf(answer, field, invent);
    if (!read) return { value: null, why, warning: null, invented: false };
    const warning = await this.givesAway(field, read.value, settings);
    const from = read.invented ? "invented" : "redraft";
    this.drafted.set(JSON.stringify(read.value), { why, warning, from });
    return { value: read.value, why, warning, invented: read.invented };
  }

  /** What an answer comes to in its field. Null when Claude left it to you, or had to. */
  private valueOf(answer: FillAnswer, field: FillField, invent: boolean) {
    if (
      answer.invented
        ? !invent || !canInvent(field)
        : // That something is not in the CV rests on no line of it.
          !answer.known || (!answer.source.trim() && !isPart(field))
    )
      return null;
    const value = fitValue(
      field,
      answer.values.map((text) => (field.limit ? fitText(text.trim(), field.limit) : text.trim())),
    );
    return value === null ? null : { value, invented: Boolean(answer.invented) };
  }

  /** What a written answer says that is on your private list and not in your CV, in a sentence. */
  private async givesAway(field: FillField, value: FillValue, settings: Settings) {
    if (typeof value !== "string" || !canRedraft(field)) return null;
    const cvs = (await Promise.all(settings.cvs.map(cvText))).join("\n").toLowerCase();
    const flags = scanText(value, settings.privacy.blockedTerms).filter(
      ({ kind, match }) =>
        ["term", "secret", "link", "address"].includes(kind) && !cvs.includes(match.toLowerCase()),
    );
    return flags.length
      ? `Says ${flags.map(({ match }) => `“${match}”`).join(", ")}, which you keep private`
      : null;
  }

  private async askClaude(open: FillField[], all: FillField[], settings: Settings) {
    const { state } = this;
    if (!state) return;
    const { invent } = state;
    // A long list, such as eight jobs with eight questions each, is a piece of work by itself.
    const lists = new Map<string, FillField[]>();
    for (const field of open) {
      const list = field.entry || isPart(field) ? listOf(field.section) : "";
      lists.set(list, [...(lists.get(list) ?? []), field]);
    }
    const long = [...lists].flatMap(([list, some]) =>
      list && some.length > OWN_ASK ? [some] : [],
    );
    const rest = open.filter((field) => !long.some((some) => some.includes(field)));
    const asks = [...(rest.length ? [rest] : []), ...long];
    const results = await Promise.allSettled(
      asks.map((some) => this.ask(some, settings, { invent }, all)),
    );
    if (this.state?.id !== state.id) return;
    const answered = results.flatMap((result, index) =>
      result.status === "fulfilled" ? [{ asked: asks[index] ?? [], ...result.value }] : [],
    );
    this.update({
      title: state.title || (answered.find((it) => it.role)?.role ?? "").slice(0, 160),
      company: state.company || (answered.find((it) => it.company)?.company ?? "").slice(0, 120),
    });
    for (const { answer, field } of answered.flatMap(({ asked, answers }) =>
      answers.map((answer) => ({ answer, field: asked[answer.number - 1] })),
    )) {
      const target = field && all.find((other) => other.key === field.key);
      if (!target) continue;
      const why = fitText(answer.why.trim(), 300);
      const read = this.valueOf(answer, target, invent);
      if (target.from === "page" && target.value !== null) {
        // The website had it right, or Claude cannot tell.
        if (!read || JSON.stringify(read.value) === JSON.stringify(target.value)) continue;
        const had = asList(target.value).join(", ").replace(/\s+/g, " ");
        target.basis = `${why}${target.type === "check" ? "" : ` The page had “${had.length > 80 ? `${had.slice(0, 80)}…` : had}”.`}`; // prettier-ignore
      } else target.basis = why;
      if (!read) continue;
      target.value = read.value;
      target.from = read.invented ? "invented" : /answered before/i.test(answer.source) ? "saved" : "cv"; // prettier-ignore
      target.warning = await this.givesAway(target, read.value, settings);
    }
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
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
  async fill(step: number, values: Record<string, FillValue>, byYou = true) {
    const state = this.at(step);
    if (state.phase !== "answers") throw new TaskError("There is nothing to fill in here");
    const settings = await this.deps.store.settings();
    // What went wrong the last time it was typed in is no reason not to try again.
    const fields = withYours(state.fields, values, this.drafted).map((field, _, all) => ({
      ...field,
      problem: isMoot(field, all) ? null : fillProblem(field, field.value),
    }));
    const bad = fields.find(
      (field) => field.problem && !isEmpty(field.value, field.type) && field.type !== "password",
    );
    if (bad) throw new TaskError(`${nameOf(bad)}: ${bad.problem}`);
    if (
      fields.some(
        (it) =>
          it.type === "file" && it.value !== null && !settings.cvs.some((cv) => cv.id === it.value),
      )
    )
      throw new TaskError("That CV is no longer in Settings");
    await this.remember(fields, settings);
    if (byYou)
      for (const field of fields)
        if (field.from === "invented") this.seen.add(JSON.stringify(field.value));
    this.update({ fields, paused: null });
    this.work("Filling in your answers", () => this.type(fields, settings));
  }

  /** Your own short answers are kept for the next form. Identity numbers and promises are not. */
  private async remember(fields: FillField[], settings: Settings) {
    const yours = fields.flatMap(({ label, hint, type, value, from, entry }) =>
      from === "you" &&
      !entry &&
      typeof value === "string" &&
      value.length <= WORTH_KEEPING &&
      !["file", "password", "check", "entry", "add"].includes(type) &&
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

  /** Entries that fill the places on the page in order, once some of them are gone. */
  private renumber(fields: FillField[], spots: Spot[]): FillField[] {
    const sections = (some: Pick<FillField, "section" | "entry">[], list: string) => [
      ...new Set(some.filter((it) => it.entry && listOf(it.section) === list).map((it) => it.section)), // prettier-ignore
    ];
    return fields.map((field) => {
      if (!field.entry) return field;
      const list = listOf(field.section);
      const [was, is] = [sections(fields, list), sections(spots, list)];
      const section = was.length === is.length ? (is[was.indexOf(field.section)] ?? field.section) : field.section; // prettier-ignore
      const spot = spots.find((it) => it.section === section && it.type === field.type && plainLabel(it.label) === field.label); // prettier-ignore
      return { ...field, section, ...(spot ? { key: spot.key, id: spot.id } : {}) };
    });
  }

  /** Presses a button that adds or takes away an entry, and waits until the page shows it. */
  private async pressPart(field: FillField, done: (view: View) => boolean): Promise<View | null> {
    const before = await this.view();
    const spot = match([field], before).places[0];
    if (!spot) return null;
    // By their words: a "Delete" drawn again elsewhere on the page is no question about this.
    const known = new Set(before.presses.map((it) => it.label));
    await spot.frame.locator(`[data-herald="${spot.ref}"]`).click({ timeout: 5000 });
    for (let wait = 0; wait < 14; wait += 1) {
      await Bun.sleep(350);
      const view = await this.view();
      if (done(view)) return view;
      // Some ask whether you are sure.
      const sure = view.presses.find(
        (it) => !known.has(it.label) && /^(yes|ok|sim|confirm\w*|((yes|sim), )?(delete|remove|excluir|remover)( (it|this|entry))?)[.!]?$/i.test(it.label), // prettier-ignore
      );
      if (!sure) continue;
      known.add(sure.label);
      await sure.frame.locator(`[data-herald="${sure.ref}"]`).click({ timeout: 3000 }).catch(() => {}); // prettier-ignore
    }
    return null;
  }

  /** Takes the entries away that are not to stay, then adds the empty ones you want. */
  private async arrange(fields: FillField[], failed: Map<string, string>): Promise<FillField[]> {
    const count = ({ spots }: View, list: string) =>
      new Set(spots.filter((it) => it.entry && listOf(it.section) === list).map((it) => it.section))
        .size;
    let all = fields;
    // From the last up, so the numbers of those still to go stay the same.
    const going = fields.filter((it) => it.type === "entry" && it.value === "remove").reverse();
    for (const { section } of going) {
      const field = all.find((it) => it.type === "entry" && it.section === section);
      if (!field) continue;
      this.update({ doing: `Removing ${section}` });
      const list = listOf(section);
      const had = count(await this.view(), list);
      const view = await this.pressPart(field, (now) => count(now, list) < had).catch(() => null);
      if (view)
        all = this.renumber(all.filter((it) => !it.entry || it.section !== section), view.spots); // prettier-ignore
      else failed.set(field.key, "Could not be removed. Do it in the window");
    }
    for (const field of all.filter((it) => it.type === "add" && Number(it.value) > 0)) {
      this.update({ doing: `Adding to ${field.section}` });
      let added = 0;
      for (; added < Number(field.value); added += 1) {
        const had = (await this.view()).spots.length;
        const more = await this.pressPart(field, (now) => now.spots.length > had).catch(() => null);
        if (!more) break;
      }
      if (added < Number(field.value))
        failed.set(field.key, "Could not be added. Do it in the window");
      // Done once: filled in again, it must not add them twice.
      field.value = "0";
      field.from = null;
      field.basis = "";
    }
    return all;
  }

  private async type(given: FillField[], settings: Settings) {
    const window = this.mustWindow();
    if (!(await this.sameSpots(given, settings))) {
      await this.look(given);
      this.update({ error: "The form changed since you looked at it. Check it again" });
      return;
    }
    const failed = new Map<string, string>();
    const parts = given.some(
      (it) => it.type === "entry" || (it.type === "add" && it.value !== "0"),
    );
    const fields = parts ? await this.arrange(given, failed) : given;
    let { places } = match(fields, await this.view());
    const again = async () => ({ places } = match(fields, await this.view()));
    const offers = new Map<string, string[]>();
    // Files first: some sites read the CV and write over what was typed before it.
    const order = fields.flatMap((field, index) =>
      places[index] && !isPart(field) && !isMoot(field, fields) ? [{ field, index }] : [],
    );
    order.sort((a, b) => Number(b.field.type === "file") - Number(a.field.type === "file"));
    let uploading = order.some(({ field }) => field.type === "file" && field.value);
    let done = 0;
    for (const { field, index } of order) {
      if (uploading && field.type !== "file") {
        uploading = false;
        await Bun.sleep(2000);
      }
      if (field.type === "password") continue;
      let spot = places[index];
      if (!spot) continue;
      // Some pages draw a box again after the one before it was filled in.
      const { frame, ref, how } = spot;
      const there = `[data-herald="${ref}${how === "parts" || (how === "click" && field.type !== "check") ? ".0" : ""}"]`; // prettier-ignore
      if (
        !(await frame
          .locator(there)
          .count()
          .catch(() => 0))
      ) {
        await again();
        spot = places[index];
        if (!spot) continue;
      }
      const wanted = field.type === "check" && field.value === "no" ? [] : asList(field.value);
      if (JSON.stringify(wanted) === JSON.stringify(spot.value)) continue;
      if (!wanted.length && !spot.value.length) continue;
      // Attached once is enough: many pages would keep both.
      if (field.type === "file" && spot.value.length && this.holds(field, spot, settings, ""))
        continue;
      this.update({ doing: `Filling in ${nameOf(field).slice(0, 80)}` });
      try {
        // The page's own words for it, which is what it will show from now on.
        const row = await this.put(spot, field, settings);
        // A box ticked can take the next question away: "I currently work here".
        if (field.type === "check" && field.entry) {
          await Bun.sleep(300);
          await again();
        }
        if (row) {
          if (this.seen.has(JSON.stringify(field.value))) this.seen.add(JSON.stringify(row));
          field.value = row;
        }
      } catch (error) {
        if (error instanceof NotListed && error.offered.length)
          offers.set(field.key, error.offered);
        failed.set(
          field.key,
          error instanceof TaskError ? error.message : "Could not be filled in",
        );
      }
      done += 1;
    }
    if (done) await Bun.sleep(500);
    await this.check(fields, failed, window, offers);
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
    const cv = field.type === "file" && settings.cvs.find((it) => it.id === field.value);
    return Boolean(cv && text.includes(cvFileName(cv)));
  }

  /** Puts one answer on the page. Says which option was pressed when the page named it its way. */
  private async put(
    spot: Spot,
    field: FillField,
    settings: Settings,
  ): Promise<string | string[] | void> {
    const { frame, ref } = spot;
    const item = frame.locator(`[data-herald="${ref}"]`);
    const wanted = asList(field.value);
    const text = wanted[0] ?? "";
    switch (spot.how) {
      case "file": {
        const cv = settings.cvs.find((it) => it.id === text);
        if (cv) {
          const name = cvFileName(cv);
          const file = Bun.file(join(this.deps.cvFolder ?? CV_DIR, cv.file));
          const buffer = Buffer.from(await file.arrayBuffer());
          await item.setInputFiles({ name, mimeType: Bun.file(name).type, buffer });
        } else if (await item.evaluate((it) => (it as HTMLInputElement).files?.length))
          await item.setInputFiles([]);
        return;
      }
      case "parts":
        return this.typeParts(spot, text);
      case "pick":
        return this.pick(spot, field, wanted);
      case "press":
        return;
      case "select":
        await item.selectOption(
          wanted.map((label) => ({ label })),
          { timeout: 5000 },
        );
        return;
      case "type":
        return this.typeIn(spot, field, text);
      case "search": {
        if (!text) return;
        await this.rows(spot, true);
        await item.click({ timeout: 5000 });
        await Bun.sleep(300);
        const rows = await this.rows(spot);
        const row = optionFor(rows, text) ?? (spot.typed ? null : rowFor(rows, text));
        try {
          if (row) return await this.pressRow(spot, rows, row);
          if (!spot.typed) throw new NotListed(rows.slice(0, 30));
          return await this.choose(spot, text);
        } catch (error) {
          if (spot.typed) await item.fill("").catch(() => {});
          await this.leaveList(spot).catch(() => {});
          throw error;
        }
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

  /** Types a date into its boxes, one for the month and one for the year. */
  private async typeParts({ frame, ref, parts }: Spot, text: string) {
    const [year = "", month = "", day = ""] = text.split("-");
    for (const [index, part] of parts.entries()) {
      const box = frame.locator(`[data-herald="${ref}.${index}"]`);
      const digit = { year, month, day }[part];
      const holds = () =>
        box.evaluate((it) => Number((it as HTMLInputElement).value || it.getAttribute("aria-valuenow"))); // prettier-ignore
      await box.focus({ timeout: 5000 });
      await box.press("Backspace");
      if (!digit) continue;
      await box.pressSequentially(digit, { delay: 40 });
      if ((await holds()) !== Number(digit))
        await box.fill(digit, { timeout: 2000 }).catch(() => {});
    }
    await frame.locator(`[data-herald="${ref}.${parts.length - 1}"]`).blur().catch(() => {}); // prettier-ignore
  }

  /** Makes a box that keeps several picks hold these: takes out the others and looks up the rest. */
  private async pick(first: Spot, field: FillField, wanted: string[]): Promise<string[]> {
    // Some pages draw the whole box again with each pick, so it is found anew every time.
    const box = async () => {
      const spot = match([field], await this.view()).places[0] ?? first;
      return { spot, item: spot.frame.locator(`[data-herald="${spot.ref}"]`) };
    };
    const takeOut = async (stay: string[]) => {
      for (let most = 60; most > 0; most -= 1) {
        const { spot } = await box();
        const index = spot.value.findLastIndex((tag) => !stay.includes(tag));
        if (index < 0) return;
        const tag = spot.frame.locator(`[data-herald-tag="${spot.ref}.${index}"]`);
        const cross = tag.locator('[data-automation-id="DELETE_charm"],[aria-label*="remove" i],[class*="remove" i],[class*="delete" i],button'); // prettier-ignore
        if (await cross.count()) await cross.first().click({ timeout: 3000 });
        else {
          await tag.click({ timeout: 3000 });
          await tag.press("Delete", { timeout: 2000 });
        }
        await Bun.sleep(150);
      }
    };
    const held = [...new Set(wanted.flatMap((text) => tagFor(first.value, text) ?? []))];
    await takeOut(held);
    const missing: string[] = [];
    let offered: string[] = [];
    for (const text of wanted) {
      if (tagFor(held, text)) continue;
      let found: string | null = null;
      for (const query of queriesFor(text).slice(0, 2)) {
        const { spot, item } = await box();
        await this.rows(spot, true);
        await item.click({ timeout: 5000 });
        const rows = await this.offered(
          spot,
          query,
          (some) => tagFor(some, text) !== null,
          14,
          async () => (await box()).spot.value.some((tag) => !held.includes(tag)),
        );
        const row = tagFor(rows, text);
        if (row) {
          found = await this.pressRow(spot, rows, row);
          await Bun.sleep(250);
          break;
        }
        if (rows.length) offered = rows;
        // The only one there is goes in by itself.
        const tags = (await box()).spot.value.filter((tag) => !held.includes(tag));
        found = tagFor(tags, text);
        if (found) break;
      }
      if (found) held.push(found);
      else missing.push(text);
    }
    const { spot, item } = await box();
    await item.fill("", { timeout: 2000 }).catch(() => {});
    await this.leaveList(spot).catch(() => {});
    // Also what went in by itself and is not what was meant.
    await takeOut(held);
    if (missing.length && !held.length) throw new NotListed(offered.slice(0, 30));
    field.note = missing.length ? `Not in the page's list: ${missing.join(", ")}` : null;
    return held;
  }

  /**
   * Types a text in. Some boxes that look plain then offer a list and keep only what is picked
   * from it, so what turns up is looked at before going on.
   */
  private async typeIn(spot: Spot, field: FillField, text: string): Promise<string | void> {
    const item = spot.frame.locator(`[data-herald="${spot.ref}"]`);
    const place = PLACE.test(field.label);
    // What offered nothing for one job offers nothing for the next.
    const same = field.entry ? `${listOf(field.section)}|${field.label}` : "";
    const plain =
      field.type !== "text" ||
      !text ||
      text.length > 120 ||
      /\n/.test(text) ||
      this.plain.has(same);
    try {
      if (plain) return await item.fill(text, { timeout: 5000 });
      await this.rows(spot, true);
      if (place) {
        await item.click({ timeout: 5000 });
        try {
          return await this.choose(spot, text, 6);
        } catch (error) {
          // A list of places wants one of its own. Nothing offered at all is a plain box after all.
          await this.leaveList(spot).catch(() => {});
          if (!(error instanceof NotListed) || error.offered.length) throw error;
          if (same) this.plain.add(same);
          return await item.fill(text, { timeout: 5000 });
        }
      }
      if (LOOKS_UP.test(field.label)) {
        await item.click({ timeout: 5000 });
        const rows = await this.offered(spot, text, (some) => rowFor(some, text) !== null, 4);
        const row = rowFor(rows, text);
        if (row) return await this.pressRow(spot, rows, row);
        if (same && !rows.length) this.plain.add(same);
        return await item.fill(text, { timeout: 5000 });
      }
      await item.fill(text, { timeout: 5000 });
      await Bun.sleep(120);
      const rows = await this.rows(spot);
      const row = rowFor(rows, text);
      if (row) return await this.pressRow(spot, rows, row);
    } finally {
      await item.blur().catch(() => {});
    }
  }

  private holds(field: FillField, spot: Spot | undefined, settings: Settings, text: string) {
    if (this.attached(field, text, settings)) return true;
    if (!spot) return false;
    const now = spot.value;
    if (field.type === "file") {
      const cv = settings.cvs.find((it) => it.id === field.value);
      return Boolean(cv && now.some((name) => sameFile(name, cvFileName(cv))));
    }
    const wanted = asList(field.value);
    if (field.type === "check") return (now[0] === "yes") === (wanted[0] === "yes");
    if (field.type === "tel")
      return digits(now[0] ?? "").endsWith(digits(wanted[0] ?? "").slice(-8));
    if (spot.how === "pick")
      return now.length === wanted.length && wanted.every((tag) => tagFor(now, tag) !== null);
    if (field.type === "many")
      return now.length === wanted.length && wanted.every((option) => now.includes(option));
    const plain = (value = "") => questionKey(value);
    const within = (part: string, whole: string) => {
      const all = whole.split(" ");
      return part.split(" ").every((word) => all.includes(word));
    };
    // A list may show a choice longer or shorter than its option: "+1" for "United States +1".
    if (spot.how === "search" || PLACE.test(field.label)) {
      const [is, was] = [plain(now[0]), plain(wanted[0])];
      return Boolean(is && was) && (within(was, is) || within(is, was));
    }
    return plain(now[0]) === plain(wanted[0]);
  }

  /** Reads the page back, so what you see here is what the form holds and not what was meant. */
  private async check(
    fields: FillField[],
    failed: Map<string, string>,
    window: Window,
    offers = new Map<string, string[]>(),
  ) {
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
      if (isPart(field) || isMoot(field, fields))
        return {
          field: { ...field, key, filled: null, problem: failed.get(field.key) ?? null },
          there: spot !== undefined,
        };
      const rows = offers.get(field.key);
      // You choose among what the page offered for it, and it is typed in again.
      if (spot && rows)
        return {
          field: { ...field, key, options: rows, search: true, filled: false, problem: failed.get(field.key) ?? null }, // prettier-ignore
          there: true,
        };
      if (!spot && !(field.type === "file" && field.value))
        return { field: { ...field, filled: null }, there: false };
      if (
        !["password", "file"].includes(field.type) &&
        isEmpty(field.value, field.type) &&
        spot?.value.length
      )
        // prettier-ignore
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
    // One answer in an entry often takes another question of it away, which is as it should be.
    const gone = checked.flatMap(({ field, there }) => (there || field.entry ? [] : [field.label]));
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
      phase: offers.size ? "answers" : "next",
      ...this.notes(view),
      ...(gone.length ? { error: `The page no longer asks: ${gone.join(", ")}` } : {}),
    });
  }

  /** Presses the one button you chose, if it and the answers are still what you saw. */
  press(step: number, key: string, label: string, byYou = true) {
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
            `Not sent: ${changed.map(nameOf).join(", ")} changed on the page since you looked. Check, then press again`,
          );
        }
      }
      // Stopped while this was on its way: the button is left for you.
      if (!byYou && !this.state?.auto) {
        this.update({ phase: "next" });
        return;
      }
      const page = window.page;
      // Noted first: a press that seems to fail may still have gone through.
      this.sent ||= button.kind === "submit";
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
        const at = (it: Pick<FillField, "section" | "label">) => `${it.section}|${plainLabel(it.label)}`; // prettier-ignore
        const wrong = new Set(next.spots.filter((spot) => spot.invalid).map(at));
        await this.check(state.fields, new Map(), window);
        if (wrong.size && this.state)
          this.update({
            phase: "answers",
            fields: this.state.fields.map((field) =>
              wrong.has(at(field)) ? { ...field, problem: "The page does not accept this" } : field,
            ),
          });
        return;
      }
      await this.look([], next);
    });
  }
}
