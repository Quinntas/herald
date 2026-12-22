import { Check, Copy, ExternalLink, Pencil, RefreshCw, Users, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { dayOf, groupWords, personSearchUrl } from "@core/people.ts";
import {
  NOTE_MAX,
  type OutreachItem,
  type OutreachKind,
  type Snapshot,
  type Tick,
} from "@core/types.ts";
import { act, copyAndOpen } from "../lib/data.ts";
import { flushAll, useAutoGrow, useDraft } from "../lib/hooks.ts";
import { href, Link } from "../lib/router.tsx";
import { when } from "../ui/bits.tsx";
import { Flags, Saved } from "../ui/feed.tsx";
import { Button, cx, Panel, Textarea } from "../ui/kit.tsx";
import { TaskProgress } from "../ui/progress.tsx";

const DAY = 86_400_000;

const SECTIONS: { kinds: OutreachKind[]; title: string; how: string }[] = [
  {
    kinds: ["connect"],
    title: "Look up and connect",
    how: "Search for them, open their profile from the results and send the note with your request. A tick counts as one search and one profile.",
  },
  {
    kinds: ["react"],
    title: "React to a post",
    how: "Read it, and react if you mean it.",
  },
  {
    kinds: ["message"],
    title: "Write to a new connection",
    how: "They accepted lately. The message goes straight to their inbox.",
  },
  {
    kinds: ["group", "endorse"],
    title: "Once a week",
    how: "Join a group on your topics, and ask someone who knows your work for an endorsement.",
  },
];

const mark = (item: OutreachItem, status: OutreachItem["status"]) =>
  act("people/mark", { id: item.id, status });

async function skip(item: OutreachItem) {
  if (!(await mark(item, "skipped"))) return;
  toast(item.person ? `Skipped ${item.person.name}` : "Skipped", {
    action: { label: "Undo", onClick: () => void mark(item, "open") },
  });
}

/** Where the main button leads. Looking someone up starts at the search, the rest at the page. */
const opens = (item: OutreachItem) =>
  item.kind === "connect" && item.person ? personSearchUrl(item.person.name) : item.url;

const SAYS: Record<OutreachKind, (name: string) => string> = {
  connect: () => "Copy note and search",
  react: () => "Open the post",
  message: (name) => `Copy message, open ${name}`,
  group: () => "Find a group",
  endorse: (name) => `Copy message, open ${name}`,
};

function About({ item }: { item: OutreachItem }) {
  const { kind, about, jobId } = item;
  if (kind === "group") return null;
  const text = kind === "endorse" ? `Ask for an endorsement of ${about}` : about;
  return (
    <p className="line-clamp-2 text-13 text-soft">
      {jobId ? (
        <Link to={href("/jobs", { id: jobId })} className="hover:underline">
          {text}
        </Link>
      ) : (
        text
      )}
    </p>
  );
}

/** The words to copy: read at a glance, edited only when you want to. */
function Words({
  item,
  editing,
  value,
  onChange,
  onBlur,
}: {
  item: OutreachItem;
  editing: boolean;
  value: string;
  onChange: (text: string) => void;
  onBlur: () => void;
}) {
  const grow = useAutoGrow(`${editing}${value}`);
  if (!editing)
    return (
      <p className="prose-post mt-2 rounded-lg bg-sunken px-3 py-2 text-13 leading-relaxed">
        {value}
      </p>
    );
  const note = item.kind === "connect";
  return (
    <div className="mt-2">
      <Textarea
        ref={grow}
        aria-label={note ? "Note for the connection request" : "Message"}
        aria-invalid={note && value.length > NOTE_MAX}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        className="min-h-16 resize-none text-13 leading-relaxed"
      />
      {note && (
        <p className={cx("mt-1 text-2xs text-faint", value.length > NOTE_MAX && "text-bad")}>
          {value.length} of {NOTE_MAX} characters
        </p>
      )}
    </div>
  );
}

function Row({ item }: { item: OutreachItem }) {
  const [editing, setEditing] = useState(false);
  const draft = useDraft(`people:${item.id}`, item.text, (text) =>
    act("people/edit", { id: item.id, text }),
  );
  const { kind, person } = item;
  const done = item.status === "done";
  const name = person?.name ?? `Groups about ${groupWords(item.about)}`;
  const long = kind === "connect" && draft.value.length > NOTE_MAX;
  const open = async () => {
    await copyAndOpen(draft.value, opens(item));
    void flushAll();
  };
  return (
    <li className="flex gap-3 py-3">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={`Done: ${name}`}
        onClick={() => void mark(item, done ? "open" : "done")}
        className={cx(
          "relative mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border before:absolute before:-inset-2.5",
          done ? "border-good bg-good text-bg" : "border-line-strong hover:border-accent",
        )}
      >
        {done && <Check className="size-3.5" strokeWidth={3} />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span
            className={cx("shrink-0 font-medium", done && "text-soft line-through decoration-line-strong")} // prettier-ignore
          >
            {name}
          </span>
          {!done && person?.headline && (
            <span className="min-w-0 truncate text-13 text-faint">{person.headline}</span>
          )}
        </div>
        {!done && (
          <>
            <About item={item} />
            {item.text && (
              <Words
                item={item}
                editing={editing}
                value={draft.value}
                onChange={draft.set}
                onBlur={() => void draft.flush()}
              />
            )}
            {item.flags.length > 0 && <Flags flags={item.flags} className="mt-2" />}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Button size="sm" disabled={long} onClick={() => void open()}>
                {item.text ? <Copy /> : <ExternalLink />}
                <span className="max-w-60 truncate">{SAYS[kind](person?.name ?? "")}</span>
              </Button>
              {kind === "connect" && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-2 rounded-lg px-2.5 text-13 text-soft hover:bg-sunken hover:text-ink max-md:h-10 [&_svg]:size-4"
                >
                  <ExternalLink /> Profile
                </a>
              )}
              {item.text && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-pressed={editing}
                  onClick={() => setEditing(!editing)}
                >
                  <Pencil /> {editing ? "Close" : "Edit"}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => void skip(item)}>
                <X /> Skip
              </Button>
              <Saved state={draft.state} className="ml-auto" />
            </div>
          </>
        )}
      </div>
    </li>
  );
}

/** The last seven days, a dot for each one you ticked something on. */
function Week({ ticks, now }: { ticks: Tick[]; now: number }) {
  const active = new Set(ticks.map(({ at }) => dayOf(at)));
  const days = Array.from({ length: 7 }, (_, index) => now - (6 - index) * DAY);
  const count = days.filter((day) => active.has(dayOf(day))).length;
  return (
    <div className="flex items-center gap-2.5 text-13 text-soft">
      <span className="flex gap-1" aria-hidden="true">
        {days.map((day) => (
          <span
            key={day}
            className={cx("size-2 rounded-full", active.has(dayOf(day)) ? "bg-good" : "bg-line")}
          />
        ))}
      </span>
      Active {count} of the last 7 days
    </div>
  );
}

/** About ten minutes a day on LinkedIn. Herald prepares and links; every click there is yours. */
export function PeoplePanel({ snapshot, now }: { snapshot: Snapshot; now: number }) {
  const { people, tasks } = snapshot;
  const items = people.items.filter((item) => item.status !== "skipped");
  const done = items.filter((item) => item.status === "done").length;
  const task = tasks.people;
  const say = (text: ReactNode) => <p className="px-5 pb-5 text-soft max-md:px-4">{text}</p>;
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Users className="size-4 text-soft" /> People
        </span>
      }
      aside={
        items.length
          ? `${done} of ${items.length} done${done < items.length ? ", about 10 minutes a day" : ""}`
          : null
      }
      flush
    >
      {task.running && <TaskProgress name="people" className="mx-5 mb-4 max-md:mx-4" />}
      {items.length === 0
        ? !task.running &&
          say(
            "Nobody to look up yet. Herald makes this list each morning from the people behind the jobs it finds and the posts in your feed, so it fills after a job scan with LinkedIn signed in.",
          )
        : SECTIONS.map(({ kinds, title, how }) => {
            const group = items.filter((item) => kinds.includes(item.kind));
            if (!group.length) return null;
            const left = group.some((item) => item.status === "open");
            return (
              <section key={title} className="border-t px-5 pt-3.5 max-md:px-4">
                <h3 className="text-2xs font-medium tracking-wide text-faint uppercase">{title}</h3>
                {left && <p className="mt-0.5 text-13 text-soft">{how}</p>}
                <ul className="divide-y">
                  {group.map((item) => (
                    <Row key={item.id} item={item} />
                  ))}
                </ul>
              </section>
            );
          })}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3 max-md:px-4">
        <Week ticks={people.ticks} now={now} />
        <div className="flex items-center gap-2 text-2xs text-faint">
          {task.next && !task.running && `New list ${when(task.next, now)}`}
          <Button
            size="sm"
            variant="ghost"
            disabled={task.running}
            title="Fills the places of the ones you skipped"
            onClick={() => void act("run", { task: "people" })}
          >
            <RefreshCw /> Fill up
          </Button>
        </div>
      </div>
    </Panel>
  );
}
