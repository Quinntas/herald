import {
  BookOpen,
  Check,
  ExternalLink,
  Heart,
  MessageSquareText,
  MessagesSquare,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Engagement, EngageKind, Snapshot, Target } from "@core/types.ts";
import { act, api, report, useSnapshot } from "../lib/data.ts";
import { flushAll, useAutoGrow, useDraft } from "../lib/hooks.ts";
import { Link, setQuery, useLocation } from "../lib/router.tsx";
import { ApproveDialog, type When } from "../ui/approve.tsx";
import { Avatar, dateTime, when } from "../ui/bits.tsx";
import { days, Follow, Section, Tabs, useSettings } from "../ui/config.tsx";
import { Flags, photoUrl, Saved, StatusPill } from "../ui/feed.tsx";
import { Button, Confirm, cx, Empty, Field, Page, Panel, Slider, TagInput } from "../ui/kit.tsx";
import { TaskProgress, WorkProgress } from "../ui/progress.tsx";

/**
 * Comments on posts and comments on articles are two pages with one engine. A post is answered in
 * its thread, so it looks like the feed. An article is read first, so it looks like a page.
 */
export const PostComments = () => <Comments kind="post" />;
export const ArticleComments = () => <Comments kind="article" />;

const OPEN = new Set(["pending", "failed", "scheduled", "sending"]);
const TASK = { post: "comment-post", article: "comment-article" } as const;

function Comments({ kind }: { kind: EngageKind }) {
  const snapshot = useSnapshot();
  const { query } = useLocation();
  const tab = query.tab ?? "review";
  const mine = snapshot.engagements.filter((item) => item.kind === kind);
  const open = mine.filter((item) => OPEN.has(item.status));
  const done = mine.filter((item) => item.status === "done");
  const task = snapshot.tasks[TASK[kind]];
  const options = snapshot.settings.engage[kind];
  const item = open.find((other) => other.id === query.id) ?? open[0];
  const saved = snapshot.conversations[kind];
  const View = kind === "post" ? Thread : Reading;
  return (
    <Page
      title={kind === "post" ? "Post comments" : "Article comments"}
      lead={
        kind === "post"
          ? `One comment every ${days(options.everyDays)}, on a post where at least ${options.minComments} people are already talking.`
          : `One comment every ${days(options.everyDays)}, on an article people are discussing. Read it here, answer it here.`
      }
      actions={
        <Button
          variant="primary"
          disabled={task.running}
          onClick={() => void act("run", { task: TASK[kind] })}
        >
          <Search />{" "}
          {task.running ? "Searching…" : kind === "post" ? "Find a post" : "Find an article"}
        </Button>
      }
    >
      <Tabs
        tabs={[
          { value: "review", label: "To review", count: open.length },
          { value: "saved", label: "Saved", count: saved.length },
          { value: "posted", label: "Posted", count: done.length },
          { value: "settings", label: "Settings" },
        ]}
      />
      <TaskProgress name={TASK[kind]} />
      {tab === "settings" ? (
        <Config kind={kind} />
      ) : tab === "posted" ? (
        <Posted items={done} kind={kind} />
      ) : tab === "saved" ? (
        <SavedList items={saved} kind={kind} />
      ) : (
        <>
          <SignInNotice snapshot={snapshot} />
          {open.length > 1 && (
            <div className="mb-5 flex flex-wrap gap-2">
              {open.map((other) => (
                <button
                  key={other.id}
                  type="button"
                  aria-pressed={other.id === item?.id}
                  onClick={() => setQuery({ id: other.id })}
                  className={cx(
                    "flex h-9 max-w-64 items-center gap-2 rounded-lg border bg-panel px-2.5 text-13 text-soft hover:text-ink max-md:h-11",
                    other.id === item?.id && "border-accent text-ink ring-1 ring-accent",
                  )}
                >
                  <Avatar name={other.target.author} size={20} />
                  <span className="truncate">{other.target.author}</span>
                </button>
              ))}
            </div>
          )}
          {item ? (
            <View key={item.id} item={item} snapshot={snapshot} />
          ) : saved.length > 0 && !task.running ? (
            <SavedList items={saved} kind={kind} />
          ) : (
            <Panel>
              <Empty
                icon={kind === "post" ? <MessageSquareText /> : <BookOpen />}
                title="Nothing to review"
              >
                {task.running
                  ? "The draft appears here when the search is done."
                  : `${task.next ? `The next search runs ${when(task.next)}. ` : ""}You can also search now.`}
              </Empty>
            </Panel>
          )}
        </>
      )}
    </Page>
  );
}

