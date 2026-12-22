import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  chromium,
  firefox,
  type Browser,
  type BrowserContext,
  type BrowserType,
  type Page,
  type Response,
} from "playwright";
import { DATA_DIR } from "./db/client.ts";
import {
  firefoxLinkedInSession,
  firefoxStriderSession,
  hasStriderCookies,
  type SessionCookie,
} from "./firefox.ts";
import { collectLinks, toPosts, type FeedPost, type PostLinks, type RawCard } from "./hiring.ts";
import { WINDOW_DAYS } from "../core/ssi.ts";
import { cardDays, commentedDays, connectedAt, type RawPages, type RawProfile } from "./ssi.ts";
import { StriderSignedOut, type StriderCall } from "./strider.ts";
import { YcError, YcSignedOut, type YcSite } from "./waas.ts";

/**
 * Two browsers, both Firefox (Playwright's build; `bunx playwright install firefox`):
 *
 * - A throwaway headless one that draws post images from HTML.
 * - A persistent profile in data/firefox where Herald keeps a LinkedIn session: copied from your
 *   everyday Firefox, pasted in Settings, or signed into by hand. Herald uses it to post a
 *   comment you approved when the API refuses, and to read job listings and hiring posts during a
 *   job scan. It can hold a Strider session too, to read your invitations and send the forms you
 *   approved, and a Work at a Startup one, to read Y Combinator's job directory. It never stores
 *   your password.
 *
 * HERALD_BROWSER=chromium switches both to Chromium (BROWSER_CHANNEL=msedge or chrome to use an
 * installed one).
 */

const ENGINE: "firefox" | "chromium" =
  process.env.HERALD_BROWSER === "chromium" ? "chromium" : "firefox";
const LAUNCHER: BrowserType = ENGINE === "firefox" ? firefox : chromium;
const PROFILE = join(DATA_DIR, ENGINE === "firefox" ? "firefox" : "browser");
/** Application forms get a profile of their own, so no site they lead to meets your LinkedIn. */
const FORMS = join(DATA_DIR, "forms");
const launchOptions =
  ENGINE === "firefox"
    ? { executablePath: process.env.FIREFOX_PATH }
    : {
        channel: process.env.CHROMIUM_PATH ? undefined : process.env.BROWSER_CHANNEL,
        executablePath: process.env.CHROMIUM_PATH,
      };

/** A window can only be shown where there is a screen: not in a container. */
export const CAN_SHOW =
  process.platform === "win32" ||
  process.platform === "darwin" ||
  Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);

export class BrowserError extends Error {
  override name = "BrowserError";
}

/** The sites Herald's Firefox can be signed in to. Their sessions come and go apart. */
export type Site = "linkedin" | "strider" | "yc";
const COOKIES: Record<Site, RegExp> = {
  linkedin: /(^|\.)linkedin\.com$/,
  strider: /(^|\.)onstrider\.com$/,
  yc: /(^|\.)(ycombinator|workatastartup)\.com$/,
};
const YC = "https://www.workatastartup.com/";
const YC_DIRECTORY = `${YC}companies`;
const SIGN_IN: Record<Site, string> = {
  linkedin: "https://www.linkedin.com/login",
  strider: "https://app.onstrider.com/login",
  yc: `https://account.ycombinator.com/?continue=${encodeURIComponent(YC_DIRECTORY)}`,
};
const STRIDER = "https://app.onstrider.com/";

/** What Strider's page keeps on `window`: the sign-in service it uses. */
interface Clerk {
  loaded?: boolean;
  session?: { getToken(options: { template: string }): Promise<string | null> } | null;
}

/** What a Work at a Startup page is built from, as far as Herald looks. */
interface YcPage {
  nav?: { paths?: { logout?: string | null }; currentUser?: object | null };
  profile?: object | null;
  /** Only on the directory. */
  rawAppliedTo?: unknown;
}

/** Null while the page is not there, or is not one of theirs. */
const ycPage = (page: Page): Promise<YcPage | null> =>
  page
    .evaluate(() => {
      const data = document.querySelector("[data-page]")?.getAttribute("data-page");
      return data ? (JSON.parse(data) as { props: YcPage }).props : null;
    })
    .catch(() => null);
const ycKnows = (page: YcPage | null) =>
  Boolean(page && (page.nav?.paths?.logout || page.nav?.currentUser || page.profile));

const CARD = '[role="listitem"][componentkey^="update-card-focus"]';

