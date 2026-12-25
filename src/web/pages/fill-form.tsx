import {
  AppWindow,
  ArrowRight,
  Check,
  ClipboardCheck,
  Mail,
  MousePointerClick,
  Pencil,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { canInvent, canRedraft, fillProblem, formAddress, isEmpty } from "@core/fill.ts";
import { postAddress } from "@core/posts.ts";
import type {
  Cv,
  FillButton,
  FillField,
  FillSession,
  FillValue,
  Job,
  Snapshot,
} from "@core/types.ts";
import { act, api, report, useSnapshot } from "../lib/data.ts";
import { flushAll, useAutoGrow } from "../lib/hooks.ts";
import { href, navigate } from "../lib/router.tsx";
import { Toggle, useSettings } from "../ui/config.tsx";
import { Button, cx, Dialog, Field, Input, Panel, Pill, Select, Textarea } from "../ui/kit.tsx";
import { WorkProgress } from "../ui/progress.tsx";
import { EmailPanel, useDescription, useRun } from "./application-email.tsx";

/** Opens a form and shows it. The same for an address you paste and for a job's own button. */
export async function openForm(from: { address: string } | { jobId: string }) {
  try {
    const { jobId } = await api<{ jobId?: string }>("fill/start", from);
    if (jobId) toast("This post asks for a message or a comment. It is in your list now");
    navigate(href("/jobs", jobId ? { id: jobId } : { tab: "fill" }));
  } catch (error) {
    report(error);
  }
}

/** An application form on any website, filled in with you: every step waits for your approval. */
export function FillForm() {
  const { filling } = useSnapshot();
  if (!filling) return <Start />;
  return filling.byEmail ? (
    <ByEmail key={filling.id} session={filling} />
  ) : (
    <Session key={filling.id} session={filling} />
  );
}

/** The page takes applications by email, so what opens is the email and not a window. */
function ByEmail({ session }: { session: FillSession }) {
  const snapshot = useSnapshot();
  const job = snapshot.jobs.find((item) => item.id === session.jobId);
  const [closing, setClosing] = useState(false);
  return (
    <div className="max-w-[760px] space-y-4">
      <Panel>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold tracking-tight">{session.title}</h2>
            <p className="truncate text-13 text-soft">
              <span className="font-medium text-ink">{session.company} </span>
              <a
                href={session.address}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                {session.address.replace(/^https?:\/\/(www\.)?/, "")}
              </a>
            </p>
          </div>
          <Button
            size="sm"
            disabled={closing}
            onClick={async () => {
              setClosing(true);
              await flushAll();
              await act("fill/close", {});
              setClosing(false);
            }}
          >
            <X /> Close
          </Button>
        </div>
        <p className="mt-3 flex gap-2 text-13 text-soft">
          <Mail className="mt-0.5 size-3.5 shrink-0" />
          <span>
            This one is applied to by email.
            {job?.how &&
              ` The ${job.source === "linkedin-posts" ? "post" : "page"} says: “${job.how}”`}
          </span>
        </p>
      </Panel>
      {session.phase === "working" ? (
        <WorkProgress title={session.doing} step="Matching the posting to your CV" usual={25_000} />
      ) : (
        <>
          {session.error && <Notice tone="bad">{session.error}</Notice>}
          {job && <JobEmail job={job} snapshot={snapshot} />}
        </>
      )}
    </div>
  );
}

function JobEmail({ job, snapshot }: { job: Job; snapshot: Snapshot }) {
  const description = useDescription(job);
  const { busy, run } = useRun();
  return (
    <Panel title="Application email">
      <EmailPanel
        job={job}
        posting={description ?? job.excerpt}
        snapshot={snapshot}
        busy={busy}
        run={run}
      />
    </Panel>
  );
}

function Start() {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const fill = useSettings("fill");
  const post = postAddress(address);
  const checked = post ? { url: post } : address.trim() ? formAddress(address) : null;
  const problem = checked && "problem" in checked ? checked.problem : null;
  return (
    <Panel title="Fill in an application form">
      <form
        className="max-w-[640px]"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!checked || problem) return;
          setBusy(true);
          await flushAll();
          await openForm({ address });
          setBusy(false);
        }}
      >
        <Field
          label="Address of the job, its form or a LinkedIn post"
          hint={
            problem ??
            "Any website, a job on LinkedIn that applies on the company's site, or a post on LinkedIn, which Claude reads to see how to apply. If that is by email, Herald writes the email instead."
          }
        >
          {(id) => (
            <div className="flex gap-2">
              <Input
                id={id}
                inputMode="url"
                autoComplete="off"
                placeholder="https://company.com/careers/backend-engineer"
                value={address}
                aria-invalid={Boolean(problem)}
                onChange={(event) => setAddress(event.target.value)}
              />
              <Button
                type="submit"
                variant="primary"
                className="h-10 max-md:h-11"
                disabled={busy || !checked || Boolean(problem)}
              >
                {busy ? (post ? "Reading the post…" : "Opening…") : "Open"}
              </Button>
            </div>
          )}
        </Field>
        <div className="mt-5">
          <Modes auto={fill.value.auto} invent={fill.value.invent} onChange={fill.patch} />
        </div>
        <ol className="mt-5 space-y-2 text-soft">
          {[
            "Herald opens the page in a window of its own and reads the form.",
            fill.value.auto
              ? "It answers from your CV and your recent work, and stops for what is left to you."
              : "You check the answers here. What your CV does not say is left to you.",
            fill.value.auto
              ? "It types the answers in and goes through the steps by itself."
              : "Once you approve, it types them in and shows you what the page holds.",
            fill.value.auto
              ? "It sends the form once, and marks the job as applied when the page confirms it."
              : "Next and Submit are pressed only when you press them here.",
          ].map((text, index) => (
            <li key={text} className="flex gap-3">
              <span className="tab text-faint">{index + 1}</span> {text}
            </li>
          ))}
        </ol>
      </form>
    </Panel>
  );
}

