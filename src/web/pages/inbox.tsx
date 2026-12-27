import {
  ArrowRight,
  BookOpen,
  Briefcase,
  CircleCheck,
  Circle,
  BellRing,
  MailOpen,
  MessageSquareText,
  PenLine,
} from "lucide-react";
import type { ReactNode } from "react";
import { hasNews } from "@core/openings.ts";
import { REPLY_LABEL, type DraftStatus, type Snapshot, type TaskName } from "@core/types.ts";
import { useSnapshot } from "../lib/data.ts";
import { useNow } from "../lib/hooks.ts";
import { href, Link } from "../lib/router.tsx";
import { dateTime, Dot, when } from "../ui/bits.tsx";
import { JobStatusPill, mediaUrl, STAGE_TONE, StatusPill } from "../ui/feed.tsx";
import { cx, Page, Panel, Pill, Stat } from "../ui/kit.tsx";
import { Bar, TASK_LABEL, TaskProgress } from "../ui/progress.tsx";
import { PeoplePanel } from "./inbox-people.tsx";
import { SsiPanel } from "./inbox-ssi.tsx";

const DAY = 86_400_000;
/** Applications shown under "Waiting for you". The rest are in Jobs, so the page stays short. */
const FEW = 5;

function greeting() {
  const hour = new Date().getHours();
  return hour < 5
    ? "Working late"
    : hour < 12
      ? "Good morning"
      : hour < 18
        ? "Good afternoon"
        : "Good evening";
}