/** Runs in the page. The author is the last profile linked above the post's text. */
function readCards(selector: string): RawCard[] {
  return [...document.querySelectorAll<HTMLElement>(selector)].flatMap((card) => {
    const box = card.querySelector<HTMLElement>('[data-testid="expandable-text-box"]');
    if (!box) return [];
    const above = [
      ...card.querySelectorAll<HTMLAnchorElement>('a[href*="/in/"], a[href*="/company/"]'),
    ].filter((link) => link.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING);
    const link = above.at(-1);
    const label = card
      .querySelector('[aria-label^="Open control menu for post by "]')
      ?.getAttribute("aria-label");
    const text = box.innerText;
    const shown = card.innerText;
    const start = shown.indexOf(text.slice(0, 40));
    return [
      {
        key: (card.getAttribute("componentkey") ?? "").replace(
          /^update-card-focus|FeedType_.*$/g,
          "",
        ),
        author: (
          label?.slice("Open control menu for post by ".length) ??
          link?.innerText.split("\n")[0] ??
          ""
        ).trim(),
        authorUrl: link?.href ?? "",
        head: start > 0 ? shown.slice(0, start) : "",
        text,
        comments: card.querySelector('button[aria-label="Comment"]')?.textContent ?? "",
        likes: card.querySelector('button[aria-label^="Reaction button state"]')?.textContent ?? "",
        article: card.querySelector<HTMLAnchorElement>('a[href*="/pulse/"]')?.href ?? "",
      },
    ];
  });
}

const CONNECTIONS = "https://www.linkedin.com/mynetwork/invite-connect/connections/";

/** Runs in the page. A person has a link around the photo and one around the name. */
function readPeople(): { name: string; url: string }[] {
  return [...document.querySelectorAll<HTMLAnchorElement>('main a[href*="/in/"]')].flatMap(
    (link) => {
      const name = link.innerText
        .split("\n")
        .map((line) => line.trim())
        .find(Boolean);
      return name ? [{ name, url: link.href.replace(/[?#].*$/, "") }] : [];
    },
  );
}

const SENT = "https://www.linkedin.com/mynetwork/invitation-manager/sent/";

/** Runs in the page. Sections load as you scroll, so it is read again until they stop coming. */
function readProfile(): RawProfile {
  const main = document.querySelector("main");
  return {
    headings: [...document.querySelectorAll<HTMLElement>("main h2")].map((title) =>
      title.innerText.trim(),
    ),
    text: main?.innerText ?? "",
    photo: Boolean(main?.querySelector('img[src*="profile-displayphoto"]')),
    banner: Boolean(main?.querySelector('img[src*="displaybackgroundimage"]')),
  };
}

const scrollDown = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main#workspace") ?? document.scrollingElement;
    if (main) main.scrollTop = main.scrollHeight;
  });

const pause = (min: number, max: number) =>
  new Promise((resolve) => setTimeout(resolve, min + Math.random() * (max - min)));

const SIGNED_OUT = /\/(login|authwall|checkpoint|uas\/)/;

/** The signed-in browser while a scan has it open. It only reads. */
export interface Reader {
  /** Asks for a LinkedIn address from inside the page. Null when nothing came back. */
  get(url: string): Promise<{ status: number; text: string } | null>;
  /**
   * The same, but without your session: the page any visitor sees, asked for by a real browser.
   * LinkedIn answers those for articles, newsletters, topics and posts, not for companies.
   */
  visit(url: string): Promise<{ status: number; text: string } | null>;
  /** Your connections, the latest first. Opens your own list and nobody's profile. */
  connections(): Promise<{ name: string; url: string }[]>;
  /** Your own profile, connections, sent invitations and activity, for the SSI estimate. */
  mine(report: (done: number, step: string) => void): Promise<RawPages>;
  /** Scrolls through a page of posts until there are enough, no more, or no time. */
  posts(
    url: string,
    options: { most: number; until: number; onCount?: (count: number) => void },
  ): Promise<FeedPost[]>;
}

/**
 * Runs in the page. The button that sends what is in this comment box: the closest one after it.
 * The post's own Comment button and the Reply under every comment have similar names, but they
 * open a box instead of sending one, so the search stops where the comment box ends.
 */
function findSubmit(editor: Node | null): HTMLElement | null {
  const names = /^(comment|post)$/i;
  for (let around = editor?.parentElement; around; around = around.parentElement) {
    if (around.querySelectorAll('[contenteditable="true"][role="textbox"]').length > 1) return null;
    for (const button of around.querySelectorAll<HTMLElement>("button, [role='button']")) {
      const after = editor!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING;
      const sends =
        names.test(button.innerText.trim()) ||
        button.matches('[class*="comments-comment-box__submit-button"]');
      if (after && sends && button.getClientRects().length) return button;
      // The post's own Comment button: this is the whole post, not the comment box.
      if (!after && (sends || names.test(button.getAttribute("aria-label") ?? ""))) return null;
    }
  }
  return null;
}

/** Types a comment into the open post, sends it and waits to see it there. */
export async function typeComment(page: Page, text: string) {
  const editor = page.locator('[contenteditable="true"][role="textbox"]').first();
  if (!(await editor.isVisible().catch(() => false))) {
    const open = page.getByRole("button", { name: /^comment$/i }).first();
    if (await open.isVisible().catch(() => false)) await open.click();
    await pause(800, 1400);
  }
  await editor.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {
    throw new BrowserError("Could not find the comment box on that page");
  });
  await editor.scrollIntoViewIfNeeded();
  await editor.click();
  await pause(400, 900);
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    if (line) await page.keyboard.insertText(line);
    if (index < lines.length - 1) await page.keyboard.press("Shift+Enter");
    await pause(60, 160);
  }
  await pause(900, 1600);
  const submit = await page
    .waitForFunction(findSubmit, await editor.elementHandle(), { timeout: 10_000 })
    .then((found) => found.asElement())
    .catch(() => null);
  if (!submit) throw new BrowserError("Could not find the button that sends the comment");
  await submit.click();
  // The editor empties and the comment shows in the thread once LinkedIn accepts it.
  const snippet = (lines.find((line) => line.trim().length > 12) ?? text).trim().slice(0, 40);
  const posted = await page
    .waitForFunction(
      ({ snippet }) => {
        const box = document.querySelector('[contenteditable="true"][role="textbox"]');
        const emptied = !box || !(box.textContent ?? "").includes(snippet);
        const shown = document.body.innerText.includes(snippet);
        return emptied && shown;
      },
      { snippet },
      { timeout: 20_000 },
    )
    .then(() => true)
    .catch(() => false);
  if (!posted) throw new BrowserError("LinkedIn did not show the comment after sending it");
  await pause(1500, 2500);
}

