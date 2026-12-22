import {
  countTicks,
  dayOf,
  ENOUGH_GROUPS,
  firstName,
  groupSearchUrl,
  isCurrent,
  PER_DAY,
} from "../core/people.ts";
import {
  NOTE_MAX,
  type Job,
  type OutreachItem,
  type OutreachKind,
  type Poster,
  type Settings,
} from "../core/types.ts";
import type { Browsers } from "./browser.ts";
import { closeness } from "./discover.ts";
import { among, profileKey } from "./followups.ts";
import { aboutJobs, type FeedPost } from "./hiring.ts";
import type { Llm } from "./llm.ts";
import { limiter } from "./pool.ts";
import { scanText } from "./privacy.ts";
import { gist, peoplePrompt, peopleSchema } from "./prompts.ts";
import type { Store } from "./store.ts";

/**
 * Makes the People list from what Herald already has: the people behind the jobs it found, the
 * posts it passed in your feed and your list of connections. It never likes, searches, opens a
 * profile, connects or writes to anyone: those clicks are yours, and a tick says you did them.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** How old a post can be when it is listed, and how many are kept to choose from. */
const POST_AGE = 7 * DAY;
const MOST_POSTS = 200;
/** An acceptance older than this is no longer recent, and a request this old is not waited for. */
const RECENT = 45 * DAY;
const WAIT = 30 * DAY;
/** Posts and people Claude chooses among. */
const SHORTLIST = 12;

/** A post from the feed, as it was when Herald passed it. */
type Seen = Pick<FeedPost, "id" | "url" | "text" | "postedAt" | "poster" | "likes">;
type Person = NonNullable<OutreachItem["person"]>;

export interface PeopleDeps {
  store: Store;
  llm: Llm;
  browsers: Browsers;
  /** Your CV as text, for notes that say something about you. */
  cv: (settings: Settings) => Promise<string>;
}

type Report = (done: number, step: string) => void;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const isProfile = (person: { url: string }) => profileKey(person.url) !== "";
const personOf = ({ name, headline, url }: Poster): Person => ({ name, headline, url });

/** A note that needs no Claude, and claims nothing that may not be true. */
export function plainNote(name: string, job: Pick<Job, "title" | "lang"> | null): string {
  const first = firstName(name);
  if (!job)
    return `Hi ${first}, your post came up in my feed and I work on similar things. I'd like to connect and follow what you write.`;
  const title = clip(job.title, 70);
  return job.lang === "pt"
    ? `Oi ${first}, vi a vaga de ${title} que você compartilhou. É próxima do que eu faço, e gostaria de me conectar com você.`
    : `Hi ${first}, I saw the ${title} role you shared. It's close to the work I do, so I'd like to connect.`;
}

/** What Claude wrote when it fits, cut at a sentence when that leaves enough, else the plain one. */
export function fitNote(note: string, plain: string): string {
  const text = oneLine(note);
  if (text && text.length <= NOTE_MAX) return text;
  const cut = text.slice(0, NOTE_MAX).match(/^.*[.!?](?=\s|$)/)?.[0] ?? "";
  return cut.length > 80 ? cut : plain;
}

export class People {
  /** One change at a time, so a tick during a refresh is not lost. */
  private readonly turn = limiter(1);

  constructor(private readonly deps: PeopleDeps) {}

  // ———————————————————————————————————————— what other tasks pass by