function SignInNotice({ snapshot }: { snapshot: Snapshot }) {
  if (snapshot.connections.browser.signedIn) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-warn-wash px-4 py-3 text-13">
      <span>
        LinkedIn only lets partner apps comment for you, so Herald uses its own Firefox. Sign in
        there once and approved comments go out by themselves.
      </span>
      <Link
        to="/settings#connections"
        className="font-medium text-warn underline-offset-2 hover:underline"
      >
        Set it up
      </Link>
    </div>
  );
}

// ———————————————————————————————————————— conversations to join whenever you like

/** What earlier searches found and you have not answered. A comment here needs no new search. */
function SavedList({ items, kind }: { items: Target[]; kind: EngageKind }) {
  const [writing, setWriting] = useState<string | null>(null);
  if (!items.length)
    return (
      <Panel>
        <Empty icon={<MessagesSquare />} title="No conversations saved">
          Every search keeps the good {kind}s it finds here, for you to answer when you like.
        </Empty>
      </Panel>
    );
  const write = async (url: string) => {
    setWriting(url);
    try {
      const { id } = await api<{ id: string }>("engage/start", { kind, url });
      setQuery({ tab: null, id });
    } catch (error) {
      report(error);
    }
    setWriting(null);
  };
  return (
    <>
      <p className="mb-4 max-w-[68ch] text-13 text-soft">
        {items.length} {kind}
        {items.length === 1 ? "" : "s"} you can answer without a new search. Herald reads the latest
        comments and writes yours for you to review.
      </p>
      <Panel flush>
        <ul className="divide-y">
          {items.map((target) => (
            <li key={target.url} className="px-5 py-4 max-md:px-4">
              <div className="flex items-start gap-3">
                <Avatar name={target.author} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-13">
                    <span className="min-w-0 truncate text-[15px] font-medium">
                      {target.author}
                    </span>
                    <span className="text-faint">
                      {[age(target), target.comments && plural(target.comments, "comment")]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-13">{target.title}</p>
                  {target.why && <p className="mt-1 text-13 text-soft">{target.why}</p>}
                  {writing === target.url ? (
                    <div className="mt-3">
                      <WorkProgress
                        title="Writing your comment"
                        step="Reading the latest comments, then writing yours"
                        usual={18_000}
                      />
                    </div>
                  ) : (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={writing !== null}
                        onClick={() => void write(target.url)}
                      >
                        <MessageSquareText /> Write a comment
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => window.open(target.url, "_blank", "noopener")}
                      >
                        <ExternalLink /> Open
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={writing !== null}
                        onClick={() => void act("engage/skip", { kind, url: target.url })}
                      >
                        <X /> Not this one
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

/** How many saved conversations a draft offers beside it. The Saved tab has them all. */
const BESIDE = 6;

function AllSaved({ count }: { count: number }) {
  if (count <= BESIDE) return null;
  return (
    <button
      type="button"
      onClick={() => setQuery({ tab: "saved", id: null })}
      className="mt-3 text-13 text-accent-ink hover:underline max-md:min-h-11"
    >
      All {count} saved
    </button>
  );
}

// ———————————————————————————————————————— what both pages can do with a draft

function useComment(item: Engagement) {
  const editable = ["pending", "failed", "scheduled"].includes(item.status);
  const text = useDraft(item.id, item.body, (body) => act("engage/update", { id: item.id, body }));
  const [busy, setBusy] = useState<"switch" | "rewrite" | null>(null);
  const run = async (label: "switch" | "rewrite", path: string, body: object, done: string) => {
    await flushAll();
    setBusy(label);
    await act(path, body, done);
    setBusy(null);
  };
  return {
    editable,
    text,
    busy,
    rewrite: () => run("rewrite", "engage/rewrite", { id: item.id }, "New draft ready"),
    choose: (url: string) =>
      run("switch", "engage/switch", { id: item.id, url }, "Switched, with a new comment"),
  };
}
type Comment = ReturnType<typeof useComment>;

function Writer({
  comment,
  className,
  label,
}: {
  comment: Comment;
  className?: string;
  label: string;
}) {
  const { text, editable, busy } = comment;
  const grow = useAutoGrow(text.value);
  if (busy)
    return (
      <WorkProgress
        title={busy === "switch" ? "Switching" : "Writing it again"}
        step="Reading the latest comments, then writing yours"
        usual={18_000}
      />
    );
  return (
    <textarea
      ref={grow}
      aria-label={label}
      value={text.value}
      readOnly={!editable}
      onChange={(event) => text.set(event.target.value)}
      onBlur={() => void text.flush()}
      className={cx(
        "block w-full resize-none bg-transparent text-ink outline-none max-md:text-base",
        className,
      )}
    />
  );
}

function Count({ comment }: { comment: Comment }) {
  const { length } = comment.text.value;
  return (
    <span className="flex items-center gap-3 text-2xs">
      <Saved state={comment.text.state} />
      <span className={cx("tab text-faint", length > 1200 && "text-warn")}>{length}/1250</span>
    </span>
  );
}

function Actions({
  item,
  comment,
  snapshot,
}: {
  item: Engagement;
  comment: Comment;
  snapshot: Snapshot;
}) {
  const [approving, setApproving] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const busy = comment.busy !== null;
  const approve = async (at: When) => {
    await flushAll();
    return act(
      "engage/approve",
      { id: item.id, when: at },
      at === "now" ? "Posting the comment…" : "Scheduled",
    );
  };
  return (
    <>
      <Flags flags={item.flags} className="mt-3" />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(item.status === "pending" || item.status === "failed") && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => setApproving(true)}>
              <Check /> {item.status === "failed" ? "Try again" : "Approve"}
            </Button>
            <Button disabled={busy} onClick={() => void comment.rewrite()}>
              <RefreshCw /> Rewrite
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setSkipping(true)}>
              <Trash2 /> Skip
            </Button>
            <Button
              variant="ghost"
              className="ml-auto max-sm:ml-0"
              disabled={busy}
              onClick={async () => {
                window.open(item.target.url, "_blank", "noopener");
                void navigator.clipboard.writeText(comment.text.value).catch(() => {});
                await flushAll();
                void act("engage/done", { id: item.id }, "Copied and marked as posted");
              }}
            >
              I'll post it myself
            </Button>
          </>
        )}
        {item.status === "scheduled" && (
          <Button
            onClick={() => void act("engage/unschedule", { id: item.id }, "Back in your drafts")}
          >
            <Undo2 /> Unschedule
          </Button>
        )}
      </div>
      <ApproveDialog
        open={approving}
        onClose={() => setApproving(false)}
        onApprove={approve}
        publish={snapshot.settings.publish}
        what="comment"
        note={
          item.flags.length
            ? "The privacy check found something. Make sure it is fine to share."
            : undefined
        }
      />
      <Confirm
        open={skipping}
        onClose={() => setSkipping(false)}
        title="Skip this one?"
        action="Skip"
        onConfirm={() => void act("engage/discard", { id: item.id }, "Skipped")}
      >
        The draft goes away and Herald does not suggest this {item.kind} again.
      </Confirm>
    </>
  );
}

function State({ item }: { item: Engagement }) {
  return (
    <>
      {item.status === "scheduled" && item.scheduledFor && (
        <div className="mb-5 rounded-xl bg-accent-wash/60 px-4 py-3 text-13">
          Approved. Goes out <strong className="font-medium">{dateTime(item.scheduledFor)}</strong>.
        </div>
      )}
      {item.status === "failed" && item.error && (
        <div className="mb-5 rounded-xl bg-bad-wash px-4 py-3 text-13 text-bad">
          Could not post: {item.error}
          <div className="mt-1 text-soft">Try again, or post it yourself and mark it as done.</div>
        </div>
      )}
    </>
  );
}

const age = (target: Target) => {
  const time = target.postedAt ? Date.parse(target.postedAt) : Number.NaN;
  return Number.isNaN(time) ? null : when(time);
};
const plural = (count: number, word: string) =>
  `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`;

// ———————————————————————————————————————— posts: the feed, with your reply in the thread

function Thread({ item, snapshot }: { item: Engagement; snapshot: Snapshot }) {
  const { target } = item;
  const others = snapshot.conversations[item.kind];
  const comment = useComment(item);
  const [all, setAll] = useState(false);
  const replies = target.discussion ?? [];
  const shown = all ? replies : replies.slice(0, 3);
  const name = snapshot.connections.linkedin.name ?? (snapshot.settings.profile.name || "You");
  return (
    <>
      <State item={item} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <article className="min-w-0 rounded-2xl border bg-panel">
          <header className="flex items-start gap-3 px-5 pt-5 max-md:px-4">
            <Avatar name={target.author} size={48} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{target.author}</div>
              <div className="truncate text-13 text-soft">
                {[target.headline, age(target)].filter(Boolean).join(" · ")}
              </div>
            </div>
            <a
              href={target.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 shrink-0 items-center gap-1.5 text-13 text-accent-ink hover:underline"
            >
              Open <ExternalLink className="size-3.5" />
            </a>
          </header>
          <Clamp className="px-5 pt-3 text-[15px] leading-relaxed max-md:px-4">
            {target.excerpt || target.title}
          </Clamp>
          <div className="mx-5 mt-4 flex items-center gap-4 border-y py-2.5 text-13 text-soft max-md:mx-4">
            {target.likes !== undefined && (
              <span className="inline-flex items-center gap-1.5">
                <Heart className="size-3.5" /> {plural(target.likes, "reaction")}
              </span>
            )}
            {target.comments !== undefined && (
              <span className="inline-flex items-center gap-1.5">
                <MessagesSquare className="size-3.5" /> {plural(target.comments, "comment")}
              </span>
            )}
          </div>

          <div className="px-5 pt-4 pb-5 max-md:px-4">
            {shown.length > 0 && (
              <ul className="space-y-3.5">
                {shown.map((reply, index) => (
                  <li key={index} className="flex gap-2.5">
                    <Avatar name={reply.author} size={32} />
                    <div className="min-w-0 rounded-2xl rounded-tl-md bg-sunken px-3.5 py-2.5">
                      <div className="text-13 font-medium">{reply.author}</div>
                      <p className="prose-post mt-0.5 line-clamp-5 text-13 text-soft">
                        {reply.text}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {replies.length > 3 && (
              <button
                type="button"
                onClick={() => setAll(!all)}
                className="mt-3 ml-[42px] text-13 text-soft hover:text-ink"
              >
                {all ? "Show fewer" : `Show ${replies.length - 3} more`}
              </button>
            )}
            <div className="mt-5 flex gap-2.5">
              <Avatar name={name} src={photoUrl(snapshot)} size={32} />
              <div className="min-w-0 flex-1">
                <div className="rounded-2xl rounded-tl-md border-2 border-accent/45 bg-bg px-4 py-3 focus-within:border-accent">
                  <div className="mb-1 flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 text-13 font-medium">
                      Your comment <StatusPill status={item.status} done="Posted" />
                    </span>
                    <Count comment={comment} />
                  </div>
                  <Writer comment={comment} label="Your comment" className="leading-relaxed" />
                </div>
                <Actions item={item} comment={comment} snapshot={snapshot} />
              </div>
            </div>
          </div>
        </article>

        <aside className="min-w-0 space-y-5">
          <Why target={target} />
          {comment.editable && others.length > 0 && (
            <div>
              <h2 className="mb-2 text-13 font-medium">Other conversations</h2>
              <ul className="space-y-2">
                {others.slice(0, BESIDE).map((other) => (
                  <li key={other.url}>
                    <button
                      type="button"
                      disabled={comment.busy !== null}
                      onClick={() => void comment.choose(other.url)}
                      className="group w-full rounded-xl border bg-panel p-3 text-left hover:border-line-strong disabled:opacity-60"
                    >
                      <span className="flex items-center gap-2">
                        <Avatar name={other.author} size={22} />
                        <span className="min-w-0 flex-1 truncate text-13 font-medium">
                          {other.author}
                        </span>
                        <span className="tab text-2xs text-faint">{other.comments} comments</span>
                      </span>
                      <span className="mt-1.5 line-clamp-2 text-13 text-soft">{other.title}</span>
                      <span className="mt-1.5 block text-2xs font-medium text-accent-ink">
                        Comment on this instead
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <AllSaved count={others.length} />
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

function Why({ target }: { target: Target }) {
  if (!target.why) return null;
  return (
    <div className="rounded-xl bg-sunken px-4 py-3 text-13">
      <div className="font-medium">Why this one</div>
      <p className="mt-0.5 text-soft">{target.why}</p>
    </div>
  );
}

/** Long text starts folded, so your comment is never far below. */
function Clamp({ children, className }: { children: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const long = children.length > 520 || children.split("\n").length > 9;
  return (
    <div className={className}>
      <p className={cx("prose-post", long && !open && "line-clamp-8")}>{children}</p>
      {long && (
        <button
          type="button"
          onClick={() => setOpen(!open)}
          className="mt-1 font-sans text-13 text-soft hover:text-ink"
        >
          {open ? "Show less" : "Read the rest"}
        </button>
      )}
    </div>
  );
}

// ———————————————————————————————————————— articles: a reading page, then your response

function Reading({ item, snapshot }: { item: Engagement; snapshot: Snapshot }) {
  const { target } = item;
  const others = snapshot.conversations[item.kind];
  const comment = useComment(item);
  const notes = target.discussion ?? [];
  // The page's text starts with the title when that is all a listing gave.
  const text = target.excerpt.startsWith(target.title)
    ? target.excerpt.slice(target.title.length).trim()
    : target.excerpt;
  return (
    <>
      <State item={item} />
      <header className="mb-8 max-md:mb-6">
        <h2 className="max-w-[26ch] font-read text-[40px] leading-[1.08] font-medium tracking-tight text-balance max-md:text-[30px]">
          {target.title || target.author}
        </h2>
      </header>
      <div className="mb-8 flex flex-wrap items-center gap-x-4 gap-y-2 border-y py-3 text-13 text-soft max-md:mb-6">
        <span className="flex items-center gap-2">
          <Avatar name={target.author} size={24} />
          <span className="font-medium text-ink">{target.author}</span>
        </span>
        {age(target) && <span>{age(target)}</span>}
        {target.comments !== undefined && <span>{plural(target.comments, "comment")}</span>}
        {target.likes ? <span>{plural(target.likes, "reaction")}</span> : null}
        <a
          href={target.url}
          target="_blank"
          rel="noreferrer"
          className="ml-auto inline-flex items-center gap-1.5 text-accent-ink hover:underline max-sm:ml-0"
        >
          Read all of it on LinkedIn <ExternalLink className="size-3.5" />
        </a>
      </div>

      <div className="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0">
          {text && (
            <Clamp className="max-w-[62ch] font-read text-[18px] leading-[1.62]">{text}</Clamp>
          )}
          <section className="mt-8 rounded-2xl border bg-panel p-6 max-md:p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 font-medium">
                Your response <StatusPill status={item.status} done="Posted" />
              </h3>
              <Count comment={comment} />
            </div>
            <Writer
              comment={comment}
              label="Your response"
              className="min-h-28 max-w-[62ch] font-read text-[18px] leading-[1.6] max-md:text-[17px]"
            />
            <Actions item={item} comment={comment} snapshot={snapshot} />
          </section>
        </div>
        <aside className="min-w-0 space-y-6">
          <Why target={target} />
          {notes.length > 0 && (
            <div>
              <h3 className="mb-3 text-13 font-medium">What readers said</h3>
              <ul className="space-y-4">
                {notes.map((note, index) => (
                  <li key={index} className="text-13">
                    <p className="prose-post line-clamp-6 font-read text-[15px] leading-snug italic">
                      {note.text}
                    </p>
                    <div className="mt-1 text-faint">{note.author}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>

      {comment.editable && others.length > 0 && (
        <section className="mt-12">
          <h3 className="mb-1 font-medium">Also worth reading</h3>
          <ul className="divide-y">
            {others.slice(0, BESIDE).map((other) => (
              <li key={other.url} className="flex items-center gap-5 py-3.5 max-sm:items-start">
                <div className="min-w-0 flex-1">
                  <a
                    href={other.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-read text-[19px] leading-snug hover:underline"
                  >
                    {other.title}
                  </a>
                  <div className="mt-0.5 text-13 text-soft">
                    {[other.author, age(other), other.comments && plural(other.comments, "comment")]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <Button
                  size="sm"
                  disabled={comment.busy !== null}
                  onClick={() => {
                    document.querySelector("#main")?.scrollTo({ top: 0 });
                    void comment.choose(other.url);
                  }}
                >
                  Answer this one
                </Button>
              </li>
            ))}
          </ul>
          <AllSaved count={others.length} />
        </section>
      )}
    </>
  );
}

// ———————————————————————————————————————— posted, and settings

function Posted({ items, kind }: { items: Engagement[]; kind: EngageKind }) {
  if (!items.length)
    return (
      <Panel>
        <Empty icon={<Check />} title="None posted yet">
          Comments you approve are kept here with a link back to the conversation.
        </Empty>
      </Panel>
    );
  return (
    <>
      <p className="mb-4 max-w-[68ch] text-13 text-soft">
        A reply is a good moment to connect. Open the {kind}, answer whoever answered you, and add
        them to your network.
      </p>
      <Panel flush>
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 px-5 py-4 max-md:px-4">
              <Avatar name={item.target.author} size={32} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate font-medium">{item.target.author}</span>
                  <span className="shrink-0 text-2xs text-faint">
                    {item.doneAt ? when(item.doneAt) : ""}
                  </span>
                </div>
                <div className="truncate text-13 text-soft">{item.target.title}</div>
                <p className="mt-1.5 line-clamp-3 text-13">{item.body}</p>
              </div>
              <a
                href={item.target.url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${item.target.author}'s ${kind}`}
                className="grid size-8 shrink-0 place-items-center rounded-lg text-faint hover:bg-sunken hover:text-ink"
              >
                <ExternalLink className="size-4" />
              </a>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

function Config({ kind }: { kind: EngageKind }) {
  const engage = useSettings("engage");
  const value = engage.value[kind];
  const patch = (change: Partial<typeof value>) =>
    engage.patch({ [kind]: { ...value, ...change } });
  const [least, most, step] = kind === "post" ? [2, 60, 1] : [7, 180, 1];
  const pages: ReactNode =
    kind === "post"
      ? "Herald reads the latest posts on these pages, then more by the liveliest people it meets there."
      : "Herald reads the newest editions of these newsletters, then the articles they link to.";
  return (
    <div className="max-w-3xl space-y-6">
      <Section title="How often and how busy" state={engage.state}>
        <div className="grid gap-6 sm:grid-cols-2">
          <Slider
            label={`Comment on ${kind === "post" ? "a post" : "an article"} every`}
            value={value.everyDays}
            min={1}
            max={21}
            step={1}
            format={days}
            onChange={(everyDays) => patch({ everyDays })}
          />
          <Slider
            label="Only where people already comment"
            value={value.minComments}
            min={0}
            max={50}
            step={1}
            format={(v) => (v ? `${v}+ comments` : "Any")}
            onChange={(minComments) => patch({ minComments })}
          />
          <Slider
            label={kind === "post" ? "Posted in the last" : "Published in the last"}
            value={value.maxAgeDays}
            min={least}
            max={most}
            step={step}
            format={days}
            onChange={(maxAgeDays) => patch({ maxAgeDays })}
            hint="Newer conversations bring more replies."
          />
        </div>
      </Section>
      <Section title="What to talk about" state={engage.state}>
        <div className="space-y-4">
          <Field label="Topics" hint="Short phrases. The closest matches come first.">
            {(id) => (
              <TagInput
                id={id}
                value={value.topics}
                onChange={(topics) => patch({ topics })}
                placeholder="e.g. LLM evals"
              />
            )}
          </Field>
          <Field label="Stay away from" hint={`A ${kind} with any of these words is left out.`}>
            {(id) => (
              <TagInput
                id={id}
                value={value.avoid}
                onChange={(avoid) => patch({ avoid })}
                placeholder="e.g. politics"
              />
            )}
          </Field>
        </div>
      </Section>
      <Section title="Pages to follow" note={pages} state={engage.state}>
        <Follow kind={kind} value={value.follow} onChange={(follow) => patch({ follow })} />
      </Section>
    </div>
  );
}