export class Browsers {
  private renderer: Promise<Browser> | null = null;
  private rendererTimer: ReturnType<typeof setTimeout> | null = null;
  private profile: BrowserContext | null = null;
  private profileBusy: Promise<unknown> = Promise.resolve();
  /** Open for reading, which can take minutes. Everything that reads shares it, a tab each. */
  private shared: { context: Promise<BrowserContext>; users: number; close: () => void } | null =
    null;
  /** The site a sign-in window is open for. */
  signingIn: Site | null = null;
  signedIn: boolean | null = null;
  checkedAt: number | null = null;
  strider: { signedIn: boolean | null; checkedAt: number | null } = {
    signedIn: null,
    checkedAt: null,
  };
  /** Its cookies look the same signed in or out, so this is what the site last said. */
  yc: { signedIn: boolean | null; checkedAt: number | null } = { signedIn: null, checkedAt: null };
  onChange: () => void = () => {};

  /** Draws HTML to a PNG. The browser stays warm for a minute, for a batch of redraws. */
  async render(
    html: string,
    width: number,
    height: number,
    type: "png" | "jpeg" = "png",
  ): Promise<Uint8Array> {
    this.renderer ??= LAUNCHER.launch({ ...launchOptions, headless: true });
    const browser = await this.renderer.catch((error: unknown) => {
      this.renderer = null;
      throw new BrowserError(`Could not start the browser to draw images: ${String(error)}`);
    });
    if (this.rendererTimer) clearTimeout(this.rendererTimer);
    this.rendererTimer = setTimeout(() => {
      const closing = this.renderer;
      this.renderer = null;
      void closing?.then((open) => open.close()).catch(() => {});
    }, 60_000);
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    try {
      await page.setContent(html, { waitUntil: "load" });
      await page.evaluate(async () => {
        await document.fonts.ready;
        // Cards size their words to the space; the picture is taken once that is done.
        await (globalThis as { __fit?: Promise<void> }).__fit;
      });
      return new Uint8Array(
        await page.screenshot(type === "jpeg" ? { type, quality: 88 } : { type }),
      );
    } finally {
      await page.close();
    }
  }

  /** One job at a time in the signed-in profile, since the browser locks its folder. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.profileBusy.then(work, work);
    this.profileBusy = next.catch(() => {});
    return next;
  }

  private async openProfile(visible: boolean): Promise<BrowserContext> {
    if (this.profile) return this.profile;
    mkdirSync(PROFILE, { recursive: true });
    this.profile = await LAUNCHER.launchPersistentContext(PROFILE, {
      ...launchOptions,
      headless: !(visible && CAN_SHOW),
      viewport: visible && CAN_SHOW ? null : { width: 1280, height: 900 },
      locale: "en-US",
      ...(ENGINE === "chromium" ? { args: ["--disable-blink-features=AutomationControlled"] } : {}),
    });
    this.profile.on("close", () => {
      this.profile = null;
    });
    return this.profile;
  }

  /** A window to fill in application forms, for you and Herald to use together. */
  async openForms(): Promise<BrowserContext> {
    mkdirSync(FORMS, { recursive: true });
    return LAUNCHER.launchPersistentContext(FORMS, {
      ...launchOptions,
      headless: !CAN_SHOW,
      viewport: CAN_SHOW ? null : { width: 1280, height: 1000 },
    });
  }

