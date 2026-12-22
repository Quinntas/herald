import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Your everyday Firefox keeps you signed in to LinkedIn and Strider. Herald can reuse those
 * sessions instead of asking you to sign in again: it reads the cookies of that one site from
 * Firefox's cookie database (a copy, so Firefox keeps running) and hands them to its own browser.
 * Nothing else is read.
 */

export interface SessionCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

function firefoxRoot(): string | null {
  const candidates =
    process.platform === "win32"
      ? [join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Mozilla", "Firefox")]
      : process.platform === "darwin"
        ? [join(homedir(), "Library", "Application Support", "Firefox")]
        : [
            join(homedir(), ".mozilla", "firefox"),
            join(homedir(), "snap", "firefox", "common", ".mozilla", "firefox"),
          ];
  return candidates.find((path) => existsSync(join(path, "profiles.ini"))) ?? null;
}

/** Profile folders, the one Firefox opens by default first. FIREFOX_PROFILE overrides. */
export function firefoxProfiles(): string[] {
  if (process.env.FIREFOX_PROFILE) return [process.env.FIREFOX_PROFILE];
  const root = firefoxRoot();
  if (!root) return [];
  const ini = readFileSync(join(root, "profiles.ini"), "utf8");
  const sections = ini.split(/^\[/m).map((block) => {
    const name = block.slice(0, block.indexOf("]"));
    const values = Object.fromEntries(
      [...block.matchAll(/^(\w+)=(.*)$/gm)].map((match) => [match[1], (match[2] ?? "").trim()]),
    );
    return { name, values };
  });
  const resolve = (path: string, relative = "1") => (relative === "1" ? join(root, path) : path);
  const ordered: string[] = [];
  for (const section of sections) {
    if (section.name.startsWith("Install") && section.values.Default)
      ordered.push(resolve(section.values.Default));
  }
  for (const section of sections) {
    if (section.values.Path && section.values.Default === "1")
      ordered.push(resolve(section.values.Path, section.values.IsRelative));
  }
  for (const section of sections) {
    if (section.values.Path) ordered.push(resolve(section.values.Path, section.values.IsRelative));
  }
  const profiles = join(root, "Profiles");
  if (existsSync(profiles))
    for (const name of readdirSync(profiles)) ordered.push(join(profiles, name));
  return [...new Set(ordered)].filter((path) => existsSync(join(path, "cookies.sqlite")));
}

const KEEP = /^(li_at|JSESSIONID|bcookie|bscookie|lidc|liap|li_rm|li_mc|lang|li_theme|timezone)$/;

/** The LinkedIn cookies of the first Firefox profile that is signed in, or null. */
export const firefoxLinkedInSession = () =>
  firefoxSession("linkedin.com", KEEP, (cookies) =>
    cookies.some((cookie) => cookie.name === "li_at" && cookie.value.length > 10),
  );

/** Strider signs people in with Clerk, which keeps the session in `__client`. */
const KEEP_STRIDER = /^__(client|session|refresh)/;

/**
 * Whether these cookies hold a Strider session. `__client_uat` is when you signed in, 0 when you
 * are signed out; there can be a second one with a suffix.
 */
export const hasStriderCookies = (cookies: { name: string; value: string }[]) =>
  cookies.some((cookie) => cookie.name.startsWith("__client_uat") && Number(cookie.value) > 0);

/** The Strider cookies of the first Firefox profile that is signed in, or null. */
export const firefoxStriderSession = () =>
  firefoxSession(
    "onstrider.com",
    KEEP_STRIDER,
    (cookies) => hasStriderCookies(cookies) && cookies.some((cookie) => cookie.name === "__client"),
  );

function firefoxSession(
  site: string,
  keep: RegExp,
  signedIn: (cookies: SessionCookie[]) => boolean,
): SessionCookie[] | null {
  for (const profile of firefoxProfiles()) {
    const dir = mkdtempSync(join(tmpdir(), "herald-ff-"));
    try {
      // Firefox holds the database open; a copy with its write-ahead log reads consistently.
      copyFileSync(join(profile, "cookies.sqlite"), join(dir, "cookies.sqlite"));
      if (existsSync(join(profile, "cookies.sqlite-wal")))
        copyFileSync(join(profile, "cookies.sqlite-wal"), join(dir, "cookies.sqlite-wal"));
      const db = new Database(join(dir, "cookies.sqlite"));
      const rows = db
        .query(
          "select name, value, host, path, expiry, isSecure, isHttpOnly, sameSite from moz_cookies where host = ?1 or host like '%.' || ?1",
        )
        .all(site) as {
        name: string;
        value: string;
        host: string;
        path: string;
        expiry: number;
        isSecure: number;
        isHttpOnly: number;
        sameSite: number;
      }[];
      db.close();
      const now = Date.now() / 1000;
      const cookies = rows
        .filter((row) => keep.test(row.name))
        .map((row) => ({
          name: row.name,
          value: row.value,
          domain: row.host,
          path: row.path || "/",
          // Newer Firefox stores milliseconds.
          expires: row.expiry > 1e11 ? Math.floor(row.expiry / 1000) : row.expiry,
          httpOnly: row.isHttpOnly === 1,
          secure: row.isSecure === 1,
          sameSite: (row.sameSite === 2
            ? "Strict"
            : row.sameSite === 1
              ? "Lax"
              : "None") as SessionCookie["sameSite"],
        }))
        .filter((cookie) => cookie.expires > now);
      if (signedIn(cookies)) return cookies;
    } catch {
      // A profile Firefox is rewriting right now, or an old format: try the next one.
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return null;
}

/** A session from a pasted li_at value, for a server where no Firefox runs. */
export function sessionFromLiAt(value: string): SessionCookie[] {
  const clean = value
    .trim()
    .replace(/^li_at=/, "")
    .replace(/;.*$/, "");
  return [
    {
      name: "li_at",
      value: clean,
      domain: ".www.linkedin.com",
      path: "/",
      expires: Math.floor(Date.now() / 1000) + 300 * 86_400,
      httpOnly: true,
      secure: true,
      sameSite: "None",
    },
  ];
}
