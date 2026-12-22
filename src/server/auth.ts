import { createHash, randomBytes } from "node:crypto";
import { eq, lt, or } from "drizzle-orm";
import * as t from "./db/schema.ts";
import type { Store } from "./store.ts";

const COOKIE = "herald_session";
const MAX_AGE = 30 * 86_400_000;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export type AuthState = "setup" | "locked" | "open";

/**
 * One master password for the whole app. It is stored as an Argon2id hash, sessions are random
 * tokens kept only as digests, and repeated wrong guesses wait longer each time.
 */
export class Auth {
  private failures = 0;
  private blockedUntil = 0;
  private hash: string | null | undefined;

  constructor(
    private readonly store: Store,
    private readonly secure: boolean,
  ) {}

  private async passwordHash(): Promise<string | null> {
    if (this.hash === undefined) this.hash = await this.store.getMeta<string>("password");
    return this.hash;
  }

  async state(request: Request): Promise<AuthState> {
    if (!(await this.passwordHash())) return "setup";
    return (await this.check(request)) ? "open" : "locked";
  }

  private token(request: Request): string | null {
    return new Bun.CookieMap(request.headers.get("cookie") ?? "").get(COOKIE);
  }

  async check(request: Request): Promise<boolean> {
    const token = this.token(request);
    if (!token || !(await this.passwordHash())) return false;
    const { db } = this.store;
    const id = digest(token);
    const [session] = await db.select().from(t.sessions).where(eq(t.sessions.id, id));
    if (!session) return false;
    const now = Date.now();
    const { autoLockMinutes } = await this.store.settings();
    const idle = autoLockMinutes > 0 && now - session.lastSeen > autoLockMinutes * 60_000;
    if (idle || now - session.createdAt > MAX_AGE) {
      await db.delete(t.sessions).where(eq(t.sessions.id, id));
      return false;
    }
    if (now - session.lastSeen > 30_000) {
      await db.update(t.sessions).set({ lastSeen: now }).where(eq(t.sessions.id, id));
    }
    return true;
  }

  async setup(password: string): Promise<string> {
    if (await this.passwordHash()) throw new AuthError("A master password already exists", 409);
    await this.setPassword(password);
    return this.open();
  }

  async setPassword(password: string) {
    const hash = await Bun.password.hash(password, {
      algorithm: "argon2id",
      memoryCost: 65_536,
      timeCost: 3,
    });
    await this.store.setMeta("password", hash);
    await this.store.db.delete(t.sessions);
    this.hash = hash;
  }

  async unlock(password: string): Promise<string> {
    const wait = Math.ceil((this.blockedUntil - Date.now()) / 1000);
    if (wait > 0) throw new AuthError(`Too many tries. Wait ${wait} seconds.`, 429, wait);
    if (!(await this.verify(password))) throw new AuthError("That is not the master password", 401);
    return this.open();
  }

  /** Counts the miss before checking, so parallel guesses cannot slip past the limit. */
  private async verify(password: string): Promise<boolean> {
    this.failures += 1;
    if (this.failures >= 5) {
      const seconds = Math.min(300, 5 * 2 ** (this.failures - 5));
      this.blockedUntil = Date.now() + seconds * 1000;
    }
    const hash = await this.passwordHash();
    const ok = hash !== null && (await Bun.password.verify(password, hash));
    if (ok) {
      this.failures = 0;
      this.blockedUntil = 0;
    }
    return ok;
  }

  async change(current: string, next: string): Promise<string> {
    const wait = Math.ceil((this.blockedUntil - Date.now()) / 1000);
    if (wait > 0) throw new AuthError(`Too many tries. Wait ${wait} seconds.`, 429, wait);
    if (!(await this.verify(current))) throw new AuthError("The current password is wrong", 401);
    await this.setPassword(next);
    return this.open();
  }

  private async open(): Promise<string> {
    const now = Date.now();
    const token = randomBytes(32).toString("base64url");
    const { db } = this.store;
    await db
      .delete(t.sessions)
      .where(or(lt(t.sessions.createdAt, now - MAX_AGE), lt(t.sessions.lastSeen, now - MAX_AGE)));
    await db.insert(t.sessions).values({ id: digest(token), createdAt: now, lastSeen: now });
    return this.cookie(token, MAX_AGE / 1000);
  }

  async lock(request: Request): Promise<string> {
    const token = this.token(request);
    if (token) await this.store.db.delete(t.sessions).where(eq(t.sessions.id, digest(token)));
    return this.cookie("", 0);
  }

  private cookie(value: string, maxAge: number) {
    return new Bun.Cookie(COOKIE, value, {
      httpOnly: true,
      sameSite: "strict",
      path: "/",
      secure: this.secure,
      maxAge,
    }).toString();
  }
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "AuthError";
  }
}