  private async closeProfile() {
    const open = this.profile;
    this.profile = null;
    await open?.close().catch(() => {});
  }

  private async hasSession(context: BrowserContext): Promise<boolean> {
    const cookies = await context.cookies("https://www.linkedin.com");
    return cookies.some((cookie) => cookie.name === "li_at" && cookie.value.length > 10);
  }

  /** By its cookies. Strider itself has the last word, each time Herald asks it something. */
  private async hasStrider(context: BrowserContext): Promise<boolean> {
    const cookies = await context.cookies();
    return hasStriderCookies(cookies.filter(({ domain }) => COOKIES.strider.test(domain)));
  }

  private sawStrider(signedIn: boolean) {
    this.strider = { signedIn, checkedAt: Date.now() };
  }

  async checkSession(): Promise<boolean> {
    if (!existsSync(PROFILE)) {
      this.signedIn = false;
      this.strider.signedIn = false;
      this.yc = { signedIn: false, checkedAt: null };
      return false;
    }
    // Do not wait minutes for a scan to end just to learn what it already knows.
    if (this.shared) return this.signedIn === true;
    return this.exclusive(async () => {
      const context = await this.openProfile(false);
      try {
        this.signedIn = await this.hasSession(context);
        this.checkedAt = Date.now();
        this.sawStrider(await this.hasStrider(context));
        return this.signedIn;
      } finally {
        await this.closeProfile();
        this.onChange();
      }
    });
  }

  /** Puts a LinkedIn session into Herald's browser and checks LinkedIn accepts it. */
  importSession(cookies: SessionCookie[]): Promise<boolean> {
    return this.exclusive(async () => {
      await this.closeProfile();
      const context = await this.openProfile(false);
      try {
        await context.clearCookies({ domain: COOKIES.linkedin });
        await context.addCookies(cookies);
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto("https://www.linkedin.com/feed/", {
          waitUntil: "domcontentloaded",
          timeout: 45_000,
        });
        await pause(1500, 2500);
        const ok =
          !/\/(login|authwall|checkpoint|uas\/)/.test(page.url()) &&
          (await this.hasSession(context));
        if (!ok) await context.clearCookies({ domain: COOKIES.linkedin });
        this.signedIn = ok;
        this.checkedAt = Date.now();
        return ok;
      } finally {
        await this.closeProfile();
        this.onChange();
      }
    });
  }

  /** The session from your everyday Firefox on this computer, when it is signed in. */
  async useFirefoxSession(site: Exclude<Site, "yc"> = "linkedin"): Promise<boolean> {
    if (site === "strider") return this.useStriderSession();
    const cookies = firefoxLinkedInSession();
    if (!cookies) throw new BrowserError("Firefox on this computer is not signed in to LinkedIn");
    const ok = await this.importSession(cookies);
    if (!ok)
      throw new BrowserError(
        "LinkedIn did not accept the session from Firefox. Open LinkedIn in Firefox once, then try again.",
      );
    return ok;
  }

  private async useStriderSession(): Promise<boolean> {
    const cookies = firefoxStriderSession();
    if (!cookies) throw new BrowserError("Firefox on this computer is not signed in to Strider");
    return this.exclusive(async () => {
      await this.closeProfile();
      const context = await this.openProfile(false);
      try {
        await context.clearCookies({ domain: COOKIES.strider });
        await context.addCookies(cookies);
        const page = context.pages()[0] ?? (await context.newPage());
        const ok = await this.openStrider(page);
        if (!ok) await context.clearCookies({ domain: COOKIES.strider });
        this.sawStrider(ok);
        if (!ok)
          throw new BrowserError(
            "Strider did not accept the session from Firefox. Open Strider in Firefox once, then try again.",
          );
        return true;
      } finally {
        await this.closeProfile();
        this.onChange();
      }
    });
  }

  /** Opens Strider in this tab and says whether it knows you. */
  private async openStrider(page: Page): Promise<boolean> {
    await page.goto(STRIDER, { waitUntil: "domcontentloaded", timeout: 45_000 });
    // Signed out, Strider moves to its sign-in page meanwhile, so the wait has to survive that.
    const until = Date.now() + 30_000;
    while (Date.now() < until) {
      const known = await this.striderKnows(page);
      if (known !== null) return known;
      await pause(300, 300);
    }
    throw new BrowserError("Strider did not finish loading. Herald tries again later");
  }

