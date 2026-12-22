import { randomInt } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Cv, Settings } from "../core/types.ts";
import { discoverRepos, gitIdentity } from "./activity.ts";
import { createApp } from "./app.ts";
import { Auth } from "./auth.ts";
import { Browsers, CAN_SHOW } from "./browser.ts";
import { contactIn, CV_DIR, cvText, signatureFor } from "./cv.ts";
import { DATA_DIR, openDb } from "./db/client.ts";
import { Filler } from "./filler.ts";
import { firefoxLinkedInSession, firefoxStriderSession } from "./firefox.ts";
import { Google } from "./google.ts";
import { LinkedIn } from "./linkedin.ts";
import { Llm } from "./llm.ts";
import { PHOTO_DIR, photoPath, savePhoto } from "./profile.ts";
import { Store } from "./store.ts";
import { defaultT3Path, t3Found } from "./t3.ts";
import { Tasks, TaskError } from "./tasks.ts";
import { Vault } from "./vault.ts";

const { env } = process;
const dev = env.HERALD_DEV === "1";
const host = env.HOST || "127.0.0.1";
const port = Number(env.PORT || 4620);
const origin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN) : null;
const local = host === "127.0.0.1" || host === "localhost" || host === "::1";
// The address OAuth sends you back to. Register exactly these in LinkedIn and Google.
const appUrl = (origin?.origin ?? `http://localhost:${port}`).replace(/\/$/, "");
const log = (message: string) => console.log(`[herald] ${message}`);

const turso = env.TURSO_DATABASE_URL;
const db = await openDb({
  url: turso || env.HERALD_DB || join(DATA_DIR, "herald.db"),
  authToken: env.TURSO_AUTH_TOKEN || undefined,
});
const store = new Store(db);
const vault = new Vault(store);
const auth = new Auth(store, origin?.protocol === "https:");
const llm = new Llm();
const linkedin = new LinkedIn(
  vault,
  env.LINKEDIN_CLIENT_ID,
  env.LINKEDIN_CLIENT_SECRET,
  `${appUrl}/oauth/linkedin/callback`,
);
const google = new Google(
  vault,
  env.GOOGLE_CLIENT_ID,
  env.GOOGLE_CLIENT_SECRET,
  `${appUrl}/oauth/google/callback`,
);
const browsers = new Browsers();
const tasks = new Tasks({ store, llm, linkedin, google, browsers, appUrl });
// Strider is checked only while signed in there, so signing in or out changes the plan.
let onStrider = browsers.strider.signedIn;
// Nothing in the browser says whether YC knows you, so what it last said is kept here.
browsers.yc = (await store.getMeta<typeof browsers.yc>("yc")) ?? browsers.yc;
let ycSaid = browsers.yc;
browsers.onChange = () => {
  if (browsers.yc !== ycSaid) {
    ycSaid = browsers.yc;
    void store.setMeta("yc", ycSaid).catch(() => {});
  }
  if (browsers.strider.signedIn === onStrider) return store.changed();
  onStrider = browsers.strider.signedIn;
  void tasks.plan().catch(() => store.changed());
};

const filler = new Filler({ store, llm, tasks, open: () => browsers.openForms() });

store.tasks = () => tasks.states;
store.filling = () => filler.state;

// Reading Firefox's cookie database copies a file, so the answer is kept for a few minutes.
let firefoxCheck = { at: 0, linkedin: false, strider: false };
const inFirefox = () => {
  if (Date.now() - firefoxCheck.at > 5 * 60_000)
    firefoxCheck = {
      at: Date.now(),
      linkedin: Boolean(firefoxLinkedInSession()),
      strider: Boolean(firefoxStriderSession()),
    };
  return firefoxCheck;
};

store.connections = async () => {
  const [li, g, folderUrl, canRead, settings, sync] = await Promise.all([
    linkedin.session(),
    google.session(),
    google.folderUrl(),
    google.canRead(),
    store.settings(),
    store.getMeta<{ lastAt: number; detail: string }>("sync"),
  ]);
  const t3Path = settings.sources.t3.path || defaultT3Path();
  return {
    linkedin: {
      configured: linkedin.configured,
      connected: Boolean(li),
      name: li?.name ?? null,
      picture: li?.picture ?? null,
      expiresAt: li?.expiresAt ?? null,
    },
    google: {
      configured: google.configured,
      connected: Boolean(g),
      email: g?.email ?? null,
      folderUrl,
      canRead,
    },
    browser: {
      signedIn: browsers.signedIn === true,
      checkedAt: browsers.checkedAt,
      open: browsers.signingIn === "linkedin",
      canShow: CAN_SHOW,
      firefoxSession: inFirefox().linkedin,
    },
    strider: {
      signedIn: browsers.strider.signedIn === true,
      checkedAt: browsers.strider.checkedAt,
      open: browsers.signingIn === "strider",
      firefoxSession: inFirefox().strider,
    },
    yc: {
      signedIn: browsers.yc.signedIn === true,
      checkedAt: browsers.yc.checkedAt,
      open: browsers.signingIn === "yc",
    },
    t3: {
      found: t3Found(t3Path),
      path: t3Path,
      threads: (await store.activitySince(Date.now() - 14 * 86_400_000)).filter(
        (item) => item.kind === "thread",
      ).length,
    },
    sync: { lastAt: sync?.lastAt ?? null, detail: sync?.detail ?? null },
    llm: { mode: llm.mode, detail: llm.detail },
  };
};

