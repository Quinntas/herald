import { Bell, BellRing, Check, ExternalLink, MailOpen, UserCheck } from "lucide-react";
import { useEffect, useState } from "react";
import {
  REPLY_KINDS,
  REPLY_LABEL,
  type Job,
  type Reminder,
  type ReplyKind,
  type Snapshot,
} from "@core/types.ts";
import { act } from "../lib/data.ts";
import { Link } from "../lib/router.tsx";
import { dateTime, when } from "../ui/bits.tsx";
import { STAGE_TONE } from "../ui/feed.tsx";
import { Button, Field, Input, Pill, Select, Switch } from "../ui/kit.tsx";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Nine in the morning, this many days from now. */
const morning = (days: number) => {
  const date = new Date(Date.now() + days * DAY);
  date.setHours(9, 0, 0, 0);
  return date.getTime();
};
const TIMES = {
  none: { label: "No date", at: () => null },
  hours: { label: "In 3 hours", at: () => Date.now() + 3 * HOUR },
  tomorrow: { label: "Tomorrow at 9:00", at: () => morning(1) },
  days: { label: "In 3 days", at: () => morning(3) },
  week: { label: "In a week", at: () => morning(7) },
  pick: { label: "Pick a date…", at: () => null },
} as const;
type Time = keyof typeof TIMES;

/** What a date field shows and takes: local time, to the minute. */
const localInput = (time: number) =>
  new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

