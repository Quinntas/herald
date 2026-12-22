import {
  AppWindow,
  ArrowRight,
  Check,
  ClipboardCheck,
  MousePointerClick,
  Pencil,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { fillProblem, formAddress, isEmpty } from "@core/fill.ts";
import type { Cv, FillButton, FillField, FillSession, FillValue } from "@core/types.ts";
import { act, useSnapshot } from "../lib/data.ts";
import { useAutoGrow } from "../lib/hooks.ts";
import { href, navigate } from "../lib/router.tsx";
import { Button, cx, Dialog, Field, Input, Panel, Pill, Select, Textarea } from "../ui/kit.tsx";
import { WorkProgress } from "../ui/progress.tsx";
import { useWriter, WRITE_HINT } from "../ui/write.tsx";

/** Opens a form and shows it. The same for an address you paste and for a job's own button. */
export async function openForm(address: string, jobId: string | null) {
  if (await act("fill/start", { address, jobId })) navigate(href("/jobs", { tab: "fill" }));
}

/** An application form on any website, filled in with you: every step waits for your approval. */
export function FillForm() {
  const { filling } = useSnapshot();
  return filling ? <Session key={filling.id} session={filling} /> : <Start />;
}

function Start() {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const checked = address.trim() ? formAddress(address) : null;
  const problem = checked && "problem" in checked ? checked.problem : null;
  return (
    <Panel title="Fill in an application form">
      <form
        className="max-w-[640px]"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!checked || problem) return;
          setBusy(true);
          await openForm(address, null);
          setBusy(false);
        }}
      >
        <Field
          label="Address of the job or its form"
          hint={problem ?? "Any website. For a job in Herald, press “Fill in the form” on it."}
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
                Open
              </Button>
            </div>
          )}
        </Field>
        <ol className="mt-5 space-y-2 text-soft">
          {[
            "Herald opens the page in a window of its own and reads the form.",
            "You check the answers here. What your CV does not say is left to you.",
            "Once you approve, it types them in and shows you what the page holds.",
            "Next and Submit are pressed only when you press them here.",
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

/** What you typed and have not approved yet, so looking at another page does not lose it. */
const unsent = new Map<string, Record<string, FillValue>>();

function Session({ session }: { session: FillSession }) {
  const { settings } = useSnapshot();
  const look = `${session.id}:${session.step}`;
  const [seen, setSeen] = useState(look);
  const [edits, setEdits] = useState(() => unsent.get(look) ?? {});
  if (seen !== look) {
    setSeen(look);
    setEdits(unsent.get(look) ?? {});
  }
  const [sending, setSending] = useState<FillButton | null>(null);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(0);
  const working = session.phase === "working";
  const { step } = session;
  const change = (key: string, value: FillValue) => {
    // From the map: two answers can arrive before the page is drawn again.
    const next = { ...unsent.get(look), [key]: value };
    unsent.set(look, next);
    setEdits(next);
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
          {session.pressed.length > 0 && (
            <p className="mt-2 text-13 text-faint">Pressed so far: {session.pressed.join(", ")}</p>
          )}
        </Panel>

        {session.error && (
          <Notice tone="bad">
            {session.error}
            {session.closed && ". Close this and open the address again to start over"}
          </Notice>
        )}
        {session.yours && !session.closed && <Notice tone="warn">{session.yours}</Notice>}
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
            {session.fields.some(canWrite) && (
              <p className="mb-3 text-13 text-soft">{WRITE_HINT}</p>
            )}
            <ol className="divide-y border-y">
              {session.fields.map((field) => (
                <Question
                  key={field.key}
                  field={field}
                  value={values[field.key] ?? null}
                  edited={field.key in edits}
                  cvs={settings.cvs}
                  step={step}
                  onChange={(value) => change(field.key, value)}
                  onWriting={(more) => setWriting((count) => count + more)}
                />
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                disabled={busy || writing > 0 || wrong.length > 0}
                onClick={() => void send("answers", { step, values })}
              >
                <Check /> Approve and fill in
              </Button>
              <Button
                disabled={busy || writing > 0}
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
            <Panel title={sent ? "Sent" : "What next?"}>
              {!sent && (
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
                {session.pressed.length > 0 && (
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
  written: "Herald wrote this for you",
};
const NONE = "—";

/** Text to compose. Your name and links are known, and what is personal is not for Claude. */
const canWrite = ({ type, personal, from }: FillField) =>
  !personal && (type === "long" || (type === "text" && from !== "profile"));

function Question({
  field,
  value,
  edited,
  cvs,
  step,
  onChange,
  onWriting,
}: {
  field: FillField;
  value: FillValue;
  edited: boolean;
  cvs: Cv[];
  step: number;
  onChange: (value: FillValue) => void;
  onWriting: (change: 1 | -1) => void;
}) {
  const id = useId();
  const text = typeof value === "string" ? value : "";
  const grow = useAutoGrow(text);
  const problem = edited || !field.problem ? fillProblem(field, value) : field.problem;
  const writer = useWriter({
    value: text,
    path: "fill/write",
    body: { step, key: field.key },
    onText: onChange,
    onBusy: onWriting,
  });
  const yours = isEmpty(value, field.type) ? null : writer.wrote ? "written" : "you";
  const from = edited ? yours : field.from;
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
  const editor = () => {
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
            placeholder="Herald searches the page's list for this"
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
            readOnly={writer.busy}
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
            readOnly={writer.busy}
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
      </div>
      {field.hint && <p className="mt-1 text-13 text-soft">{field.hint}</p>}
      <div className="mt-2">{editor()}</div>
      {writer.note}
      <div className="mt-1.5 flex items-center justify-between gap-4 text-13 text-faint">
        <span className="min-w-0">
          {from
            ? FROM[from]
            : field.personal && isEmpty(value, field.type)
              ? "Herald does not answer this one for you"
              : ""}
          {!edited && !writer.note && field.basis && `${from ? ": " : ""}${field.basis}`}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {field.limit && text && (
            <span className={cx("tab", text.length > field.limit && "text-bad")}>
              {text.length} of {field.limit}
            </span>
          )}
          {canWrite(field) && writer.button}
        </span>
      </div>
    </li>
  );
}