// ———————————————————————————————————————— first run

const JOB_FOLDER = env.HERALD_PROFILE_DIR || join(homedir(), ".t3", "projects", "job");

/** Pulls a `## Heading` section out of a markdown file. */
const section = (markdown: string, heading: string) =>
  markdown
    .match(new RegExp(`##\\s+${heading}\\s*\\n([\\s\\S]*?)(?=\\n---|\\n##\\s|$)`, "i"))?.[1]
    ?.trim() ?? "";

async function importCv(name: string, bytes: Uint8Array, lang: "en" | "pt") {
  const settings = await store.settings();
  const cv: Cv = {
    id: crypto.randomUUID(),
    name: name.replace(/\.(pdf|docx)$/i, ""),
    lang,
    file: `${crypto.randomUUID()}-${name}`,
    driveId: null,
  };
  await Bun.write(join(CV_DIR, cv.file), bytes);
  await store.saveSettings({ ...settings, cvs: [...settings.cvs, cv] });
  if (name.toLowerCase().endsWith(".docx") && (await google.session()))
    await convertCv(cv.id).catch(() => {});
}

/** Word files go through Drive: upload as a Google Doc, export as PDF, keep the PDF here. */
async function convertCv(id: string) {
  const settings = await store.settings();
  const cv = settings.cvs.find((item) => item.id === id);
  if (!cv) throw new TaskError("That CV no longer exists");
  if (!cv.file.toLowerCase().endsWith(".docx")) throw new TaskError("This CV is already a PDF");
  if (!(await google.session())) throw new TaskError("Connect Google to convert Word files to PDF");
  const bytes = await Bun.file(join(CV_DIR, cv.file)).bytes();
  const doc = await google.upload({
    name: cv.name,
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    bytes,
    convertTo: "application/vnd.google-apps.document",
  });
  const pdf = await google.exportPdf(doc.id);
  const file = cv.file.replace(/\.docx$/i, ".pdf");
  await Bun.write(join(CV_DIR, file), pdf);
  const fresh = await store.settings();
  await store.saveSettings({
    ...fresh,
    cvs: fresh.cvs.map((item) => (item.id === id ? { ...item, file, driveId: doc.id } : item)),
  });
}

async function seed() {
  if (await store.getMeta("seeded")) return;
  const settings: Settings = await store.settings();
  const identity = await gitIdentity().catch(() => ({ names: [], login: "" }));
  settings.sources.authors = identity.names;
  settings.sources.github = identity.login;
  settings.sources.repos = await discoverRepos(identity.names).catch(() => []);

  // Organization and project names are project details: they go on the private list, which
  // matches anywhere in a word. Generic repository names ("flow", "job") would flag every post.
  const generic =
    /^(?:app|api|web|site|flow|job|jobs|test|demo|docs|infra|core|server|client|game|game-test|scratch|tmp)$/i;
  const terms = new Set<string>();
  for (const repo of settings.sources.repos) {
    const remote = Bun.spawnSync(["git", "-C", repo.path, "remote", "get-url", "origin"])
      .stdout.toString()
      .trim();
    const [, owner, name] = remote.match(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/) ?? [];
    if (owner && identity.login && owner.toLowerCase() !== identity.login.toLowerCase())
      terms.add(owner);
    for (const label of [repo.label, name ?? ""]) {
      const stem = label.split(/[-_]/)[0] ?? "";
      if (stem.length >= 5 && !generic.test(stem) && !generic.test(label)) terms.add(stem);
    }
  }
  const lower = new Set<string>();
  settings.privacy.blockedTerms = [...terms].filter((term) => {
    const key = term.toLowerCase();
    if (lower.has(key)) return false;
    lower.add(key);
    return true;
  });

  const profileFile = join(JOB_FOLDER, "linkedin-profile.md");
  if (existsSync(profileFile)) {
    const markdown = readFileSync(profileFile, "utf8");
    settings.profile.headline = section(markdown, "Headline");
    settings.profile.about = section(markdown, "About");
  }
  settings.profile.voice =
    "Direct and practical, like explaining something to a sharp colleague. Specifics over adjectives. Calm confidence, a little dry humor, never hype.";
  if (existsSync(JOB_FOLDER)) {
    for (const file of readdirSync(JOB_FOLDER)) {
      if (!/\.(docx|pdf)$/i.test(file) || /merged|writing pass/i.test(file)) continue;
      const lang = /pt-br|curr[íi]culo/i.test(file) ? "pt" : "en";
      if (settings.cvs.some((cv) => cv.lang === lang)) continue;
      settings.profile.name ||=
        file.match(/^(?:\d+\s*-\s*)?(.+?)\s*-\s*(?:CV|Curr)/i)?.[1]?.trim() ?? "";
      const cv: Cv = {
        id: crypto.randomUUID(),
        name: file.replace(/\.(docx|pdf)$/i, ""),
        lang,
        file: `${crypto.randomUUID()}-${file}`,
        driveId: null,
      };
      await Bun.write(join(CV_DIR, cv.file), Bun.file(join(JOB_FOLDER, file)));
      settings.cvs.push(cv);
    }
  }
  settings.profile.signature = settings.profile.name;
  await store.saveSettings(settings);
  await store.setMeta("seeded", Date.now());
  log(
    `First run: ${settings.sources.repos.length} repositories, ${settings.cvs.length} CVs, profile ${settings.profile.headline ? "imported" : "empty"}`,
  );
}