function Setup({ snapshot }: { snapshot: Snapshot }) {
  const { connections, settings } = snapshot;
  const steps = [
    {
      done: connections.llm.mode !== "none",
      title: "Claude for drafting",
      detail:
        connections.llm.mode === "none"
          ? "Install Claude Code and sign in, or set ANTHROPIC_API_KEY."
          : connections.llm.detail,
    },
    {
      done: connections.linkedin.connected,
      title: "LinkedIn, to publish posts",
      detail: connections.linkedin.configured
        ? "Sign in once."
        : "Add your LinkedIn app keys to .env first.",
    },
    {
      done: connections.google.connected,
      title: "Gmail and Drive",
      detail: connections.google.configured
        ? "Sends applications and backs up posts."
        : "Add your Google app keys to .env first.",
    },
    {
      done: connections.browser.signedIn,
      title: "LinkedIn in Herald's Firefox, to comment",
      detail: connections.browser.firefoxSession
        ? "One click: reuse your Firefox sign-in."
        : connections.browser.canShow
          ? "Sign in once in a Firefox window."
          : "Paste a session, or run the sync on your computer.",
    },
    {
      done: settings.cvs.length > 0,
      title: "Your CV",
      detail: "Attached to application emails.",
      to: "/jobs?tab=settings#cvs",
    },
    {
      done: Boolean(settings.profile.photo),
      title: "Your photo",
      detail: "Shown at the bottom of post images.",
      to: "/settings#profile",
    },
  ] as { done: boolean; title: string; detail: string; to?: string }[];
  const left = steps.filter((step) => !step.done).length;
  if (!left) return null;
  return (
    <Panel
      title="Finish setting up"
      aside={`${steps.length - left} of ${steps.length} done`}
      className="mb-6"
    >
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {steps.map((step) => (
          <li key={step.title}>
            <Link
              to={step.to ?? "/settings#connections"}
              className={cx(
                "flex h-full items-start gap-3 rounded-xl border px-3.5 py-3 hover:bg-sunken",
                step.done && "opacity-60",
              )}
            >
              {step.done ? (
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-good" />
              ) : (
                <Circle className="mt-0.5 size-4 shrink-0 text-faint" />
              )}
              <span className="min-w-0">
                <span
                  className={cx(
                    "block font-medium",
                    step.done && "line-through decoration-line-strong",
                  )}
                >
                  {step.title}
                </span>
                <span className="block text-13 text-soft">{step.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Waiting({
  icon,
  label,
  to,
  children,
  meta,
}: {
  icon: ReactNode;
  label: string;
  to: string;
  children: ReactNode;
  meta: ReactNode;
}) {
  return (
    <Link
      to={to}
      className="group flex items-center gap-3.5 px-5 py-3.5 hover:bg-sunken/60 max-md:px-4"
    >
      <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-sunken text-soft [&_svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-2xs font-medium tracking-wide text-faint uppercase">
          {label}
        </span>
        <span className="block truncate font-medium">{children}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {meta}
        <ArrowRight className="size-4 text-faint transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

const TASKS: { name: TaskName; to: string }[] = [
  { name: "post", to: "/posts" },
  { name: "comment-post", to: "/comments/posts" },
  { name: "comment-article", to: "/comments/articles" },
  { name: "jobs", to: "/jobs" },
  { name: "strider", to: "/jobs" },
  { name: "mail", to: "/jobs?view=applied" },
  { name: "connections", to: "/jobs" },
  { name: "people", to: "/" },
  { name: "ssi", to: "/" },
];

/**
 * The three things LinkedIn's Social Selling Index rewards that Herald can keep going: posting,
 * and joining conversations on posts and on articles. One line each, for the current stretch.
 */
function Rhythm({ snapshot, now }: { snapshot: Snapshot; now: number }) {
  const { tasks, settings, posts, engagements } = snapshot;
  const rows = [
    {
      name: "post" as const,
      label: "Post",
      to: "/posts",
      icon: PenLine,
      every: settings.cadence.postDays,
      items: posts,
    },
    {
      name: "comment-post" as const,
      label: "Comment on a post",
      to: "/comments/posts",
      icon: MessageSquareText,
      every: settings.engage.post.everyDays,
      items: engagements.filter((item) => item.kind === "post"),
    },
    {
      name: "comment-article" as const,
      label: "Comment on an article",
      to: "/comments/articles",
      icon: BookOpen,
      every: settings.engage.article.everyDays,
      items: engagements.filter((item) => item.kind === "article"),
    },
  ];
  const has = (items: { status: DraftStatus }[], ...statuses: DraftStatus[]) =>
    items.some((item) => statuses.includes(item.status));
  return (
    <Panel title="LinkedIn rhythm">
      <ul className="-my-1 divide-y">
        {rows.map(({ name, label, to, icon: Icon, every, items }) => {
          const task = tasks[name];
          const last = Math.max(0, ...items.map((item) => item.doneAt ?? 0));
          const fresh = last > now - every * DAY;
          const { done = 0, total = 100, step = "Starting" } = task.progress ?? {};
          const [tone, text] = task.running
            ? (["busy", step] as const)
            : has(items, "failed")
              ? (["bad", "Could not go out. Open it to try again"] as const)
              : has(items, "pending")
                ? (["warn", "Ready for you to approve"] as const)
                : has(items, "scheduled", "sending")
                  ? (["good", "Approved, waiting for its time"] as const)
                  : fresh
                    ? (["good", `Done ${when(last)}`] as const)
                    : ([
                        "quiet",
                        task.next ? `Next draft ${when(task.next)}` : "Not planned",
                      ] as const);
          return (
            <li key={name}>
              <Link to={to} className="group flex items-center gap-3.5 py-3">
                <Icon className="size-4 shrink-0 text-soft" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="font-medium group-hover:underline">{label}</span>
                    <span className="shrink-0 text-2xs text-faint">
                      every {every === 1 ? "day" : `${every} days`}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 text-13 text-soft">
                    <Dot tone={tone} />
                    <span className="truncate">{text}</span>
                  </span>
                  {task.running && (
                    <span className="mt-2 block">
                      <Bar thin part={done / total} label={TASK_LABEL[name].running} />
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

export function Inbox() {
  const snapshot = useSnapshot();
  const { posts, engagements, jobs, runs, tasks, settings } = snapshot;
  const now = useNow();

  const postsWaiting = posts.filter(
    (post) => post.status === "pending" || post.status === "failed",
  );
  const commentsWaiting = engagements.filter(
    (item) => item.status === "pending" || item.status === "failed",
  );
  const jobsWaiting = jobs.filter((job) => job.status === "drafted" || job.status === "failed");
  const news = jobs.filter(hasNews);
  // The ones with a deadline come first, so a short list never hides one.
  const applications = jobsWaiting
    .filter((job) => !hasNews(job))
    .toSorted((a, b) => (a.strider?.deadline ?? Infinity) - (b.strider?.deadline ?? Infinity) || 0);
  const total = postsWaiting.length + commentsWaiting.length + applications.length + news.length;

  const toMeet = snapshot.people.items.some((item) => item.status === "open");

  const scheduled = [
    ...posts
      .filter((post) => post.status === "scheduled" && post.scheduledFor)
      .map((post) => ({
        at: post.scheduledFor ?? 0,
        label: "Post goes out",
        title: post.headline,
        to: href("/posts", { id: post.id }),
      })),
    ...engagements
      .filter((item) => item.status === "scheduled" && item.scheduledFor)
      .map((item) => ({
        at: item.scheduledFor ?? 0,
        label: "Comment goes out",
        title: `On ${item.target.author}'s ${item.kind}`,
        to: href(item.kind === "post" ? "/comments/posts" : "/comments/articles", { id: item.id }),
      })),
    ...jobs
      .filter((job) => job.reminder?.at && !job.reminder.due)
      .map((job) => ({
        at: job.reminder?.at ?? 0,
        label: "Reminder",
        title: `${job.title} at ${job.company}`,
        to: href("/jobs", { id: job.id }),
      })),
    ...TASKS.filter(({ name }) => tasks[name].next).map(({ name, to }) => ({
      at: tasks[name].next ?? 0,
      label: TASK_LABEL[name].idle,
      title: tasks[name].running ? "Running now" : "",
      to,
    })),
  ].sort((a, b) => a.at - b.at);

  const month = now - 30 * DAY;
  const published = posts.filter(
    (post) => post.status === "done" && (post.doneAt ?? 0) > month,
  ).length;
  const commented = engagements.filter(
    (item) => item.status === "done" && (item.doneAt ?? 0) > month,
  ).length;
  const applied = jobs.filter(
    (job) => (job.status === "sent" || job.status === "applied") && (job.sentAt ?? 0) > month,
  ).length;
  const found = jobs.filter(
    (job) => job.foundAt > now - 7 * DAY && job.status !== "dismissed",
  ).length;

  return (
    <Page
      title={`${greeting()}${settings.profile.name ? `, ${settings.profile.name.split(" ")[0]}` : ""}`}
      lead={
        total
          ? `${total} ${total === 1 ? "thing waits" : "things wait"} for you${toMeet ? ", and your People list for today is below" : ""}. Everything else runs on its own.`
          : toMeet
            ? "Nothing to approve. Your People list for today is below."
            : "Nothing waits for you. Herald keeps going on its own."
      }
    >
      <Setup snapshot={snapshot} />
      {tasks.jobs.running && <TaskProgress name="jobs" />}
      {tasks.applications.running && <TaskProgress name="applications" />}
      {tasks.strider.running && <TaskProgress name="strider" />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Panel title="Waiting for you" flush>
            {total === 0 ? (
              <p className="px-5 pb-5 text-soft max-md:px-4">
                All clear. New drafts land here, and you get an email when they do.
              </p>
            ) : (
              <div className="divide-y border-t">
                {news.map((job) => {
                  const { reminder } = job;
                  const reply = job.replies?.findLast(
                    (item) => !item.seen && item.kind !== "received",
                  );
                  return (
                    <Waiting
                      key={job.id}
                      to={href("/jobs", {
                        id: job.id,
                        ...(job.status === "sent" || job.status === "applied"
                          ? { view: job.stage ? "ongoing" : "applied" }
                          : { view: "review" }),
                      })}
                      label={`${reply ? "Reply" : reminder?.due?.why === "accepted" ? "Connection accepted" : "Reminder"} · ${job.company}`}
                      icon={reply ? <MailOpen /> : <BellRing />}
                      meta={
                        reply ? (
                          <Pill tone={STAGE_TONE[reply.kind]}>{REPLY_LABEL[reply.kind]}</Pill>
                        ) : null
                      }
                    >
                      {reply?.summary ??
                        (reminder?.due?.why === "accepted"
                          ? `${reminder.accept?.name || "They"} accepted. ${reminder.note || `Write to them about ${job.title}`}`
                          : reminder?.note || job.title)}
                    </Waiting>
                  );
                })}
                {postsWaiting.map((post) => (
                  <Waiting
                    key={post.id}
                    to={href("/posts", { id: post.id })}
                    label="Post"
                    icon={
                      post.images[0] ? (
                        <img
                          src={mediaUrl(post.images[0])}
                          alt=""
                          className="size-full object-cover"
                        />
                      ) : (
                        <PenLine />
                      )
                    }
                    meta={<StatusPill status={post.status} />}
                  >
                    {post.headline}
                  </Waiting>
                ))}
                {commentsWaiting.map((item) => (
                  <Waiting
                    key={item.id}
                    to={href(item.kind === "post" ? "/comments/posts" : "/comments/articles", {
                      id: item.id,
                    })}
                    label={item.kind === "article" ? "Comment on an article" : "Comment on a post"}
                    icon={item.kind === "article" ? <BookOpen /> : <MessageSquareText />}
                    meta={<StatusPill status={item.status} />}
                  >
                    {item.target.title || item.target.author}
                  </Waiting>
                ))}
                {applications.slice(0, FEW).map((job) => (
                  <Waiting
                    key={job.id}
                    to={href("/jobs", { id: job.id })}
                    label={`Application · ${job.company}`}
                    icon={<Briefcase />}
                    meta={
                      <>
                        {job.strider?.deadline && (
                          <span className="text-2xs text-warn">
                            closes {when(job.strider.deadline, now)}
                          </span>
                        )}
                        <JobStatusPill job={job} />
                      </>
                    }
                  >
                    {job.title}
                  </Waiting>
                ))}
                {applications.length > FEW && (
                  <Link
                    to="/jobs"
                    className="flex items-center justify-between px-5 py-3 text-13 text-soft hover:bg-sunken hover:text-ink max-md:min-h-11 max-md:px-4"
                  >
                    See all {applications.length} applications in Jobs
                    <ArrowRight className="size-4" />
                  </Link>
                )}
              </div>
            )}
          </Panel>

          <PeoplePanel snapshot={snapshot} now={now} />

          <Panel>
            <div className="grid grid-cols-4 gap-4 max-sm:grid-cols-2">
              <Stat label="Posts" note="last 30 days">
                {published}
              </Stat>
              <Stat label="Comments" note="last 30 days">
                {commented}
              </Stat>
              <Stat label="Applications" note="last 30 days">
                {applied}
              </Stat>
              <Stat label="New jobs" note="this week">
                {found}
              </Stat>
            </div>
          </Panel>

          <Panel title="Recent activity" flush>
            {runs.length === 0 ? (
              <p className="px-5 pb-5 text-soft max-md:px-4">Nothing has run yet.</p>
            ) : (
              <ul className="divide-y border-t">
                {runs.slice(0, 12).map((run) => (
                  <li key={run.id} className="flex items-start gap-3 px-5 py-3 text-13 max-md:px-4">
                    <span className="mt-1.5">
                      <Dot tone={run.ok === null ? "busy" : run.ok ? "good" : "bad"} />
                    </span>
                    <span className="min-w-0 flex-1 text-soft">
                      <span className={cx(run.ok === false ? "text-bad" : "text-ink")}>
                        {run.message || "Running…"}
                      </span>
                    </span>
                    <span className="shrink-0 text-2xs text-faint">{when(run.startedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="min-w-0 space-y-6 self-start">
          <SsiPanel snapshot={snapshot} now={now} />
          <Rhythm snapshot={snapshot} now={now} />
          <Panel title="Coming up">
            {scheduled.length === 0 ? (
              <p className="text-soft">Nothing scheduled.</p>
            ) : (
              <ol className="relative space-y-4 before:absolute before:top-2 before:bottom-2 before:left-[3px] before:w-px before:bg-line">
                {scheduled.slice(0, 8).map((item, index) => (
                  <li key={`${item.label}:${index}`} className="relative pl-5">
                    <span
                      className={cx(
                        "absolute top-1.5 left-0 size-[7px] rounded-full",
                        item.label.includes("goes out") ? "bg-accent" : "bg-line-strong",
                      )}
                    />
                    <Link to={item.to} className="block hover:underline-offset-2">
                      <div className="text-13 font-medium">{item.label}</div>
                      {item.title && <div className="truncate text-13 text-soft">{item.title}</div>}
                      <div className="text-2xs text-faint">
                        {item.at <= now ? "now" : when(item.at)} · {dateTime(item.at)}
                      </div>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}