  /** Null while the page is not ready to say. */
  private striderKnows(page: Page): Promise<boolean | null> {
    return page
      .evaluate(() => {
        const clerk = (window as { Clerk?: Clerk }).Clerk;
        return clerk?.loaded ? Boolean(clerk.session) : null;
      })
      .catch(() => null);
  }

  /**
   * Opens a visible window on the site's sign-in page and waits up to ten minutes for you to
   * finish. Returns at once; the status updates when the window closes.
   */
  startSignIn(site: Site = "linkedin") {
    if (this.signingIn === site) return;
    if (this.signingIn) throw new BrowserError("Finish in the sign-in window that is open first");
    if (!CAN_SHOW)
      throw new BrowserError(
        site === "strider"
          ? "There is no screen here. Strider needs Herald to run on your own computer."
          : site === "yc"
            ? "There is no screen here. Signing in to YC needs Herald to run on your own computer."
            : "There is no screen here. Paste the session instead, or run `bun run sync` on your computer.",
      );
    this.signingIn = site;
    this.onChange();
    void this.exclusive(async () => {
      await this.closeProfile();
      const context = await this.openProfile(true);
      try {
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto(SIGN_IN[site], { waitUntil: "domcontentloaded" });
        // Strider is asked in its own pages: a sign-in with Google leaves them and comes back.
        const done = async () => {
          if (site === "linkedin") return this.hasSession(context).catch(() => false);
          for (const tab of context.pages())
            if (site === "yc") {
              if (tab.url().startsWith(YC) && ycKnows(await ycPage(tab))) return true;
            } else if (tab.url().startsWith(STRIDER) && (await this.striderKnows(tab))) return true;
          return false;
        };
        const until = Date.now() + 10 * 60_000;
        let ok = false;
        while (Date.now() < until && this.profile) {
          ok = await done();
          if (ok) {
            await pause(2500, 3000);
            break;
          }
          await pause(1500, 1500);
        }
        if (site === "strider") this.sawStrider(ok);
        else if (site === "yc") {
          if (ok) await this.keepYc(context);
          this.sawYc(ok);
        } else {
          this.signedIn = this.profile ? await this.hasSession(context).catch(() => false) : false;
          this.checkedAt = Date.now();
        }
      } finally {
        await this.closeProfile();
        this.signingIn = null;
        this.onChange();
      }
    }).catch((error: unknown) => {
      console.error("[herald] sign-in window failed", error);
      this.signingIn = null;
      this.onChange();
    });
  }

  async signOut(site: Site = "linkedin") {
    await this.exclusive(async () => {
      const context = await this.openProfile(false);
      await context.clearCookies({ domain: COOKIES[site] });
      await this.closeProfile();
      if (site === "strider") this.sawStrider(false);
      else if (site === "yc") this.sawYc(false);
      else this.signedIn = false;
      this.onChange();
    });
  }

  /**
   * Opens the post in your signed-in browser, types the comment the way you would and sends it.
   * Then looks for it on the page, so a silent failure is reported as one.
   */
  comment(url: string, text: string, visible: boolean): Promise<void> {
    return this.exclusive(async () => {
      const context = await this.openProfile(visible);
      try {
        if (!(await this.hasSession(context))) {
          this.signedIn = false;
          throw new BrowserError("Sign in to LinkedIn in Settings → Browser first");
        }
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
        await pause(2500, 4000);
        if (/\/(login|authwall|checkpoint)/.test(page.url())) {
          this.signedIn = false;
          throw new BrowserError(
            "LinkedIn asked to sign in again. Sign in from Settings → Browser.",
          );
        }
        await typeComment(page, text);
      } finally {
        await this.closeProfile();
        this.onChange();
      }
    });
  }

  /**
   * Lends a tab of the signed-in browser, out of sight, to something that reads LinkedIn. A comment
   * search during a job scan gets its own tab instead of waiting for the scan to end.
   */
  read<T>(work: (reader: Reader) => Promise<T>): Promise<T> {
    return this.withTab(async (tab) => {
      if (!this.signedIn)
        throw new BrowserError(
          "Herald's Firefox is not signed in to LinkedIn. Sign in from Settings → Browser",
        );
      return work({
        get: (url) => this.fetchInside(tab, url, "include"),
        visit: (url) => this.fetchInside(tab, url, "omit"),
        posts: (url, options) => this.scrollPosts(tab, url, options),
        connections: () => this.listConnections(tab),
        mine: (report) => this.readMine(tab, report),
      });
    });
  }

