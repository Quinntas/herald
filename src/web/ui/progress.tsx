import { useEffect, useState } from "react";
import type { TaskName } from "@core/types.ts";
import { useSnapshot } from "../lib/data.ts";
import { when } from "./bits.tsx";
import { cx } from "./kit.tsx";

/** Names of what each task is doing, shared by its page, the inbox and the sidebar. */
export const TASK_LABEL: Record<TaskName, { running: string; idle: string }> = {
  post: { running: "Drafting a post", idle: "Post draft" },
  "comment-post": { running: "Finding a post to comment on", idle: "Post comment" },
  "comment-article": { running: "Finding an article to comment on", idle: "Article comment" },
  jobs: { running: "Scanning for jobs", idle: "Job scan" },
  applications: { running: "Writing applications", idle: "Applications" },
  strider: { running: "Checking Strider", idle: "Strider check" },
  mail: { running: "Reading replies in Gmail", idle: "Reply check" },
  connections: { running: "Looking at your connections", idle: "Connection check" },
  tags: { running: "Tagging jobs", idle: "Job tags" },
  ssi: { running: "Reading your LinkedIn activity", idle: "SSI estimate" },
  people: { running: "Making your People list", idle: "People list" },
  activity: { running: "Reading your recent work", idle: "Work reading" },
};

/** A bar with a soft light running along it, so a slow step still looks alive. */
export function Bar({ part, label, thin }: { part: number; label: string; thin?: boolean }) {
  const percent = Math.round(Math.min(1, Math.max(0, part)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cx("overflow-hidden rounded-full bg-accent/15", thin ? "h-1" : "h-1.5")}
    >
      <div
        className="bar-live h-full rounded-full bg-accent transition-[width] duration-700 ease-out"
        style={{ width: `${Math.max(2, percent)}%` }}
      />
    </div>
  );
}

const clock = (ms: number) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
};

function Shown({ title, step, part }: { title: string; step: string; part: number }) {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="rounded-xl border border-accent/30 bg-accent-wash/50 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-13 font-medium">{title}</span>
        <span className="tab shrink-0 text-13 font-medium text-accent-ink">
          {Math.round(part * 100)}%
        </span>
      </div>
      <div className="my-2">
        <Bar part={part} label={title} />
      </div>
      <div className="flex items-baseline justify-between gap-3 text-2xs text-soft">
        <span className="min-w-0 truncate">{step}</span>
        {now - started > 3000 && <span className="tab shrink-0">{clock(now - started)}</span>}
      </div>
    </div>
  );
}

/** Where a task is, while it runs. Afterwards, why it failed, if it did. */
export function TaskProgress({ name, className }: { name: TaskName; className?: string }) {
  const task = useSnapshot().tasks[name];
  if (task.running) {
    const { done = 0, total = 100, step = "Starting" } = task.progress ?? {};
    return (
      <div className={cx("mb-5", className)}>
        <Shown title={TASK_LABEL[name].running} step={step} part={total ? done / total : 0} />
      </div>
    );
  }
  if (task.ok === false && task.message)
    return (
      <div className={cx("mb-5 rounded-xl bg-bad-wash px-4 py-3 text-13", className)}>
        <span className="text-bad">
          {TASK_LABEL[name].idle} did not finish: {task.message}
        </span>
        {task.next && <span className="text-soft"> Next try {when(task.next)}.</span>}
      </div>
    );
  return null;
}

/**
 * For work that answers in one go, like a rewrite: fills towards the end over the time it usually
 * takes, and never claims to be done before it is.
 */
export function WorkProgress({
  title,
  step,
  usual,
}: {
  title: string;
  step: string;
  usual: number;
}) {
  const [part, setPart] = useState(0.03);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(
      () => setPart(0.97 * (1 - Math.exp((-2 * (Date.now() - started)) / usual))),
      400,
    );
    return () => window.clearInterval(timer);
  }, [usual]);
  return <Shown title={title} step={step} part={part} />;
}
