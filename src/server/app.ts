import { timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import type { SsiHabits, SsiScore } from "../core/ssi.ts";
import { applyAddress, isShortLink } from "../core/apply.ts";
import { formAddress } from "../core/fill.ts";
import { postAddress } from "../core/posts.ts";
import { applyWay } from "../core/openings.ts";
import { formIn } from "../core/tags.ts";
import { REPLY_KINDS, STYLE_NAMES, type Card, type Job, type Settings } from "../core/types.ts";
import { companyPage, EasyApplyOnly, follow } from "./apply-link.ts";
import { readApplyPage } from "./apply-page.ts";
import { Auth, AuthError, type AuthState } from "./auth.ts";
import { BrowserError, type Browsers } from "./browser.ts";
import { sessionFromLiAt, type SessionCookie } from "./firefox.ts";
import { photoPath, removePhoto, savePhoto } from "./profile.ts";
import type { Vault } from "./vault.ts";
import { ROOT } from "./db/client.ts";
import type { Filler } from "./filler.ts";
import { GoogleError, type Google } from "./google.ts";
import { LinkedInError, type LinkedIn } from "./linkedin.ts";
import { LlmError } from "./llm.ts";
import { TASKS, type Store } from "./store.ts";
import { StriderError } from "./strider.ts";
import { MEDIA_DIR, TaskError, type Tasks } from "./tasks.ts";

const DIST = resolve(process.env.HERALD_DIST || join(ROOT, "dist"));
const MAX_BODY = 12 * 1024 * 1024;

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://media.licdn.com",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const SECURITY: Record<string, string> = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

const password = z.string().min(8, "Use at least 8 characters").max(200);
const id = z.string().min(1).max(200);
const fillValues = z.record(
  z.string().max(40),
  z.union([z.string().max(20_000), z.array(z.string().max(600)).max(300)]).nullable(),
);
const text = (max: number) => z.string().max(max);
const words = z.array(z.string().trim().min(1).max(200)).max(100);

const amount = (max: number) => z.number().min(0).max(max).nullable();
const habits: z.ZodType<SsiHabits> = z.object({
  activeDays: amount(7),
  searches: amount(1000),
  profileViews: amount(1000),
  messages: amount(1000),
  replyRate: amount(100),
  groups: amount(100),
  endorsements: amount(10_000),
});
const points = z.number().min(0).max(25);
const ssiScore: z.ZodType<SsiScore> = z.object({
  at: z.number().int().positive(),
  total: z.number().min(0).max(100),
  pillars: z
    .object({ brand: points, find: points, insights: points, relationships: points })
    .nullable(),
});

const cardBase = { kicker: text(60), title: text(160) };
const cardLines = z.array(text(200)).max(16);
const cardSchema: z.ZodType<Card> = z.discriminatedUnion("template", [
  z.object({ template: z.literal("insight"), ...cardBase, points: z.array(text(200)).max(5) }),
  z.object({ template: z.literal("code"), ...cardBase, language: text(30), code: text(2000) }),
  z.object({ template: z.literal("flow"), ...cardBase, steps: z.array(text(120)).max(6) }),
  z.object({
    template: z.literal("compare"),
    ...cardBase,
    before: z.object({ label: text(40), value: text(40) }),
    after: z.object({ label: text(40), value: text(40) }),
    note: text(240),
  }),
  z.object({ template: z.literal("terminal"), ...cardBase, lines: cardLines }),
  z.object({ template: z.literal("essay"), ...cardBase, deck: text(240), quote: text(260) }),
  z.object({ template: z.literal("poster"), ...cardBase, lines: cardLines, note: text(240) }),
  z.object({ template: z.literal("diagram"), ...cardBase, lines: cardLines, note: text(240) }),
  z.object({ template: z.literal("sketch"), ...cardBase, lines: cardLines, note: text(240) }),
  z.object({
    template: z.literal("stat"),
    ...cardBase,
    value: text(20),
    lines: cardLines,
    note: text(240),
  }),
  z.object({ template: z.literal("dialogue"), ...cardBase, lines: cardLines }),
]);

const style = z.enum(STYLE_NAMES);
const conversation = z.object({
  kind: z.enum(["post", "article"]),
  url: z.string().trim().min(1).max(2000),
});
const engageSchema = z.object({
  everyDays: z.number().int().min(1).max(60),
  topics: words,
  avoid: words,
  minComments: z.number().int().min(0).max(500),
  maxAgeDays: z.number().int().min(1).max(365),
  follow: z.array(z.string().trim().min(1).max(400)).max(80),
});

const site = z.enum(["linkedin", "strider", "yc"]).default("linkedin");
/** The ones whose session can come over from your everyday Firefox. */
const reusable = z.enum(["linkedin", "strider"]).default("linkedin");
const formAnswer = z.object({
  value: z.union([text(4000), z.number()]).nullable(),
  experiences: z.array(z.union([text(200).min(1), z.number()])).max(60),
});

/** Pages save only the sections they show, whole. The rest stays as it is. */
const settingsSchema: z.ZodType<Partial<Settings>> = z
  .object({
    autoLockMinutes: z
      .number()
      .int()
      .min(0)
      .max(24 * 60),
    profile: z.object({
      name: text(120),
      headline: text(300),
      about: text(4000),
      voice: text(2000),
      signature: text(600),
      contact: z.object({
        email: text(200),
        phone: text(60),
        location: text(160),
        links: z.array(z.string().trim().min(1).max(300)).max(12),
      }),
      photo: z.string().max(200).nullable(),
    }),
    cadence: z.object({
      postDays: z.number().int().min(1).max(60),
      jobsHours: z
        .number()
        .int()
        .min(1)
        .max(24 * 14),
      draftHour: z.number().int().min(0).max(23),
    }),
    publish: z.object({
      mode: z.enum(["now", "slot"]),
      slotHour: z.number().int().min(0).max(23),
      weekdaysOnly: z.boolean(),
    }),
    privacy: z.object({ blockedTerms: words }),
    sources: z.object({
      repos: z.array(z.object({ path: text(500).min(1), label: text(80) })).max(60),
      github: text(80),
      authors: words,
      lookbackDays: z.number().int().min(1).max(60),
      t3: z.object({ enabled: z.boolean(), path: text(500) }),
    }),
    posts: z.object({ styles: z.array(style).min(1, "Keep at least one style") }),
    engage: z.object({ post: engageSchema, article: engageSchema }),
    jobs: z.object({
      queries: words,
      // One being typed can be empty or end in a space; it is saved as it is and skipped when blank.
      searches: z.array(text(400)).max(30),
      postSearches: z.array(text(200)).max(20),
      maxAgeWeeks: z.number().int().min(1).max(12),
      linkedinMinutes: z.number().min(0).max(120),
      locations: words,
      remoteOnly: z.boolean(),
      minScore: z.number().int().min(0).max(100),
      autoDraft: z.number().int().min(0).max(30),
      exclude: words,
      startups: z.boolean(),
      small: z.boolean(),
      readMail: z.boolean(),
      sources: z.object({
        linkedin: z.boolean(),
        "linkedin-posts": z.boolean(),
        hn: z.boolean(),
        remotive: z.boolean(),
        remoteok: z.boolean(),
        himalayas: z.boolean(),
        jobicy: z.boolean(),
        weworkremotely: z.boolean(),
        workingnomads: z.boolean(),
        getonbrd: z.boolean(),
        arbeitnow: z.boolean(),
        yc: z.boolean(),
        micro1: z.boolean(),
        mercor: z.boolean(),
        arc: z.boolean(),
        alignerr: z.boolean(),
        braintrust: z.boolean(),
        strider: z.boolean(),
      }),
    }),
    strider: z.object({
      everyHours: z.number().int().min(1).max(24),
      answers: z
        .array(
          z.object({
            question: text(2000).min(1),
            value: z.union([text(1000), z.number()]),
          }),
        )
        .max(200),
    }),
    fill: z.object({ auto: z.boolean(), invent: z.boolean() }),
    cvs: z
      .array(
        z.object({
          id,
          name: text(160),
          lang: z.enum(["en", "pt"]),
          file: text(300),
          driveId: z.string().nullable(),
        }),
      )
      .max(20),
    llm: z.object({ model: text(80).min(1), effort: z.enum(["low", "medium", "high"]) }),
    notifyByEmail: z.boolean(),
    browserVisible: z.boolean(),
  })
  .partial();

export interface AppOptions {
  store: Store;
  auth: Auth;
  tasks: Tasks;
  filler: Filler;
  linkedin: LinkedIn;
  google: Google;
  browsers: Browsers;
  vault: Vault;
  publicHost: string | null;
  setupCode: string | null;
  dev?: boolean;
  /** Imports a CV file and, when Drive is connected, converts it to PDF there. */
  importCv: (name: string, bytes: Uint8Array, lang: "en" | "pt") => Promise<void>;
  convertCv: (id: string) => Promise<void>;
}

class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function createApp(options: AppOptions) {
  const { store, auth, tasks, filler, linkedin, google, browsers, vault, publicHost, setupCode } =
    options;

  const readLinkedIn: Browsers["read"] = (work) => browsers.read(work);

  /** The page a job is applied to on. Once found it is kept, so LinkedIn is asked only once. */
  async function formOf(jobId: string): Promise<string> {
    const found = await store.job(jobId);
    if (!found) throw new HttpError("That job no longer exists", 404);
    const from = applyAddress(found.job, found.description);
    if (!from) throw new HttpError("This posting gives no address to apply at", 400);
    const keep = async (patch: Partial<Job>) => {
      const fresh = (await store.job(jobId))?.job;
      if (fresh) await store.saveJob({ ...fresh, ...patch });
    };
    try {
      const url = await companyPage(from, readLinkedIn);
      if (url !== from && url !== found.job.url) {
        const name = formIn(url)?.name ?? new URL(url).hostname.replace(/^www\./, "");
        await keep({ form: { name, url } });
      }
      return url;
    } catch (error) {
      if (error instanceof EasyApplyOnly) await keep({ easyApply: true });
      throw error;
    }
  }

  /** The token `bun run sync` sends. Made on first use; shown in Settings. */
  async function syncToken(rotate = false): Promise<string> {
    const current = rotate ? null : await vault.get<string>("sync-token");
    if (current) return current;
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
    await vault.set("sync-token", token);
    return token;
  }

  const activitySchema = z.object({
    id: z.string().min(1).max(300),
    kind: z.enum(["commit", "pr", "thread"]),
    repo: z.string().max(200).nullable(),
    title: z.string().max(500),
    detail: z.string().max(6000),
    url: z.string().max(1000).nullable(),
    at: z.number(),
    usedBy: z.null().optional().default(null),
    takeaway: z.string().nullable().optional(),
    checked: z.boolean().optional(),
  });
  const cookieSchema = z.object({
    name: z.string().max(100),
    value: z.string().max(4000),
    domain: z.string().max(200),
    path: z.string().max(200),
    expires: z.number(),
    httpOnly: z.boolean(),
    secure: z.boolean(),
    sameSite: z.enum(["Strict", "Lax", "None"]),
  });

  async function ingest(request: Request): Promise<Response> {
    const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const token = await vault.get<string>("sync-token");
    if (
      !token ||
      given.length !== token.length ||
      !timingSafeEqual(Buffer.from(given), Buffer.from(token))
    )
      throw new HttpError("Wrong sync token. Copy it again from Settings.", 401);
    const input = await body(
      request,
      z.object({
        items: z.array(activitySchema).max(5000),
        linkedin: z.array(cookieSchema).max(30).nullable().optional(),
        from: z.string().max(120).optional(),
      }),
    );
    const saved = await tasks.ingest(input.items.map((item) => ({ ...item, usedBy: null })));
    let session = "";
    if (input.linkedin?.length) {
      const ok = await browsers.importSession(input.linkedin as SessionCookie[]).catch(() => false);
      session = ok ? ", LinkedIn session updated" : ", LinkedIn did not accept the session";
    }
    const detail = `${saved} items from ${input.from || "your computer"}${session}`;
    await store.setMeta("sync", { lastAt: Date.now(), detail });
    store.changed();
    return json({ ok: true, saved, detail });
  }
  // OAuth `state` values, so a callback can only finish a sign-in this server started.
  const states = new Map<string, { provider: "linkedin" | "google"; at: number }>();

  const json = (body: unknown, init: ResponseInit = {}) =>
    Response.json(body, {
      ...init,
      headers: { ...SECURITY, "cache-control": "no-store", ...(init.headers as object) },
    });

  function trustedHost(request: Request): boolean {
    const host = (request.headers.get("host") ?? "").toLowerCase();
    const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    return (
      name === "localhost" ||
      host === publicHost ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(name) ||
      name.includes(":")
    );
  }

  function sameOrigin(request: Request): boolean {
    const origin = request.headers.get("origin");
    if (!origin) return request.headers.get("sec-fetch-site") !== "cross-site";
    const host = new URL(origin).host;
    if (options.dev && /^localhost:\d+$/.test(host)) return true;
    return host === request.headers.get("host");
  }

  async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY)
      throw new HttpError("That is too large", 413);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new HttpError(
        issue ? `${issue.path.join(".")}: ${issue.message}` : "Invalid request",
        400,
      );
    }
    return parsed.data;
  }

  async function bytes(request: Request): Promise<Uint8Array> {
    const data = new Uint8Array(await request.arrayBuffer());
    if (data.byteLength > MAX_BODY)
      throw new HttpError("That file is too large (12 MB at most)", 413);
    if (!data.byteLength) throw new HttpError("The file is empty", 400);
    return data;
  }

  const snapshot = async (request: Request) => {
    const plain = await store.json();
    const zipped = (request.headers.get("accept-encoding") ?? "").includes("gzip");
    return new Response(zipped ? Bun.gzipSync(plain) : plain, {
      headers: {
        ...SECURITY,
        "content-type": "application/json",
        "cache-control": "no-store",
        vary: "accept-encoding",
        ...(zipped ? { "content-encoding": "gzip" } : {}),
      },
    });
  };

  function events(request: Request): Response {
    let stop = () => {};
    const stream = new ReadableStream<string>({
      start(controller) {
        const send = (line: string) => {
          try {
            controller.enqueue(line);
          } catch {
            stop();
          }
        };
        const off = store.onChange(() => send("data: changed\n\n"));
        const offProgress = store.onProgress((data) => send(`event: progress\ndata: ${data}\n\n`));
        const beat = setInterval(() => send(": still here\n\n"), 20_000);
        stop = () => {
          off();
          offProgress();
          clearInterval(beat);
        };
        request.signal.addEventListener("abort", stop);
        send(": connected\n\n");
      },
      cancel: () => stop(),
    });
    return new Response(stream.pipeThrough(new TextEncoderStream()), {
      headers: { ...SECURITY, "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  }

  const ok = () => json({ ok: true });

  function startOAuth(provider: "linkedin" | "google"): Response {
    const now = Date.now();
    for (const [key, value] of states) if (now - value.at > 15 * 60_000) states.delete(key);
    const state = crypto.randomUUID();
    states.set(state, { provider, at: now });
    const url = provider === "linkedin" ? linkedin.authorizeUrl(state) : google.authorizeUrl(state);
    return new Response(null, { status: 302, headers: { ...SECURITY, location: url } });
  }

  /**
   * The provider sends you back here. The session cookie is SameSite=Strict, so it does not come
   * along on this cross-site return; the one-time state proves the sign-in started here. A
   * meta refresh then takes you into the app as a same-site navigation, cookie included.
   */
  async function finishOAuth(request: Request, provider: "linkedin" | "google"): Promise<Response> {
    const query = new URL(request.url).searchParams;
    const state = query.get("state") ?? "";
    const saved = states.get(state);
    states.delete(state);
    let target = `/settings?connected=${provider}`;
    if (!saved || saved.provider !== provider)
      target = `/settings?oauthError=${encodeURIComponent("That sign-in link expired. Try again.")}`;
    else if (query.get("error"))
      target = `/settings?oauthError=${encodeURIComponent(query.get("error_description") ?? query.get("error") ?? "Cancelled")}`;
    else {
      try {
        const code = query.get("code") ?? "";
        if (provider === "linkedin") {
          const session = await linkedin.finish(code);
          const settings = await store.settings();
          // Your LinkedIn picture becomes the card photo, unless you already chose one.
          let photo = settings.profile.photo;
          if (!photoPath(photo) && session.picture) {
            const picture = await fetch(session.picture).catch(() => null);
            if (picture?.ok)
              photo = await savePhoto(
                browsers,
                new Uint8Array(await picture.arrayBuffer()),
                picture.headers.get("content-type") ?? "image/jpeg",
              ).catch(() => photo);
          }
          await store.saveSettings({
            ...settings,
            profile: { ...settings.profile, name: settings.profile.name || session.name, photo },
          });
        } else await google.finish(code);
        store.changed();
      } catch (error) {
        target = `/settings?oauthError=${encodeURIComponent(error instanceof Error ? error.message : String(error))}`;
      }
    }
    const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${target.replaceAll('"', "&quot;")}"><title>Herald</title><p style="font-family:system-ui;padding:2rem">Taking you back to Herald…</p>`;
    return new Response(html, {
      headers: {
        ...SECURITY,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  async function media(path: string): Promise<Response> {
    const name = path.slice("/media/".length);
    if (!tasks.mediaExists(name)) throw new HttpError("Not found", 404);
    const file = Bun.file(join(MEDIA_DIR, name));
    return new Response(file, {
      headers: {
        ...SECURITY,
        "content-type": file.type,
        "cache-control": "private, max-age=31536000, immutable",
      },
    });
  }

  async function api(request: Request, path: string): Promise<Response> {
    const route = `${request.method} ${path}`;
    if (request.method !== "GET" && !sameOrigin(request))
      throw new HttpError("The request came from another site", 403);
    switch (route) {
      case "GET /api/health":
        return ok();
      case "POST /api/ingest":
        return await ingest(request);
      case "GET /api/boot":
        return json(await boot(request));
      case "POST /api/setup": {
        const input = await body(request, z.object({ password, code: z.string().optional() }));
        if (setupCode && input.code !== setupCode)
          throw new HttpError("Type the setup code shown in the server window", 403);
        return json({ ok: true }, { headers: { "set-cookie": await auth.setup(input.password) } });
      }
      case "POST /api/unlock": {
        const input = await body(request, z.object({ password: z.string().min(1).max(200) }));
        return json({ ok: true }, { headers: { "set-cookie": await auth.unlock(input.password) } });
      }
      case "POST /api/lock":
        return json({ ok: true }, { headers: { "set-cookie": await auth.lock(request) } });
    }

    if (!(await auth.check(request))) throw new HttpError("Locked", 401);
    const query = new URL(request.url).searchParams;
    switch (route) {
      case "GET /api/snapshot":
        return snapshot(request);
      case "GET /api/events":
        return events(request);
      case "POST /api/ping":
        return ok();
      case "POST /api/password": {
        const input = await body(request, z.object({ current: z.string(), next: password }));
        return json(
          { ok: true },
          { headers: { "set-cookie": await auth.change(input.current, input.next) } },
        );
      }
      case "POST /api/settings": {
        const next = await body(request, settingsSchema);
        const current = await store.settings();
        // The photo changes through its own upload; a form open in another tab keeps it.
        const profile = { ...(next.profile ?? current.profile), photo: current.profile.photo };
        await store.saveSettings({ ...current, ...next, profile });
        await tasks.plan();
        return ok();
      }
      case "POST /api/run": {
        const input = await body(
          request,
          z.object({
            task: z.enum(TASKS),
            topic: z.enum(["learned", "built", "awareness"]).nullable().optional(),
            style: style.nullable().optional(),
            hint: text(600).nullable().optional(),
          }),
        );
        // Drafting takes a minute or two. The answer comes now; the result arrives as an update.
        void tasks.run(input.task, { ...input, manual: true }).catch(() => {});
        return ok();
      }

      case "POST /api/post/update": {
        const input = await body(
          request,
          z.object({
            id,
            body: text(3000).optional(),
            headline: text(200).optional(),
            hashtags: z.array(text(60)).max(10).optional(),
            images: z
              .array(
                z.object({
                  id,
                  alt: text(300),
                  source: z.enum(["card", "upload"]),
                  width: z.number(),
                  height: z.number(),
                }),
              )
              .max(9)
              .optional(),
          }),
        );
        const { id: postId, ...patch } = input;
        await tasks.updatePost(postId, patch);
        return ok();
      }
      case "POST /api/post/card": {
        const input = await body(request, z.object({ id, card: cardSchema }));
        await tasks.redrawCard(input.id, input.card);
        return ok();
      }
      case "POST /api/post/restyle": {
        const input = await body(request, z.object({ id, style }));
        await tasks.restylePost(input.id, input.style);
        return ok();
      }
      case "POST /api/post/image": {
        const type = request.headers.get("content-type") ?? "";
        if (!/^image\/(png|jpeg|gif)$/.test(type))
          throw new HttpError("Use a PNG, JPEG or GIF", 400);
        await tasks.addImage(
          query.get("id") ?? "",
          await bytes(request),
          type,
          (query.get("alt") ?? "").slice(0, 300),
        );
        return ok();
      }
      case "POST /api/post/approve": {
        const input = await body(
          request,
          z.object({ id, when: z.union([z.enum(["now", "slot"]), z.number().int()]) }),
        );
        await tasks.approvePost(input.id, input.when);
        return ok();
      }
      case "POST /api/post/unschedule":
        await tasks.unschedulePost((await body(request, z.object({ id }))).id);
        return ok();
      case "POST /api/post/discard":
        await tasks.discardPost((await body(request, z.object({ id }))).id);
        return ok();

      case "POST /api/engage/update": {
        const input = await body(request, z.object({ id, body: text(1250) }));
        await tasks.updateEngagement(input.id, input.body);
        return ok();
      }
      case "POST /api/engage/switch": {
        const input = await body(request, z.object({ id, url: text(1000) }));
        await tasks.switchTarget(input.id, input.url);
        return ok();
      }
      case "POST /api/engage/start": {
        const input = await body(request, conversation);
        const { id: made } = await tasks.startComment(input.kind, input.url);
        return json({ ok: true, id: made });
      }
      case "POST /api/engage/skip": {
        const input = await body(request, conversation);
        await tasks.skipConversation(input.kind, input.url);
        return ok();
      }
      case "POST /api/engage/rewrite":
        await tasks.rewriteComment((await body(request, z.object({ id }))).id);
        return ok();
      case "POST /api/engage/approve": {
        const input = await body(request, z.object({ id, when: z.enum(["now", "slot"]) }));
        await tasks.approveEngagement(input.id, input.when);
        return ok();
      }
      case "POST /api/engage/unschedule":
        await tasks.unscheduleEngagement((await body(request, z.object({ id }))).id);
        return ok();
      case "POST /api/engage/discard":
        await tasks.discardEngagement((await body(request, z.object({ id }))).id);
        return ok();
      case "POST /api/engage/done":
        await tasks.markEngagementDone((await body(request, z.object({ id }))).id);
        return ok();

      case "GET /api/job":
        return json({ description: await tasks.jobDescription(query.get("id") ?? "") });
      case "POST /api/job/draft": {
        const input = await body(
          request,
          z.object({ id, only: z.enum(["email", "message"]).optional() }),
        );
        await tasks.draftApplication(input.id, input.only);
        return ok();
      }
      case "POST /api/job/message": {
        const input = await body(
          request,
          z.object({ id, message: z.object({ body: text(4000), note: text(300) }) }),
        );
        await tasks.updateMessage(input.id, input.message);
        return ok();
      }
      case "POST /api/job/messaged":
        await tasks.markMessaged((await body(request, z.object({ id }))).id);
        return ok();
      case "POST /api/job/update": {
        const input = await body(
          request,
          z.object({
            id,
            email: z.object({
              to: text(300),
              subject: text(200),
              body: text(6000),
              cvId: z.string().nullable(),
            }),
          }),
        );
        await tasks.updateApplication(input.id, input.email);
        return ok();
      }
      case "POST /api/job/approve":
        await tasks.approveApplication((await body(request, z.object({ id }))).id);
        return ok();
      case "POST /api/job/strider/draft":
        await tasks.draftStrider((await body(request, z.object({ id }))).id);
        return ok();
      case "POST /api/job/strider/update": {
        const input = await body(
          request,
          z.object({
            id,
            changes: z
              .array(formAnswer.extend({ index: z.number().int().min(0), question: text(4000) }))
              .max(100),
          }),
        );
        await tasks.updateStrider(input.id, input.changes);
        return ok();
      }
      case "POST /api/job/strider/approve": {
        const input = await body(
          request,
          z.object({
            id,
            questions: z.array(text(4000)).max(100),
            answers: z.array(formAnswer).max(100),
          }),
        );
        await tasks.approveStrider(input.id, input);
        return ok();
      }
      case "POST /api/job/status": {
        const input = await body(
          request,
          z.object({ id, status: z.enum(["new", "applied", "dismissed"]) }),
        );
        await tasks.setJobStatus(input.id, input.status);
        return ok();
      }

      case "POST /api/fill/start": {
        const input = await body(
          request,
          z.union([z.object({ jobId: id }), z.object({ address: text(2000) })]),
        );
        filler.mustBeFree();
        let jobId = "jobId" in input ? input.jobId : null;
        let address = "address" in input ? input.address : "";
        const given = formAddress(address);
        if ("url" in given && isShortLink(given.url)) address = await follow(given.url);
        const post = postAddress(address);
        if (post) {
          const { job, description } = await tasks.jobFromPost(post);
          if (applyWay(job) === "email") {
            await filler.startEmail(job.url, job);
            return ok();
          }
          // It wants a message or a comment. The job's own page is where those are written.
          if (!applyAddress(job, description)) return json({ ok: true, jobId: job.id });
          jobId = job.id;
        }
        const url = await (jobId ? formOf(jobId) : companyPage(address, readLinkedIn));
        // Where the page only takes emails, there is no form to open a window for. One that cannot
        // be read this way is read in the window.
        const page = await readApplyPage(url).catch(() => null);
        if (page?.emails.length && !page.form)
          await filler.startEmail(page.url, await tasks.jobByEmail(page, jobId));
        else {
          const form = page?.onward ? await companyPage(page.onward, readLinkedIn) : url;
          await filler.start({ url: form, jobId });
        }
        return ok();
      }
      case "POST /api/fill/email":
        filler.switchToEmail((await body(request, z.object({ step: z.number().int() }))).step);
        return ok();
      case "POST /api/fill/answers": {
        const input = await body(
          request,
          z.object({
            step: z.number().int(),
            values: fillValues,
          }),
        );
        await filler.fill(input.step, input.values);
        return ok();
      }
      case "POST /api/fill/press": {
        const input = await body(
          request,
          z.object({ step: z.number().int(), key: z.string().max(40), label: z.string().max(200) }),
        );
        filler.press(input.step, input.key, input.label);
        return ok();
      }
      case "POST /api/fill/read": {
        const input = await body(
          request,
          z.object({ step: z.number().int(), values: fillValues.default({}) }),
        );
        filler.reread(input.step, input.values);
        return ok();
      }
      case "POST /api/fill/redraft": {
        const input = await body(
          request,
          z.object({
            step: z.number().int(),
            key: z.string().max(40),
            now: text(20_000),
            note: text(1000),
            invent: z.boolean().default(false),
          }),
        );
        return json(
          await filler.redraft(input.step, input.key, input.now, input.note, input.invent),
        );
      }
      case "POST /api/fill/find": {
        const input = await body(
          request,
          z.object({ step: z.number().int(), key: z.string().max(40), text: text(200).min(1) }),
        );
        return json({ options: await filler.find(input.step, input.key, input.text) });
      }
      case "POST /api/fill/auto": {
        const input = await body(
          request,
          z.object({
            step: z.number().int(),
            on: z.boolean(),
            values: fillValues.default({}),
          }),
        );
        await filler.setAuto(input.step, input.on, input.values);
        return ok();
      }
      case "POST /api/fill/invent": {
        const input = await body(
          request,
          z.object({ on: z.boolean(), values: fillValues.default({}) }),
        );
        filler.setInvent(input.on, input.values);
        return ok();
      }
      case "POST /api/fill/edit":
        filler.edit((await body(request, z.object({ step: z.number().int() }))).step);
        return ok();
      case "POST /api/fill/applied":
        await filler.finish();
        return ok();
      case "POST /api/fill/give-up":
        await filler.giveUp();
        return ok();
      case "POST /api/fill/close":
        await filler.close();
        return ok();
      case "GET /api/fill/picture": {
        if (!filler.picture) throw new HttpError("No picture", 404);
        return new Response(filler.picture, {
          headers: { ...SECURITY, "content-type": "image/jpeg", "cache-control": "no-store" },
        });
      }
      case "POST /api/job/remind": {
        const input = await body(
          request,
          z.object({
            id,
            reminder: z
              .object({
                note: text(500),
                at: z.number().int().positive().nullable(),
                accept: z.object({ name: text(120), url: text(300) }).nullable(),
              })
              .nullable(),
          }),
        );
        await tasks.setReminder(input.id, input.reminder);
        return ok();
      }
      case "POST /api/job/stage": {
        const input = await body(request, z.object({ id, stage: z.enum(REPLY_KINDS).nullable() }));
        await tasks.setStage(input.id, input.stage);
        return ok();
      }
      case "POST /api/job/seen":
        await tasks.markSeen((await body(request, z.object({ id }))).id);
        return ok();

      case "POST /api/ssi": {
        await store.saveSsi(await body(request, z.object({ habits, real: ssiScore.nullable() })));
        return ok();
      }

      case "POST /api/people/mark": {
        const input = await body(
          request,
          z.object({ id: text(400).min(1), status: z.enum(["open", "done", "skipped"]) }),
        );
        await tasks.markPerson(input.id, input.status);
        return ok();
      }
      case "POST /api/people/edit": {
        const input = await body(request, z.object({ id: text(400).min(1), text: text(4000) }));
        await tasks.editPerson(input.id, input.text);
        return ok();
      }

      case "POST /api/cv/upload": {
        const name = (query.get("name") ?? "").replace(/[\\/:*?"<>|]/g, "_").slice(0, 160);
        if (!/\.(pdf|docx)$/i.test(name))
          throw new HttpError("Use a PDF or a Word (.docx) file", 400);
        await options.importCv(
          name,
          await bytes(request),
          query.get("lang") === "pt" ? "pt" : "en",
        );
        return ok();
      }
      case "POST /api/cv/convert":
        await options.convertCv((await body(request, z.object({ id }))).id);
        return ok();

      case "GET /api/linkedin/connect":
        return startOAuth("linkedin");
      case "POST /api/linkedin/disconnect":
        await linkedin.disconnect();
        store.changed();
        return ok();
      case "GET /api/google/connect":
        return startOAuth("google");
      case "POST /api/google/disconnect":
        await google.disconnect();
        store.changed();
        return ok();
      case "POST /api/browser/signin":
        browsers.startSignIn((await body(request, z.object({ site }))).site);
        return ok();
      case "POST /api/browser/firefox":
        await browsers.useFirefoxSession((await body(request, z.object({ site: reusable }))).site);
        return ok();
      case "POST /api/browser/session": {
        const input = await body(request, z.object({ liAt: z.string().trim().min(20).max(2000) }));
        if (!(await browsers.importSession(sessionFromLiAt(input.liAt))))
          throw new HttpError(
            "LinkedIn did not accept that session. Copy li_at again from a signed-in browser.",
            400,
          );
        return ok();
      }

      case "GET /api/profile/photo": {
        const file = photoPath((await store.settings()).profile.photo);
        if (!file) throw new HttpError("No photo", 404);
        return new Response(Bun.file(file), {
          headers: {
            ...SECURITY,
            "content-type": "image/jpeg",
            "cache-control": "private, no-cache",
          },
        });
      }
      case "POST /api/profile/photo": {
        const type = request.headers.get("content-type") ?? "";
        if (!/^image\/(png|jpeg|webp|gif)$/.test(type))
          throw new HttpError("Use a PNG, JPEG or WebP", 400);
        const settings = await store.settings();
        const photo = await savePhoto(browsers, await bytes(request), type);
        removePhoto(settings.profile.photo);
        await store.saveSettings({ ...settings, profile: { ...settings.profile, photo } });
        return ok();
      }
      case "POST /api/profile/photo/remove": {
        const settings = await store.settings();
        removePhoto(settings.profile.photo);
        await store.saveSettings({ ...settings, profile: { ...settings.profile, photo: null } });
        return ok();
      }

      case "GET /api/sync/token":
        return json({ token: await syncToken() });
      case "POST /api/sync/rotate":
        return json({ token: await syncToken(true) });
      case "POST /api/browser/check":
        return json({ signedIn: await browsers.checkSession() });
      case "POST /api/browser/signout":
        await browsers.signOut((await body(request, z.object({ site }))).site);
        return ok();
    }
    throw new HttpError("Not found", 404);
  }

  async function boot(request: Request): Promise<{ state: AuthState; needsCode: boolean }> {
    return { state: await auth.state(request), needsCode: setupCode !== null };
  }

  /** The page ships with the snapshot inside, so the first paint needs no second request. */
  async function page(request: Request): Promise<Response> {
    const file = Bun.file(join(DIST, "index.html"));
    if (!(await file.exists()))
      return new Response("Run `bun run build` first, or use `bun run dev`.", { status: 503 });
    const info = await boot(request);
    const data = info.state === "open" ? await store.json() : "null";
    const inline = `{"boot":${JSON.stringify(info)},"snapshot":${data}}`.replaceAll("<", "\\u003c");
    const html = (await file.text()).replace(
      "<!--boot-->",
      () => `<script id="boot" type="application/json">${inline}</script>`,
    );
    const zipped = (request.headers.get("accept-encoding") ?? "").includes("gzip");
    return new Response(zipped ? Bun.gzipSync(html) : html, {
      headers: {
        ...SECURITY,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        ...(zipped ? { "content-encoding": "gzip" } : {}),
      },
    });
  }

  const assets = new Map<
    string,
    { body: Uint8Array<ArrayBuffer>; type: string; zipped: boolean }
  >();
  async function asset(path: string): Promise<Response | null> {
    if (path.includes("..") || path === "/index.html") return null;
    let hit = assets.get(path);
    if (!hit) {
      const address = join(DIST, path);
      if (!address.startsWith(DIST) || !existsSync(address)) return null;
      const file = Bun.file(address);
      if (file.size === 0) return null;
      const data = await file.bytes();
      const zipped = /\.(js|css|svg|webmanifest)$/.test(path);
      hit = { body: zipped ? Bun.gzipSync(data, { level: 9 }) : data, type: file.type, zipped };
      assets.set(path, hit);
    }
    return new Response(hit.body, {
      headers: {
        ...SECURITY,
        "content-type": hit.type,
        "cache-control": path.startsWith("/assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
        ...(hit.zipped ? { "content-encoding": "gzip" } : {}),
      },
    });
  }

  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (!trustedHost(request)) throw new HttpError("Unknown host. Set PUBLIC_ORIGIN.", 421);
      // OAuth comes back to localhost, and cookies are per host name: keep everyone on one name.
      if (
        !publicHost &&
        url.hostname === "127.0.0.1" &&
        request.method === "GET" &&
        !path.startsWith("/api/")
      ) {
        url.hostname = "localhost";
        return Response.redirect(url.toString(), 302);
      }
      if (path === "/oauth/linkedin/callback") return await finishOAuth(request, "linkedin");
      if (path === "/oauth/google/callback") return await finishOAuth(request, "google");
      if (path.startsWith("/api/")) return await api(request, path);
      if (path.startsWith("/media/")) {
        if (!(await auth.check(request))) throw new HttpError("Locked", 401);
        return await media(path);
      }
      if (request.method !== "GET" && request.method !== "HEAD")
        throw new HttpError("Method not allowed", 405);
      const file = path === "/" ? null : await asset(path);
      if (file) return file;
      if (/\.[a-z0-9]+$/i.test(path)) throw new HttpError("Not found", 404);
      return await page(request);
    } catch (error) {
      if (error instanceof AuthError) {
        const headers: HeadersInit = error.retryAfter
          ? { "retry-after": `${error.retryAfter}` }
          : {};
        return json({ error: error.message }, { status: error.status, headers });
      }
      if (error instanceof HttpError)
        return json({ error: error.message }, { status: error.status });
      if (error instanceof TaskError || error instanceof LlmError || error instanceof BrowserError)
        return json({ error: error.message }, { status: 400 });
      if (
        error instanceof LinkedInError ||
        error instanceof GoogleError ||
        error instanceof StriderError
      )
        return json({ error: error.message }, { status: 502 });
      console.error(error);
      return json({ error: "Something went wrong on the server" }, { status: 500 });
    }
  };
}