  /**
   * Lends a way to talk to Strider as you: its page is opened out of sight, and each request goes
   * out from inside it, the way the page's own do.
   */
  askStrider<T>(work: (call: StriderCall) => Promise<T>): Promise<T> {
    return this.withTab(async (tab, context) => {
      const signedOut = async () => {
        // The session ended. Forgetting it keeps the next start from taking it for a good one.
        await context.clearCookies({ domain: COOKIES.strider });
        this.sawStrider(false);
        return new StriderSignedOut("Sign in to Strider in Settings first");
      };
      if (!(await this.openStrider(tab))) throw await signedOut();
      this.sawStrider(true);
      return work(async (method, path, body) => {
        const answer = await tab.evaluate(
          async ({ method, path, body }) => {
            const { session } = (window as { Clerk?: Clerk }).Clerk ?? {};
            const token = await session?.getToken({ template: "token-with-email" });
            if (!token) return null;
            const response = await fetch(`/api/${path}`, {
              method,
              headers: {
                authorization: `Bearer ${token}`,
                ...(body === undefined ? {} : { "content-type": "application/json" }),
              },
              body: body === undefined ? undefined : JSON.stringify(body),
              signal: AbortSignal.timeout(30_000),
            });
            const json: unknown = await response.json().catch(() => null);
            return { status: response.status, json };
          },
          { method, path, body },
        );
        if (!answer) throw await signedOut();
        return answer;
      });
    });
  }

  private sawYc(signedIn: boolean) {
    this.yc = { signedIn, checkedAt: Date.now() };
  }

  /**
   * YC's session lasts until the browser closes, and Herald closes its Firefox after every use.
   * This keeps it for a month, the way a browser left open would.
   */
  private async keepYc(context: BrowserContext) {
    const cookies = (await context.cookies()).filter(
      ({ domain, expires }) => COOKIES.yc.test(domain) && expires === -1,
    );
    const expires = Math.floor(Date.now() / 1000) + 30 * 86_400;
    if (cookies.length) await context.addCookies(cookies.map((cookie) => ({ ...cookie, expires })));
  }