  /** Keeps the posts another task just read, to pick reactions from. Job posts are left out. */
  keepPosts(posts: FeedPost[], now = Date.now()) {
    return this.turn(async () => {
      const { store } = this.deps;
      const all = new Map((await this.posts()).map((post) => [post.id, post]));
      for (const { id, url, text, postedAt, poster, likes } of posts)
        if (postedAt !== null && !aboutJobs(text))
          all.set(id, { id, url, text: text.slice(0, 1500), postedAt, poster, likes });
      const recent = [...all.values()]
        .filter((post) => (post.postedAt ?? 0) > now - POST_AGE)
        .sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0));
      await store.setMeta("feedPosts", recent.slice(0, MOST_POSTS));
    });
  }

  private async posts(): Promise<Seen[]> {
    return (await this.deps.store.getMeta<Seen[]>("feedPosts")) ?? [];
  }

  // ———————————————————————————————————————— your side

  /** You did it, skipped it, or take that back. Null when it no longer exists. */
  mark(id: string, status: OutreachItem["status"]): Promise<OutreachItem | null> {
    return this.turn(async () => {
      const { store } = this.deps;
      const item = await store.outreachItem(id);
      if (!item || item.status === status) return item;
      const doneAt = status === "done" ? Date.now() : null;
      if (item.kind === "message") await this.tellJob(item, doneAt);
      const next = { ...item, status, doneAt };
      await store.saveOutreach([next]);
      return next;
    });
  }

  /** The message was the one written for a job, so the job knows it went out too. */
  private async tellJob(item: OutreachItem, sentAt: number | null) {
    const { store } = this.deps;
    const job = item.jobId ? (await store.job(item.jobId))?.job : null;
    if (!job?.message) return;
    if (sentAt !== null) {
      if (job.message.sentAt !== null) return;
      const byEmail = ["scheduled", "sending", "sent"].includes(job.status);
      const applied = byEmail || job.status === "applied" ? {} : { status: "applied", sentAt } as const; // prettier-ignore
      await store.saveJob({ ...job, message: { ...job.message, sentAt }, ...applied });
    } else if (item.doneAt !== null && job.message.sentAt === item.doneAt) {
      // Only what the tick itself changed.
      const applied = job.sentAt === item.doneAt ? { status: "drafted", sentAt: null } as const : {}; // prettier-ignore
      await store.saveJob({ ...job, message: { ...job.message, sentAt: null }, ...applied });
    }
  }

  edit(id: string, text: string): Promise<OutreachItem | null> {
    return this.turn(async () => {
      const { store } = this.deps;
      const item = await store.outreachItem(id);
      if (!item) return null;
      const next = { ...item, text, flags: this.flags(text, await store.settings()) };
      await store.saveOutreach([next]);
      return next;
    });
  }

  private flags(text: string, { profile: { contact } }: Settings) {
    return scanText(text, [], [contact.email, contact.phone, ...contact.links]);
  }

  // ———————————————————————————————————————— the list

  /** Today's list has room that a scan may just have found something for. */
  async short(now = Date.now()): Promise<boolean> {
    const { day, items } = await this.deps.store.peopleList();
    const count = (kind: OutreachKind) => items.filter((item) => item.kind === kind).length;
    return (
      day === dayOf(now) && (count("connect") < PER_DAY.connect || count("react") < PER_DAY.react)
    );
  }

  /**
   * Your own list of connections, to see who accepted. Opened at most once a day, only while
   * someone you looked up has not accepted, and not when another task just opened it.
   */
  private async lookAtConnections(rows: OutreachItem[], now: number): Promise<string> {
    const { store, browsers } = this.deps;
    const seen = await store.connectionsSeen();
    const connected = among(seen.people);
    const waiting = rows.some(
      ({ kind, person, doneAt }) =>
        kind === "connect" && person && (doneAt ?? 0) > now - WAIT && !connected(person),
    );
    if (!waiting || now - seen.at < 20 * HOUR) return "";
    if (!(await browsers.checkSession().catch(() => false))) return "";
    try {
      await store.sawConnections(await browsers.read((reader) => reader.connections()));
      return "";
    } catch (error) {
      console.error("[herald] connections not read", error);
      return " Your connections could not be read, so someone who accepted may be missing.";
    }
  }

  /**
   * Today's list. What is still open stays for some days, what is done or skipped makes room, and
   * nobody comes twice. Run again on the same day, it only fills the places left.
   */
  async refresh(report: Report, now = Date.now()): Promise<string> {
    const { store, llm } = this.deps;
    const settings = await store.settings();
    const today = dayOf(now);
    report(5, "Looking for people who accepted your request");
    const missed = await this.lookAtConnections(await store.outreach(), now);

    report(25, "Choosing people and posts");
    const rows = await store.outreach();
    const jobs = await store.jobsWith("new", "drafted", "failed", "scheduled", "sending", "sent", "applied"); // prettier-ignore
    const jobOf = new Map(jobs.map((job) => [job.id, job]));
    const connected = among((await store.connectionsSeen()).people);
    /** Still worth doing: not hidden, connected or written to since. */
    const holds = (item: OutreachItem) => {
      const job = item.jobId ? jobOf.get(item.jobId) : null;
      if (item.jobId && !job) return false;
      if (item.kind === "connect") return item.person !== null && !connected(item.person);
      return item.kind !== "message" || !job?.message?.sentAt;
    };
    const stays = (item: OutreachItem) =>
      item.status === "open" && isCurrent(item, now) && holds(item);
    const listed = rows.filter((item) => stays(item) || (item.status === "done" && item.day === today)); // prettier-ignore
    const room = (kind: OutreachKind) =>
      Math.max(0, PER_DAY[kind] - listed.filter((item) => item.kind === kind).length);
    const of = (kind: OutreachKind) => rows.filter((item) => item.kind === kind);
    /** Everyone of this kind so far, and you. */
    const had = (kind: OutreachKind) => [
      { name: settings.profile.name, url: "" },
      ...of(kind).flatMap(({ person }) => person ?? []),
    ];
    const weekly = (kind: OutreachKind) => of(kind).some((item) => isCurrent(item, now)) ? 0 : 1; // prettier-ignore

    const avoid = settings.engage.post.avoid.map((word) => word.toLowerCase());
    const topics = [
      ...new Set([...settings.engage.post.topics, ...settings.engage.article.topics]),
    ];
    const isJob = await store.knownJobIds((await this.posts()).map((post) => `linkedin-posts:${post.id}`)); // prettier-ignore
    const posts = (await this.posts())
      .filter((post) => (post.postedAt ?? 0) > now - POST_AGE && !aboutJobs(post.text))
      .filter((post) => !isJob.has(`linkedin-posts:${post.id}`))
      .filter((post) => !avoid.some((word) => post.text.toLowerCase().includes(word)))
      .map((post) => ({ post, near: closeness(post.text, topics) }))
      .filter(({ near }) => near >= 0.5)
      .sort((a, b) => b.near - a.near || (b.post.postedAt ?? 0) - (a.post.postedAt ?? 0))
      .map(({ post }) => post);

    const toMeet = this.toMeet(jobs, posts, had("connect"), connected).slice(0, room("connect"));
    const toWrite = this.toWrite(jobs, rows, had("message"), connected, now).slice(0, room("message")); // prettier-ignore
    const used = new Set(rows.map((item) => item.id));
    const isMe = among([{ name: settings.profile.name, url: "" }]);
    const authors = new Set<string>();
    const toLike = room("react")
      ? posts
          .filter((post) => !used.has(`react:${post.id}`) && !isMe(post.poster))
          .filter(({ poster }) => !authors.has(poster.url) && Boolean(authors.add(poster.url)))
          .slice(0, SHORTLIST)
      : [];
    const asked = among(had("endorse"));
    const toEndorse = weekly("endorse")
      ? posts
          .map((post) => post.poster)
          .filter((poster) => isProfile(poster) && poster.headline && !asked(poster))
          .filter((poster) => poster.degree === 1 || connected(poster))
          .filter((poster, index, all) => all.findIndex(({ url }) => url === poster.url) === index)
          .slice(0, SHORTLIST)
      : [];

    const notes = toMeet.filter(({ job }) => !job?.message?.note);
    const letters = toWrite.filter(({ job }) => !job?.message?.body.trim());
    let failed = "";
    let written: Awaited<ReturnType<typeof this.write>> | null = null;
    if (notes.length || letters.length || toLike.length || toEndorse.length) {
      report(40, "Writing notes and messages");
      if (llm.mode === "none") failed = " Claude is not set up, so the notes are plain ones.";
      else
        written = await this.write(
          settings,
          notes,
          letters,
          toLike,
          room("react"),
          toEndorse,
        ).catch((error: unknown) => {
          console.error("[herald] people list not written", error);
          failed = " Claude did not answer, so the notes are plain ones and messages wait.";
          return null;
        });
    }

    const fresh: OutreachItem[] = [];
    const add = (
      item: Pick<OutreachItem, "id" | "kind" | "person" | "about" | "url"> &
        Partial<Pick<OutreachItem, "text" | "jobId">>,
    ) => {
      const text = item.text ?? "";
      const flags = this.flags(text, settings);
      fresh.push({
        jobId: null,
        ...item,
        text,
        flags,
        status: "open",
        day: today,
        // One apart, so they keep this order.
        createdAt: now + fresh.length,
        doneAt: null,
      });
    };
    for (const { person, job, post } of toMeet) {
      const plain = plainNote(person.name, job);
      add({
        id: `connect:${profileKey(person.url)}`,
        kind: "connect",
        person,
        about: job ? `Posted ${job.title}${job.company && job.company !== person.name ? ` at ${job.company}` : ""}` : `Wrote: ${clip(oneLine(post?.text ?? ""), 120)}`, // prettier-ignore
        url: person.url,
        text: job?.message?.note
          ? fitNote(job.message.note, plain)
          : fitNote(written?.notes[notes.findIndex((one) => one.person === person)] ?? "", plain),
        jobId: job?.id ?? null,
      });
    }
    // Claude may find fewer worth it. Only without it do the closest to your topics stand in.
    for (const { post, why } of written?.posts ??
      toLike.slice(0, room("react")).map((post) => ({ post, why: "" })))
      add({
        id: `react:${post.id}`,
        kind: "react",
        person: personOf(post.poster),
        about: why || clip(oneLine(post.text), 160),
        url: post.url,
      });
    for (const { person, job, about } of toWrite) {
      const text =
        job?.message?.body.trim() ||
        written?.messages[letters.findIndex((one) => one.person === person)];
      if (text)
        add({
          id: `message:${profileKey(person.url)}`,
          kind: "message",
          person,
          about,
          url: person.url,
          text,
          jobId: job?.id ?? null,
        });
    }
    if (written?.endorse) {
      const { person, skill, text } = written.endorse;
      add({
        id: `endorse:${profileKey(person.url)}`,
        kind: "endorse",
        person,
        about: skill,
        url: person.url,
        text,
      });
    }
    const joined = Math.max(
      countTicks(await this.ticks(), 0).groups,
      (await store.ssi()).habits.groups ?? 0,
    );
    const topic = topics.find((name) => !used.has(`group:${name.toLowerCase()}`));
    if (topic && weekly("group") && joined < ENOUGH_GROUPS)
      add({
        id: `group:${topic.toLowerCase()}`,
        kind: "group",
        person: null,
        about: topic,
        url: groupSearchUrl(topic),
      });

    await this.turn(async () => {
      // Read again: some may have been ticked or edited while Claude was writing.
      const kept = (await store.outreach()).filter((item) => stays(item) && item.day !== today);
      await store.setMeta("peopleDay", today);
      await store.saveOutreach([...kept.map((item) => ({ ...item, day: today })), ...fresh]);
    });
    const count = (kind: OutreachKind) => fresh.filter((item) => item.kind === kind).length;
    const parts = [
      [count("connect"), "person to look up", "people to look up"],
      [count("react"), "post to react to", "posts to react to"],
      [count("message"), "message to send", "messages to send"],
    ] as const;
    const said = parts.flatMap(([many, one, more]) => (many ? `${many} ${many === 1 ? one : more}` : [])); // prettier-ignore
    return `${said.length ? `People list: ${said.join(", ")}.` : "Nothing new for the People list. Job scans bring people and posts."}${failed}${missed}`;
  }

  private async ticks() {
    return (await this.deps.store.peopleList()).ticks;
  }

  /** Whom to look up: behind the best jobs first, then people who write about your topics. */
  private toMeet(
    jobs: Job[],
    posts: Seen[],
    had: { name: string; url: string }[],
    connected: (person: Person) => boolean,
  ) {
    const found: { person: Person; job: Job | null; post: Seen | null }[] = [];
    // Written to already, or with a request on its way.
    const met = [
      ...had,
      ...jobs.flatMap(({ poster, message, reminder }) => [
        ...(poster && message?.sentAt ? [poster] : []),
        ...(reminder?.accept ? [reminder.accept] : []),
      ]),
    ];
    let known = among(met);
    const take = (poster: Poster, job: Job | null, post: Seen | null) => {
      if (found.length >= PER_DAY.connect || poster.degree === 1 || !isProfile(poster)) return;
      if (known(poster) || connected(poster)) return;
      found.push({ person: personOf(poster), job, post });
      met.push(poster);
      known = among(met);
    };
    for (const job of jobs.toSorted(
      (a, b) => (b.score ?? 0) - (a.score ?? 0) || b.foundAt - a.foundAt,
    ))
      // prettier-ignore
      if (job.poster) take(job.poster, job, null);
    for (const post of posts) take(post.poster, null, post);
    return found;
  }

  /**
   * Who accepted lately and has not heard from you: people you ticked, and people behind a job who
   * were not a connection when it was found and are one now.
   */
  private toWrite(
    jobs: Job[],
    rows: OutreachItem[],
    had: { name: string; url: string }[],
    connected: (person: Person) => boolean,
    now: number,
  ) {
    const found: { person: Person; job: Job | null; about: string; note: string }[] = [];
    const met = [
      ...had,
      ...jobs.flatMap(({ poster, message }) => (poster && message?.sentAt ? [poster] : [])),
    ];
    const take = (person: Person, job: Job | null, about: string, note: string) => {
      if (!isProfile(person) || among(met)(person)) return;
      found.push({ person, job, about: `Accepted your request. ${about}`, note });
      met.push(person);
    };
    const jobOf = new Map(jobs.map((job) => [job.id, job]));
    for (const item of rows.toSorted((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))) {
      const { kind, person, doneAt, jobId, about, text } = item;
      if (kind !== "connect" || !person || (doneAt ?? 0) < now - RECENT || !connected(person))
        continue;
      const job = jobId ? jobOf.get(jobId) : null;
      // You hid the job, so there is nothing to write about.
      if (job !== undefined) take(person, job, about, text);
    }
    for (const job of jobs) {
      const { poster, reminder } = job;
      if (!poster || job.foundAt < now - RECENT) continue;
      const accepted =
        reminder?.due?.why === "accepted" ||
        ((poster.degree === 2 || poster.degree === 3) && connected(poster));
      if (accepted) take(personOf(poster), job, `Posted ${job.title}`, job.message?.note ?? "");
    }
    return found;
  }

  /** One request to Claude for everything that needs words or a choice. */
  private async write(
    settings: Settings,
    notes: { person: Person; job: Job | null; post: Seen | null }[],
    letters: { person: Person; job: Job | null; about: string; note: string }[],
    posts: Seen[],
    most: number,
    endorse: Person[],
  ) {
    const { store, llm, cv } = this.deps;
    const posting = async (job: Job | null) =>
      job && {
        title: job.title,
        company: job.company,
        text: gist((await store.job(job.id))?.description || job.excerpt, 1200),
      };
    const answer = await llm.ask({
      ...peoplePrompt(settings, await cv(settings).catch(() => ""), {
        notes: await Promise.all(
          notes.map(async ({ person, job, post }) => ({
            person,
            job: await posting(job),
            post: post && gist(post.text, 700),
          })),
        ),
        messages: await Promise.all(
          letters.map(async ({ person, job, about, note }) => ({
            person,
            job: await posting(job),
            about,
            note,
          })),
        ),
        posts: posts.map(({ poster, text }) => ({ person: poster, text: gist(text, 500) })),
        most,
        endorse,
      }),
      schema: peopleSchema,
      model: settings.llm.model,
      effort: settings.llm.effort,
      label: "people list",
    });
    const byNumber = (list: { number: number; text: string }[], count: number) =>
      Array.from(
        { length: count },
        (_, index) => list.find(({ number }) => number === index + 1)?.text.trim() ?? "",
      );
    const chosen = new Map(
      answer.posts.flatMap(({ number, why }) => {
        const post = posts[number - 1];
        return post ? [[post, clip(oneLine(why), 160)] as const] : [];
      }),
    );
    const friend = answer.endorsement && endorse[answer.endorsement.number - 1];
    return {
      notes: byNumber(answer.notes, notes.length),
      messages: byNumber(answer.messages, letters.length),
      posts: [...chosen].slice(0, most).map(([post, why]) => ({ post, why })),
      endorse:
        answer.endorsement && friend && answer.endorsement.text.trim()
          ? {
              person: { name: friend.name, headline: friend.headline, url: friend.url },
              skill: clip(oneLine(answer.endorsement.skill), 60),
              text: answer.endorsement.text.trim(),
            }
          : null,
    };
  }
}