const isProfile = (url: string) => /linkedin\.com\/in\/[^/?#]+/i.test(url);

/** Save a reminder, for a time, for when someone accepts your request, or for whichever is first. */
export function ReminderForm({
  job,
  snapshot,
  onClose,
}: {
  job: Job;
  snapshot: Snapshot;
  onClose: () => void;
}) {
  const { reminder, poster } = job;
  const canAccept = poster?.degree !== 1;
  const person = reminder?.accept ?? (poster ? { name: poster.name, url: poster.url } : null);
  const [accept, setAccept] = useState(reminder ? Boolean(reminder.accept) : canAccept);
  const [name, setName] = useState(person?.name ?? "");
  const [url, setUrl] = useState(person?.url ?? "");
  const [time, setTime] = useState<Time>(reminder?.at ? "pick" : accept ? "none" : "tomorrow");
  const [picked, setPicked] = useState(localInput(reminder?.at ?? morning(1)));
  const [note, setNote] = useState(reminder?.note ?? "");
  const [busy, setBusy] = useState(false);
  const { browser, google } = snapshot.connections;
  const at = time === "pick" ? new Date(picked).getTime() : TIMES[time].at();
  const [opened] = useState(() => Date.now());
  const badTime = time === "pick" && !(Number(at) > opened);
  const badPerson = accept && !isProfile(url) && !name.trim().includes(" ");
  const nothing = !accept && time === "none";
  return (
    <form
      className="mt-3 space-y-3 rounded-xl border bg-sunken/40 p-3.5"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        const saved = await act(
          "job/remind",
          {
            id: job.id,
            reminder: { note, at, accept: accept ? { name: name.trim(), url: url.trim() } : null },
          },
          "Reminder set",
        );
        setBusy(false);
        if (saved) onClose();
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-13 font-medium">Tell me when they accept my connection</span>
        <Switch
          label="Tell me when they accept my connection"
          checked={accept}
          onChange={setAccept}
        />
      </div>
      {accept && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Who">
              {(id) => (
                <Input
                  id={id}
                  value={name}
                  placeholder="Full name"
                  maxLength={120}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
            <Field label="Their LinkedIn profile">
              {(id) => (
                <Input
                  id={id}
                  value={url}
                  placeholder="linkedin.com/in/…"
                  maxLength={300}
                  onChange={(event) => setUrl(event.target.value)}
                />
              )}
            </Field>
          </div>
          <p className="text-2xs text-faint">
            {browser.signedIn || google.canRead ? (
              "You send the request yourself on LinkedIn. Herald looks at your list of connections every two hours, without visiting their profile."
            ) : (
              <>
                Herald cannot see who accepts yet.{" "}
                <Link to="/settings#connections" className="text-warn underline">
                  Sign in to LinkedIn in Herald's Firefox
                </Link>{" "}
                first.
              </>
            )}
          </p>
        </>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={accept ? "Or at the latest" : "Remind me"}>
          {(id) => (
            <Select
              id={id}
              value={time}
              onChange={setTime}
              options={(Object.keys(TIMES) as Time[]).map((value) => ({
                value,
                label: TIMES[value].label,
              }))}
            />
          )}
        </Field>
        {time === "pick" && (
          <Field label="Date and time">
            {(id) => (
              <Input
                id={id}
                type="datetime-local"
                value={picked}
                aria-invalid={badTime}
                onChange={(event) => setPicked(event.target.value)}
              />
            )}
          </Field>
        )}
      </div>
      <Field label="Note to yourself">
        {(id) => (
          <Input
            id={id}
            value={note}
            maxLength={500}
            placeholder="e.g. Send the message about the platform team"
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={busy || badTime || badPerson || nothing}
        >
          <Bell /> Set reminder
        </Button>
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** What a reminder waits for, in words: "Ana accepts, or Fri 26 Dec, 09:00". */
export const waitsFor = ({ accept, at }: Pick<Reminder, "accept" | "at">) =>
  [accept && `${accept.name || "they"} accepts`, at && dateTime(at)].filter(Boolean).join(", or ");

/** The reminder on a job: what it waits for, or, once due, what to do now. */
export function ReminderNotice({
  job,
  reminder,
  onEdit,
}: {
  job: Job;
  reminder: Reminder;
  onEdit: () => void;
}) {
  const { due, accept, note } = reminder;
  const clear = (done: string) => void act("job/remind", { id: job.id, reminder: null }, done);
  if (!due)
    return (
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-sunken px-3.5 py-2 text-13">
        <Bell className="size-3.5 shrink-0 text-soft" />
        <span className="min-w-0 flex-1">
          Reminder: {waitsFor(reminder)}
          {note && <span className="text-soft"> · {note}</span>}
        </span>
        <span className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={onEdit}>
            Change
          </Button>
          <Button size="sm" variant="ghost" onClick={() => clear("Reminder removed")}>
            Remove
          </Button>
        </span>
      </div>
    );
  return (
    <div className="mt-3 rounded-xl bg-accent-wash/70 px-3.5 py-3 text-13">
      <div className="flex items-start gap-2.5">
        {due.why === "accepted" ? (
          <UserCheck className="mt-0.5 size-4 shrink-0 text-accent-ink" />
        ) : (
          <BellRing className="mt-0.5 size-4 shrink-0 text-accent-ink" />
        )}
        <div className="min-w-0 flex-1">
          <div className="font-medium">
            {due.why === "accepted"
              ? `${accept?.name || "They"} accepted your connection. You can write to them now.`
              : `You asked to be reminded about this ${when(due.at)}.`}
          </div>
          {note && <div className="mt-0.5 text-soft">{note}</div>}
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {accept && isProfile(accept.url) && (
          <Button
            size="sm"
            variant="primary"
            onClick={() =>
              window.open(accept.url.replace(/^(?!https?:)/i, "https://"), "_blank", "noopener")
            }
          >
            <ExternalLink /> Open {accept.name.split(" ")[0] || "profile"}
          </Button>
        )}
        <Button size="sm" onClick={() => clear("Done")}>
          <Check /> Done
        </Button>
        <Button size="sm" variant="ghost" onClick={onEdit}>
          Remind me again
        </Button>
      </div>
    </div>
  );
}

/** Where an application stands, and the emails that say so. */
export function Replies({ job }: { job: Job }) {
  const replies = job.replies ?? [];
  const news = replies.some((reply) => !reply.seen);
  // Seeing them here is what reading them means.
  useEffect(() => {
    if (news) void act("job/seen", { id: job.id });
  }, [news, job.id]);
  return (
    <div className="mt-3 rounded-xl border px-3.5 py-2.5 text-13">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">Since you applied</span>
        <Select
          label="Where it stands"
          className="h-8 w-auto gap-1 px-2 text-[13px] max-md:text-[13px]"
          value={job.stage ?? "none"}
          onChange={(stage) =>
            void act("job/stage", { id: job.id, stage: stage === "none" ? null : stage }, "Saved")
          }
          options={[
            { value: "none" as const, label: "No answer yet" },
            ...REPLY_KINDS.map((kind) => ({ value: kind, label: REPLY_LABEL[kind] })),
          ]}
        />
      </div>
      {replies.length > 0 && (
        <ul className="mt-1.5 divide-y">
          {[...replies].reverse().map((reply) => (
            <li key={reply.id} className="flex items-start gap-2.5 py-2">
              <Pill tone={STAGE_TONE[reply.kind as ReplyKind]}>{REPLY_LABEL[reply.kind]}</Pill>
              <div className="min-w-0 flex-1">
                <div>{reply.summary}</div>
                <div className="truncate text-2xs text-faint">
                  {reply.from.replace(/\s*<.*$/, "").replaceAll('"', "")} · {dateTime(reply.at)}
                </div>
              </div>
              <a
                href={`https://mail.google.com/mail/#all/${reply.threadId}`}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open “${reply.subject}” in Gmail`}
                className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-sunken hover:text-ink"
              >
                <MailOpen className="size-3.5" />
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