/**
 * Your photo for the image cards, once: one you dropped in data/profile or the job folder, else
 * your GitHub picture. Change it any time in Settings.
 */
async function seedPhoto() {
  if (await store.getMeta("photoSeeded")) return;
  const settings = await store.settings();
  if (photoPath(settings.profile.photo))
    return void (await store.setMeta("photoSeeded", Date.now()));
  const local = [PHOTO_DIR, join(JOB_FOLDER, "assets"), JOB_FOLDER]
    .filter((dir) => existsSync(dir))
    .flatMap((dir) =>
      readdirSync(dir)
        .filter(
          (file) =>
            /^photo[^/]*\.(png|jpe?g|webp)$/i.test(file) && !/^photo-[0-9a-f]{8}\.jpg$/.test(file),
        )
        .map((file) => join(dir, file)),
    );
  let bytes: Uint8Array | null = null;
  let type = "image/jpeg";
  if (local[0]) {
    bytes = await Bun.file(local[0]).bytes();
    type = local[0].toLowerCase().endsWith(".png")
      ? "image/png"
      : local[0].toLowerCase().endsWith(".webp")
        ? "image/webp"
        : "image/jpeg";
  } else if (settings.sources.github) {
    const response = await fetch(
      `https://github.com/${encodeURIComponent(settings.sources.github)}.png?size=400`,
    ).catch(() => null);
    if (response?.ok) {
      bytes = new Uint8Array(await response.arrayBuffer());
      type = response.headers.get("content-type") ?? type;
    }
  }
  if (bytes) {
    const photo = await savePhoto(browsers, bytes, type);
    const fresh = await store.settings();
    await store.saveSettings({ ...fresh, profile: { ...fresh.profile, photo } });
    log("Profile photo set for the image cards");
  }
  await store.setMeta("photoSeeded", Date.now());
}

/** Your email, phone and links come from the CV once, to save typing them. Then they are yours. */
async function seedContact() {
  if (await store.getMeta("contactSeeded")) return;
  const settings = await store.settings();
  if (!settings.cvs.length) return;
  const texts = await Promise.all(settings.cvs.map(cvText));
  const found = contactIn(texts.join("\n"));
  const { profile } = settings;
  const contact = {
    email: profile.contact.email || found.email,
    phone: profile.contact.phone || found.phone,
    location: profile.contact.location,
    links: profile.contact.links.length ? profile.contact.links : found.links,
  };
  // A signature nobody has touched is only the name; it can say how to reach you as well.
  const plain = profile.signature.trim() === profile.name.trim();
  const signature = plain ? signatureFor(profile.name, contact) : profile.signature;
  await store.saveSettings({ ...settings, profile: { ...profile, contact, signature } });
  await store.setMeta("contactSeeded", Date.now());
}

await seed();
await seedContact().catch((error: unknown) => log(`Could not read your CV: ${String(error)}`));
void seedPhoto().catch((error: unknown) =>
  log(`Could not set the profile photo: ${String(error)}`),
);

const needsCode = !local && !(await store.getMeta("password"));
const setupCode = needsCode ? String(randomInt(100_000, 1_000_000)) : null;

const handle = createApp({
  store,
  auth,
  tasks,
  filler,
  linkedin,
  google,
  browsers,
  vault,
  publicHost: origin?.host ?? null,
  setupCode,
  dev,
  importCv,
  convertCv,
});

const server = Bun.serve({
  hostname: host,
  port,
  maxRequestBodySize: 16 * 1024 * 1024,
  idleTimeout: 120,
  fetch(request, self) {
    if (request.url.endsWith("/api/events")) self.timeout(request, 0);
    return handle(request);
  },
});

log(`Ready at ${appUrl} (listening on ${server.url})`);
log(turso ? "Database: Turso" : "Database: local SQLite");
log(`Drafting with: ${llm.detail}`);
if (!linkedin.configured)
  log("LinkedIn is not set up: add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET to .env");
if (!google.configured)
  log("Google is not set up: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env");
if (setupCode) log(`Setup code for the first password: ${setupCode}`);

await tasks.start();
void browsers.checkSession().catch(() => {});
setInterval(() => void tasks.checkLinkedInExpiry().catch(() => {}), 6 * 3_600_000);
void tasks.checkLinkedInExpiry().catch(() => {});

const shutdown = async () => {
  tasks.stop();
  await filler.close();
  await browsers.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