  /** Opens Work at a Startup's directory in this tab. Null when it does not know you. */
  private async openYc(page: Page): Promise<YcPage | null> {
    await page.goto(YC_DIRECTORY, { waitUntil: "domcontentloaded", timeout: 45_000 });
    let shown = await ycPage(page);
    if (!ycKnows(shown)) {
      // YC's account can still know you after the job site forgot; it then sends you straight back.
      await page.goto(SIGN_IN.yc, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page
        .waitForURL((url) => url.href.startsWith(YC), {
          waitUntil: "domcontentloaded",
          timeout: 8_000,
        })
        .catch(() => {});
      if (!page.url().startsWith(YC)) return null;
      shown = await ycPage(page);
    }
    return ycKnows(shown) ? shown : null;
  }

  /**
   * Lends Work at a Startup's directory as you see it: the page is opened out of sight, and each
   * request goes out from inside it, the way the page's own do. It only reads.
   */
  askYc<T>(work: (site: YcSite) => Promise<T>): Promise<T> {
    return this.withTab(async (tab, context) => {
      const page = await this.openYc(tab);
      this.sawYc(page !== null);
      if (!page) throw new YcSignedOut("Sign in to Y Combinator again in Settings");
      try {
        if (page.rawAppliedTo === undefined)
          throw new YcError(
            "Work at a Startup does not show its directory yet. Finish your profile there first",
          );
        return await work({
          applied: page.rawAppliedTo,
          search: (request) =>
            tab.evaluate(async (request) => {
              // The key the page searches with. It is yours and lasts about a day.
              const { app, key } =
                (window as { AlgoliaOpts?: { app: string; key: string } }).AlgoliaOpts ?? {};
              if (!app || !key) return { status: 401, json: null };
              const response = await fetch(
                `https://${app.toLowerCase()}-dsn.algolia.net/1/indexes/*/queries`,
                {
                  method: "POST",
                  headers: { "x-algolia-application-id": app, "x-algolia-api-key": key },
                  body: JSON.stringify({ requests: [request] }),
                  signal: AbortSignal.timeout(30_000),
                },
              );
              const json: unknown = await response.json().catch(() => null);
              return { status: response.status, json };
            }, request),
          companies: (ids) =>
            tab.evaluate(async (ids) => {
              const token = document.querySelector('meta[name="csrf-token"]');
              const response = await fetch("/companies/fetch", {
                method: "POST",
                headers: {
                  accept: "application/json",
                  "content-type": "application/json",
                  "x-requested-with": "XMLHttpRequest",
                  "x-csrf-token": token?.getAttribute("content") ?? "",
                },
                body: JSON.stringify({ ids }),
                signal: AbortSignal.timeout(30_000),
              });
              const json: unknown = await response.json().catch(() => null);
              return { status: response.status, json };
            }, ids),
        });
      } finally {
        await this.keepYc(context).catch(() => {});
      }
    });
  }

  private async withTab<T>(work: (tab: Page, context: BrowserContext) => Promise<T>): Promise<T> {
    const shared = (this.shared ??= this.openShared());
    shared.users += 1;
    let page: Page | null = null;
    try {
      const context = await shared.context;
      page = await context.newPage();
      return await work(page, context);
    } finally {
      await page?.close().catch(() => {});
      shared.users -= 1;
      if (!shared.users) {
        if (this.shared === shared) this.shared = null;
        shared.close();
      }
    }
  }

  /** Holds the profile until the last reader is done, so nothing else opens it meanwhile. */
  private openShared() {
    const opened = Promise.withResolvers<BrowserContext>();
    const done = Promise.withResolvers<void>();
    // Every reader awaits it and sees the failure; this keeps it from also counting as unhandled.
    opened.promise.catch(() => {});
    void this.exclusive(async () => {
      try {
        const context = await this.openProfile(false);
        this.signedIn = await this.hasSession(context);
        this.checkedAt = Date.now();
        opened.resolve(context);
        await done.promise;
      } catch (error) {
        opened.reject(error);
      } finally {
        await this.closeProfile();
        this.onChange();
      }
    });
    return { context: opened.promise, users: 0, close: done.resolve };
  }

  /** Tabs on their way to LinkedIn. Several requests start at once and need only one page load. */
  private readonly arriving = new WeakMap<Page, Promise<unknown>>();

  private async fetchInside(page: Page, url: string, credentials: "include" | "omit") {
    if (!page.url().startsWith("https://www.linkedin.com/")) {
      const opening =
        this.arriving.get(page) ??
        page
          .goto("https://www.linkedin.com/jobs/", {
            waitUntil: "domcontentloaded",
            timeout: 45_000,
          })
          .finally(() => this.arriving.delete(page));
      this.arriving.set(page, opening);
      await opening;
    }
    return page
      .evaluate(
        async ({ address, credentials }) => {
          const response = await fetch(address, {
            credentials,
            signal: AbortSignal.timeout(25_000),
          });
          // Sent to sign in: there is no page for visitors here.
          const walled = /\/(authwall|login|uas)/.test(response.url);
          return { status: walled ? 401 : response.status, text: await response.text() };
        },
        { address: url, credentials },
      )
      .catch(() => null);
  }

  private async listConnections(page: Page): Promise<{ name: string; url: string }[]> {
    await page.goto(CONNECTIONS, { waitUntil: "domcontentloaded", timeout: 45_000 });
    if (SIGNED_OUT.test(page.url())) {
      this.signedIn = false;
      throw new BrowserError("LinkedIn asked to sign in again. Sign in from Settings → Browser.");
    }
    const person = page.locator('main a[href*="/in/"]');
    await person
      .first()
      .waitFor({ state: "attached", timeout: 20_000 })
      .catch(() => {
        throw new BrowserError("LinkedIn did not show your connections");
      });
    const found = new Map<string, { name: string; url: string }>();
    // The latest are on the first screens; a few scrolls cover a busy day.
    for (let screen = 0; screen < 4; screen += 1) {
      await pause(1200, 2000);
      for (const one of await page.evaluate(readPeople))
        if (!found.has(one.url)) found.set(one.url, one);
      await page.evaluate(() => {
        const main = document.querySelector("main#workspace") ?? document.scrollingElement;
        if (main) main.scrollTop = main.scrollHeight;
      });
    }
    return [...found.values()];
  }

  private async openMine(page: Page, url: string, ready: string) {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    if (SIGNED_OUT.test(page.url())) {
      this.signedIn = false;
      throw new BrowserError("LinkedIn asked to sign in again. Sign in from Settings → Browser.");
    }
    return page
      .locator(ready)
      .first()
      .waitFor({ state: "attached", timeout: 20_000 })
      .then(() => true)
      .catch(() => false);
  }

  /** One page after another, at the pace of someone looking at their own profile. */
  private async readMine(
    page: Page,
    report: (done: number, step: string) => void,
  ): Promise<RawPages> {
    report(5, "Opening your profile");
    if (!(await this.openMine(page, "https://www.linkedin.com/in/me/", "main h2")))
      throw new BrowserError("LinkedIn did not show your profile");
    let profile = await page.evaluate(readProfile);
    for (let screen = 0, still = 0; screen < 10 && still < 2; screen += 1) {
      await scrollDown(page);
      await pause(1500, 2400);
      const next = await page.evaluate(readProfile);
      still = next.headings.length > profile.headings.length ? 0 : still + 1;
      profile = next;
    }
    // A page that stopped halfway would say you have no experience or skills.
    if (!profile.headings.some((title) => /^(Experience|Education|Skills)/.test(title)))
      throw new BrowserError("LinkedIn showed only part of your profile. Try again later");
    const me = page
      .url()
      .replace(/[?#].*$/, "")
      .replace(/\/$/, "");

    report(25, "Counting your connections");
    await this.openMine(page, CONNECTIONS, 'main a[href*="/in/"]');
    const text = () => page.locator("main").first().innerText();
    const since = Date.now() - WINDOW_DAYS * 86_400_000;
    let connections = await text();
    for (let screen = 0, still = 0; screen < 15 && still < 2; screen += 1) {
      if ((connectedAt(connections).at(-1) ?? Infinity) < since) break;
      await scrollDown(page);
      await pause(1200, 2000);
      const next = await text();
      still = next.length > connections.length ? 0 : still + 1;
      connections = next;
    }

    report(45, "Looking at invitations you sent");
    await this.openMine(page, SENT, "main");
    await pause(2500, 3500);
    const sent = await text();

    const activity = async (tab: string, done: number, step: string, age = cardDays) => {
      report(done, step);
      await this.openMine(page, `${me}/recent-activity/${tab}/`, CARD);
      const cards = new Map<string, string>();
      for (let screen = 0, still = 0; screen < 8 && still < 2; screen += 1) {
        await pause(1500, 2400);
        const seen = await page.evaluate(
          (selector) =>
            [...document.querySelectorAll<HTMLElement>(selector)].map(
              (card) => [card.getAttribute("componentkey") ?? "", card.innerText] as const,
            ),
          CARD,
        );
        const fresh = seen.filter(([key]) => !cards.has(key));
        for (const [key, card] of fresh) cards.set(key, card);
        still = fresh.length ? 0 : still + 1;
        // The newest come first, so a screen with only old ones is the end of what counts.
        if (fresh.length && fresh.every(([, card]) => (age(card) ?? 0) >= WINDOW_DAYS)) break;
        await scrollDown(page);
      }
      return [...cards.values()];
    };
    return {
      profile,
      connections,
      sent,
      posts: await activity("all", 55, "Reading your posts"),
      comments: await activity("comments", 70, "Reading your comments", commentedDays),
      reactions: await activity("reactions", 85, "Reading your reactions"),
    };
  }

  private async scrollPosts(
    page: Page,
    url: string,
    { most, until, onCount }: Parameters<Reader["posts"]>[1],
  ): Promise<FeedPost[]> {
    const links: PostLinks = { ids: new Map(), urls: new Map() };
    const arriving: Promise<void>[] = [];
    const listen = (response: Response) => {
      if (!/linkedin\.com\/flagship-web\//.test(response.url())) return;
      arriving.push(
        response
          .text()
          .then((text) => collectLinks(text, links))
          .catch(() => {}),
      );
    };
    page.on("response", listen);
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      if (SIGNED_OUT.test(page.url())) {
        this.signedIn = false;
        throw new BrowserError("LinkedIn asked to sign in again. Sign in from Settings → Browser.");
      }
      const card = page.locator(CARD);
      await card
        .first()
        .waitFor({ state: "attached", timeout: 15_000 })
        .catch(() => {});
      // Cards are kept as they pass, since LinkedIn may drop the ones scrolled out of sight.
      const cards = new Map<string, RawCard>();
      let still = 0;
      while (true) {
        const before = cards.size;
        for (const raw of await page.evaluate(readCards, CARD)) cards.set(raw.key, raw);
        onCount?.(cards.size);
        still = cards.size > before ? 0 : still + 1;
        if (cards.size >= most || still >= 2 || Date.now() > until) break;
        await page.evaluate(() => {
          const main = document.querySelector("main#workspace") ?? document.scrollingElement;
          if (main) main.scrollTop = main.scrollHeight;
        });
        await pause(1500, 2400);
      }
      collectLinks(await page.content(), links);
      await Promise.race([Promise.allSettled(arriving), pause(5000, 5000)]);
      return toPosts([...cards.values()], links);
    } finally {
      page.off("response", listen);
    }
  }

  async close() {
    await this.closeProfile();
    const renderer = this.renderer;
    this.renderer = null;
    await renderer?.then((open) => open.close()).catch(() => {});
  }
}