/** How far Herald may go by itself. Set before a form is opened, or while one is open. */
function Modes({
  auto,
  invent,
  onChange,
}: {
  auto: boolean;
  invent: boolean;
  onChange: (change: { auto?: boolean; invent?: boolean }) => void;
}) {
  return (
    <div className="space-y-3 rounded-xl border px-3.5 py-3">
      <Toggle
        label="Auto apply"
        checked={auto}
        onChange={(on) => onChange({ auto: on })}
        hint="Fills in, goes on and sends without asking. Stops for passwords, codes, captchas, consent and anything it cannot answer."
      />
      <Toggle
        label="Let Claude make answers up"
        checked={invent}
        onChange={(on) => onChange({ invent: on })}
        hint="Where your CV and work say nothing, it writes a likely scenario from them. Each one is marked, and auto apply waits until you have looked at them."
      />
    </div>
  );
}

interface Redraft {
  value: FillValue;
  why: string;
  warning: string | null;
  invented: boolean;
}

/** What you typed and have not approved yet, so looking at another page does not lose it. */
const unsent = new Map<string, Record<string, FillValue>>();

function Session({ session }: { session: FillSession }) {
  const { settings, connections } = useSnapshot();
  const look = `${session.id}:${session.step}`;
  const [seen, setSeen] = useState(look);
  const [edits, setEdits] = useState(() => unsent.get(look) ?? {});
  if (seen !== look) {
    setSeen(look);
    setEdits(unsent.get(look) ?? {});
  }
  /** What Claude said about the answers it wrote again, by question. */
  const [drafts, setDrafts] = useState<Record<string, Redraft>>({});
  const [writing, setWriting] = useState<string[]>([]);
  const redraft = async (key: string, note: string, invent: boolean) => {
    const at = `${look}:${key}`;
    const now = values[key];
    setWriting((all) => [...all, at]);
    try {
      const draft = await api<Redraft>("fill/redraft", {
        step,
        key,
        now: typeof now === "string" ? now : "",
        note,
        invent,
      });
      setDrafts((all) => ({ ...all, [at]: draft }));
      // Others may have been edited meanwhile, so only this one changes.
      if (draft.value !== null) change(key, draft.value);
      return draft.value !== null;
    } catch (error) {
      report(error);
      return false;
    } finally {
      setWriting((all) => all.filter((item) => item !== at));
    }
  };
  const [sending, setSending] = useState<FillButton | null>(null);
  const [busy, setBusy] = useState(false);
  const working = session.phase === "working";
  const { step } = session;
  const latest = useRef(look);
  useLayoutEffect(() => {
    latest.current = look;
  });
  const change = (key: string, value: FillValue) => {
    const next = { ...unsent.get(look), [key]: value };
    unsent.set(look, next);
    if (latest.current === look) setEdits(next);
  };
  const values = Object.fromEntries(
    session.fields.map((field) => [field.key, field.key in edits ? edits[field.key] : field.value]),
  ) as Record<string, FillValue>;
  const send = async (path: string, body: object = { step }, done?: string) => {
    setBusy(true);
    const ok = await act(`fill/${path}`, body, done);
    setBusy(false);
    return ok;
  };
  const press = ({ key, label }: FillButton) => void send("press", { step, key, label });
  const left = session.fields.filter((field) => fillProblem(field, values[field.key] ?? null));
  // A wrong answer stops the typing. An empty one may be filled in by you in the window.
  const wrong = left.filter((field) => !isEmpty(values[field.key] ?? null, field.type));
  const sent = session.says?.good && !session.fields.length;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-4">
        <Panel>
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-lg font-semibold tracking-tight">
                {session.title || "Application form"}
              </h2>
              <p className="truncate text-13 text-soft">
                {session.company && (
                  <span className="font-medium text-ink">{session.company} </span>
                )}
                {session.address.replace(/^https?:\/\/(www\.)?/, "")}
              </p>
            </div>
            <Button size="sm" disabled={busy} onClick={() => void send("close", {})}>
              <X /> Close
            </Button>
          </div>
          {!session.closed && !session.applied && (
            <div className="mt-4">
              <Modes
                auto={session.auto}
                invent={session.invent}
                onChange={({ auto, invent }) => {
                  if (auto !== undefined) void send("auto", { step, on: auto, values });
                  if (invent !== undefined) void send("invent", { on: invent, values });
                }}
              />
            </div>
          )}
          {session.pressed.length > 0 && (
            <p className="mt-2 text-13 text-faint">Pressed so far: {session.pressed.join(", ")}</p>
          )}
        </Panel>

        {session.email && !working && !session.closed && !sent && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-accent-wash/60 py-2 pr-2 pl-3.5 text-13">
            <span className="min-w-0 flex-1">
              This page also takes applications by email, at{" "}
              <span className="font-medium">{session.email}</span>
            </span>
            <Button size="sm" disabled={busy} onClick={() => void send("email")}>
              <Mail /> Send an email instead
            </Button>
          </div>
        )}
        {session.error && (
          <Notice tone="bad">
            {session.error}
            {session.closed && ". Close this and open the address again to start over"}
          </Notice>
        )}
        {session.yours && !session.closed && <Notice tone="warn">{session.yours}</Notice>}
        {session.paused &&
          !working &&
          !session.closed &&
          session.paused !== session.yours &&
          session.paused !== session.error && (
            <Notice tone="warn">Auto apply stopped. {session.paused}</Notice>
          )}
        {session.says && !working && (
          <Notice tone={session.says.good ? "good" : "bad"}>
            {session.says.good ? "" : "The page says: "}
            {session.says.text}
          </Notice>
        )}
        {working && (
          <WorkProgress
            key={session.doing.startsWith("Answering") ? "answers" : "page"}
            title={session.doing}
            step="In Herald's window. You can watch, but leave the page alone meanwhile"
            usual={session.doing.startsWith("Answering") ? 45_000 : 12_000}
          />
        )}

        {session.phase === "answers" && !session.closed && (
          <Panel
            title="Check the answers"
            aside={left.length ? `${left.length} left to you` : "All answered"}
          >
            <ol className="divide-y border-y">
              {session.fields.map((field) => (
                <Question
                  key={field.key}
                  field={field}
                  value={values[field.key] ?? null}
                  edited={field.key in edits}
                  cvs={settings.cvs}
                  onChange={(value) => change(field.key, value)}
                  draft={drafts[`${look}:${field.key}`]}
                  onFind={async (text) =>
                    (await api<{ options: string[] }>("fill/find", { step, key: field.key, text }))
                      .options
                  }
                  writing={writing.includes(`${look}:${field.key}`)}
                  onRedraft={
                    connections.llm.mode !== "none" && (canRedraft(field) || canInvent(field))
                      ? (note, invent) => redraft(field.key, note, invent)
                      : undefined
                  }
                />
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                disabled={busy || writing.length > 0 || wrong.length > 0}
                onClick={() => void send("answers", { step, values })}
              >
                <Check /> Approve and fill in
              </Button>
              {!session.auto && (
                <Button
                  disabled={busy || writing.length > 0 || left.length > 0}
                  title={left.length ? "Answer what is left to you first" : undefined}
                  onClick={() => void send("auto", { step, on: true, values })}
                >
                  <Send /> Approve and apply for me
                </Button>
              )}
              <Button
                disabled={busy || writing.length > 0}
                onClick={() => void send("read", { step, values })}
              >
                <RefreshCw /> Read the page again
              </Button>
              <p className="w-full text-13 text-faint">
                {wrong.length
                  ? `${wrong[0]?.label}: ${fillProblem(wrong[0] as FillField, values[wrong[0]?.key ?? ""] ?? null)}`
                  : "This types the answers into the page and sends nothing. Some sites upload a CV as soon as it is attached."}
              </p>
            </div>
          </Panel>
        )}

        {session.phase === "next" && !session.closed && (
          <>
            {session.fields.length > 0 && <Filled fields={session.fields} cvs={settings.cvs} />}
            <Panel title={sent || session.applied ? "Sent" : "What next?"}>
              {session.applied && (
                <p className="mb-3 text-soft">
                  The page confirmed it, and it is marked as applied.
                </p>
              )}
              {!sent && !session.applied && (
                <>
                  <p className="mb-3 text-soft">
                    {session.fields.length
                      ? "Look the page over, then choose the button to press on it."
                      : session.buttons.length
                        ? "There is no form on this page yet. Choose the button that leads to it, or press it in the window and read the page again."
                        : "Herald found nothing to press here. Go on in the window, then read the page again."}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {session.buttons.map((button) => (
                      <Button
                        key={button.key}
                        disabled={busy}
                        variant={button.kind === "other" ? "ghost" : button === session.buttons[0] ? "primary" : "plain"} // prettier-ignore
                        onClick={() =>
                          button.kind === "submit" ? setSending(button) : press(button)
                        }
                      >
                        {button.kind === "submit" ? (
                          <Send />
                        ) : button.kind === "next" ? (
                          <ArrowRight />
                        ) : (
                          <MousePointerClick />
                        )}
                        {button.label}
                      </Button>
                    ))}
                  </div>
                </>
              )}
              <div className={cx("flex flex-wrap gap-2", !sent && "mt-4 border-t pt-4")}>
                {session.fields.length > 0 && (
                  <Button disabled={busy} onClick={() => void send("edit")}>
                    <Pencil /> Change answers
                  </Button>
                )}
                {session.pressed.length > 0 && !session.applied && (
                  <Applied busy={busy} primary={Boolean(sent)} onClick={send} />
                )}
                <Button disabled={busy} onClick={() => void send("read")}>
                  <RefreshCw /> Read the page again
                </Button>
              </div>
            </Panel>
          </>
        )}
        {session.closed && session.pressed.length > 0 && (
          <Panel title="Did it go out?">
            <Applied busy={busy} primary onClick={send} />
          </Panel>
        )}
      </div>

      <Panel title="The page now" className="lg:sticky lg:top-4">
        {session.picture ? (
          <a href={`/api/fill/picture?${look}.${session.picture}`} target="_blank" rel="noreferrer">
            <img
              src={`/api/fill/picture?${look}.${session.picture}`}
              alt="The form as it is in Herald's window"
              className="max-h-[56vh] w-full rounded-lg border object-cover object-top"
            />
          </a>
        ) : (
          <p className="text-soft">A picture shows here once the page is open.</p>
        )}
        <p className="mt-3 flex gap-2 text-13 text-faint">
          <AppWindow className="mt-0.5 size-3.5 shrink-0" />
          <span>
            It is open in a Firefox window on the computer Herald runs on. Passwords and captchas
            are yours to do there.
          </span>
        </p>
      </Panel>

      <Dialog
        open={sending !== null}
        onClose={() => setSending(null)}
        title="Send this application?"
        footer={
          <>
            <Button onClick={() => setSending(null)}>Not yet</Button>
            <Button
              variant="primary"
              onClick={() => {
                if (sending) press(sending);
                setSending(null);
              }}
            >
              <Send /> Press “{sending?.label}”
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-soft">
          <p>
            Herald presses “{sending?.label}” on the page. It goes to{" "}
            <span className="font-medium text-ink">{session.company || "the company"}</span> under
            your name and cannot be taken back.
          </p>
          {session.fields.some((field) => field.problem) && (
            <p className="text-warn">
              Not filled in by Herald:{" "}
              {session.fields
                .filter((field) => field.problem)
                .map((field) => field.label)
                .join(", ")}
              .
            </p>
          )}
        </div>
      </Dialog>
    </div>
  );
}

function Applied({
  busy,
  primary,
  onClick,
}: {
  busy: boolean;
  primary: boolean;
  onClick: (path: string, body: object, done: string) => Promise<boolean>;
}) {
  return (
    <Button
      disabled={busy}
      variant={primary ? "primary" : "plain"}
      onClick={() => void onClick("applied", {}, "Marked as applied")}
    >
      <ClipboardCheck /> It went out: mark as applied
    </Button>
  );
}

const Notice = ({
  tone,
  children,
}: {
  tone: "good" | "warn" | "bad";
  children: React.ReactNode;
}) => (
  <div
    role="status"
    className={cx(
      "rounded-xl px-3.5 py-2.5 text-13",
      tone === "good" && "bg-good-wash text-good",
      tone === "warn" && "bg-warn-wash",
      tone === "bad" && "bg-bad-wash text-bad",
    )}
  >
    {children}
  </div>
);

const shownValue = (field: FillField, value: FillValue, cvs: Cv[]) =>
  field.type === "file"
    ? (cvs.find((cv) => cv.id === value)?.name ?? "")
    : Array.isArray(value)
      ? value.join(", ")
      : field.type === "check"
        ? value === "yes"
          ? "Ticked"
          : ""
        : (value ?? "");

/** What the page holds, read back from it. */
function Filled({ fields, cvs }: { fields: FillField[]; cvs: Cv[] }) {
  const good = fields.filter((field) => field.filled).length;
  return (
    <Panel title="On the page now" aside={`${good} of ${fields.length} filled in`}>
      <dl className="divide-y border-y">
        {fields.map((field) => (
          <div key={field.key} className="grid gap-x-4 gap-y-0.5 py-2.5 md:grid-cols-[200px_1fr]">
            <dt className="text-13 text-soft">{field.label}</dt>
            <dd className="flex min-w-0 items-start gap-2">
              <span className="line-clamp-3 min-w-0 flex-1 wrap-anywhere whitespace-pre-line">
                {shownValue(field, field.value, cvs) || (
                  <span className="text-faint">Left empty</span>
                )}
              </span>
              {field.problem ? (
                <Pill tone="warn">
                  <span className="max-w-56 truncate" title={field.problem}>
                    {field.problem}
                  </span>
                </Pill>
              ) : (
                field.filled && <Check className="mt-0.5 size-4 shrink-0 text-good" />
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

const FROM: Record<NonNullable<FillField["from"]>, string> = {
  profile: "From your profile",
  cv: "From your CV",
  saved: "You answered this before",
  page: "Already on the page",
  you: "Your answer",
  redraft: "Written by Claude",
  invented: "Made up by Claude, check it",
};
const NONE = "—";

/** Offered as buttons up to here. A longer list only completes what you type. */
const MOST_SHOWN = 30;

/** For a box on the page that wants something typed and then one of its own options picked. */
function Finder({
  id,
  field,
  text,
  onChange,
  onFind,
}: {
  id: string;
  field: FillField;
  text: string;
  onChange: (value: FillValue) => void;
  onFind: (text: string) => Promise<string[]>;
}) {
  const [found, setFound] = useState<string[] | null>(null);
  const [finding, setFinding] = useState(false);
  const options = [...new Set(found ?? field.options)];
  const find = async () => {
    if (!text.trim() || finding) return;
    setFinding(true);
    try {
      setFound(await onFind(text.trim()));
    } catch (error) {
      report(error);
    } finally {
      setFinding(false);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex max-w-md gap-2">
        <Input
          id={id}
          autoComplete="off"
          list={options.length > MOST_SHOWN ? `${id}-list` : undefined}
          placeholder="Type, then look it up in the page's list"
          maxLength={200}
          value={text}
          onChange={(event) => onChange(event.target.value || null)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            void find();
          }}
        />
        <Button
          className="h-10 max-md:h-11"
          disabled={finding || !text.trim()}
          onClick={() => void find()}
        >
          <Search /> {finding ? "Looking…" : "Look up"}
        </Button>
      </div>
      {options.length > MOST_SHOWN ? (
        <datalist id={`${id}-list`}>
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </datalist>
      ) : (
        options.length > 0 && (
          <div
            className="flex flex-wrap gap-1.5"
            role="group"
            aria-label={`Options: ${field.label}`}
          >
            {options.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={option === text}
                onClick={() => onChange(option)}
                className={cx(
                  "min-h-8 rounded-lg border px-2.5 py-1 text-left text-13 text-soft hover:text-ink max-md:min-h-11",
                  option === text && "border-accent bg-accent-wash text-accent-ink",
                )}
              >
                {option}
              </button>
            ))}
          </div>
        )
      )}
      {found?.length === 0 && !finding && (
        <p role="status" className="text-13 text-warn">
          The page offers nothing for this. Try fewer letters, or another way to write it.
        </p>
      )}
    </div>
  );
}

function Question({
  field,
  value,
  edited,
  cvs,
  onChange,
  draft,
  writing,
  onRedraft,
  onFind,
}: {
  field: FillField;
  value: FillValue;
  edited: boolean;
  cvs: Cv[];
  onChange: (value: FillValue) => void;
  draft: Redraft | undefined;
  writing: boolean;
  /** Resolves to whether an answer came back. */
  onRedraft: ((note: string, invent: boolean) => Promise<boolean>) | undefined;
  /** What the page's own list offers for a text. */
  onFind: (text: string) => Promise<string[]>;
}) {
  const id = useId();
  const [note, setNote] = useState("");
  const written = draft !== undefined && draft.value !== null && draft.value === value;
  const text = typeof value === "string" ? value : "";
  const grow = useAutoGrow(text);
  const problem = edited || !field.problem ? fillProblem(field, value) : field.problem;
  const from = written
    ? draft.invented
      ? "invented"
      : "redraft"
    : edited
      ? isEmpty(value, field.type)
        ? null
        : "you"
      : field.from;
  const chosen = Array.isArray(value) ? value : [];
  const pick = (options: { value: string; label: string }[], label = "Choose") => (
    <Select
      id={id}
      label={field.label}
      className="max-w-md"
      value={text || NONE}
      onChange={(next) => onChange(next === NONE ? null : next)}
      options={[{ value: NONE, label }, ...options]}
    />
  );
  const warning = written ? draft.warning : edited ? null : field.warning;
  const mayInvent = canInvent(field);
  const isText = canRedraft(field);
  const ask = async (invent: boolean) => {
    if (!writing && onRedraft && (await onRedraft(note, invent))) setNote("");
  };
  const editor = () => {
    if (field.search)
      return <Finder id={id} field={field} text={text} onChange={onChange} onFind={onFind} />;
    switch (field.type) {
      case "password":
        return <p className="text-13 text-soft">Type it in Herald's window. It stays there.</p>;
      case "file":
        return pick(
          cvs.map((cv) => ({ value: cv.id, label: cv.name })),
          "No file",
        );
      case "check":
        return (
          <label className="flex min-h-8 items-center gap-2.5 max-md:min-h-11">
            <input
              id={id}
              type="checkbox"
              className="size-4 accent-(--accent)"
              checked={value === "yes"}
              onChange={(event) => onChange(event.target.checked ? "yes" : "no")}
            />
            Tick this box
          </label>
        );
      case "many":
        return (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={field.label}>
            {field.options.map((option) => {
              const on = chosen.includes(option);
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    onChange(on ? chosen.filter((other) => other !== option) : [...chosen, option])
                  }
                  className={cx(
                    "min-h-8 rounded-lg border px-2.5 py-1 text-left text-13 text-soft hover:text-ink max-md:min-h-11",
                    on && "border-accent bg-accent-wash text-accent-ink",
                  )}
                >
                  {option}
                </button>
              );
            })}
          </div>
        );
      case "choice":
        if (field.options.length > 60)
          return (
            <>
              <Input
                id={id}
                className="max-w-md"
                list={`${id}-list`}
                placeholder={`Search ${field.options.length} options`}
                value={text}
                onChange={(event) => onChange(event.target.value || null)}
              />
              <datalist id={`${id}-list`}>
                {[...new Set(field.options)].map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </datalist>
            </>
          );
        if (field.options.length)
          return pick([...new Set(field.options)].map((option) => ({ value: option, label: option }))); // prettier-ignore
        return (
          <Input
            id={id}
            className="max-w-md"
            placeholder="Herald looks for this in the page's list"
            value={text}
            onChange={(event) => onChange(event.target.value || null)}
          />
        );
      case "long":
        return (
          <Textarea
            id={id}
            ref={grow}
            className="min-h-20 resize-none leading-relaxed"
            readOnly={writing}
            value={text}
            onChange={(event) => onChange(event.target.value || null)}
          />
        );
      default:
        return (
          <Input
            id={id}
            type={field.type === "date" ? "date" : "text"}
            inputMode={field.type === "number" ? "decimal" : undefined}
            className={field.type === "number" || field.type === "date" ? "w-44" : "max-w-md"}
            autoComplete="off"
            value={text}
            onChange={(event) => onChange(event.target.value || null)}
          />
        );
    }
  };
  return (
    <li className="py-4">
      <div className="flex items-start gap-3">
        <label htmlFor={id} className="min-w-0 flex-1 font-medium">
          {field.label}
          {!field.required && <span className="font-normal text-faint"> (optional)</span>}
        </label>
        {problem && <Pill tone="warn">{problem}</Pill>}
        {from === "invented" && <Pill tone="warn">Made up</Pill>}
      </div>
      {field.hint && <p className="mt-1 text-13 text-soft">{field.hint}</p>}
      <div className="mt-2">{editor()}</div>
      <div className="mt-1.5 flex justify-between gap-4 text-13 text-faint">
        <span className="min-w-0">
          {from
            ? FROM[from]
            : field.personal && isEmpty(value, field.type)
              ? "Herald does not answer this one for you"
              : ""}
          {written
            ? draft.why && `: ${draft.why}`
            : !edited && field.basis && `${from ? ": " : ""}${field.basis}`}
        </span>
        {field.limit && text && (
          <span className={cx("tab shrink-0", text.length > field.limit && "text-bad")}>
            {text.length} of {field.limit}
          </span>
        )}
      </div>
      {warning && <p className="mt-1 text-13 text-warn">{warning}.</p>}
      {onRedraft && (isText || isEmpty(value, field.type)) && (
        <form
          className="mt-2 flex flex-wrap items-center gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            await ask(!isText);
          }}
        >
          <Input
            aria-label={`What to tell Claude about: ${field.label}`}
            className="h-8 min-w-48 flex-1 text-13"
            maxLength={1000}
            placeholder={
              isEmpty(value)
                ? "Tell Claude what to say"
                : "What to change, if anything: shorter, mention…"
            }
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          {isText && (
            <Button type="submit" size="sm" disabled={writing}>
              <RefreshCw className={cx(writing && "animate-spin")} />
              {writing ? "Writing…" : isEmpty(value) ? "Write it" : "Redraft"}
            </Button>
          )}
          {mayInvent && (
            <Button
              type={isText ? "button" : "submit"}
              size="sm"
              variant="ghost"
              disabled={writing}
              onClick={isText ? () => void ask(true) : undefined}
            >
              <Sparkles /> {writing && !isText ? "Thinking…" : "Make it up"}
            </Button>
          )}
          {draft && draft.value === null && !writing && (
            <p role="status" className="w-full text-13 text-warn">
              Claude needs a few words from you. {draft.why}
            </p>
          )}
        </form>
      )}
    </li>
  );
}
