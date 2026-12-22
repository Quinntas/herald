import { Clock, ExternalLink, RefreshCw, Send } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { isPersonal } from "@core/fill.ts";
import {
  answered,
  answerProblems,
  EMPTY_ANSWER,
  formProblem,
  TEXT_LIMIT,
  wantsExperience,
} from "@core/form.ts";
import type { FormAnswer, FormQuestion, Job, StriderForm } from "@core/types.ts";
import { act } from "../lib/data.ts";
import { flushAll, useAutoGrow, useDraft, useNow } from "../lib/hooks.ts";
import { dateTime, when } from "../ui/bits.tsx";
import { Flags, Saved } from "../ui/feed.tsx";
import { Button, cx, Input, Pill, Segmented, Textarea } from "../ui/kit.tsx";
import { WorkProgress } from "../ui/progress.tsx";
import { useWriter, WRITE_HINT } from "../ui/write.tsx";

type Answer = Pick<FormAnswer, "value" | "experiences">;

/** The form behind a Strider invitation: Herald's answers, what is left to you, and the approval. */
export function StriderFormEditor({
  job,
  form,
  busy,
  onRedraft,
  onApprove,
}: {
  job: Job;
  form: StriderForm;
  busy: string | null;
  onRedraft: () => void;
  onApprove: (seen: { questions: string[]; answers: Answer[] }) => void;
}) {
  const now = useNow();
  const locked = !["new", "drafted", "failed"].includes(job.status);
  // Only what you touched is saved, so an answer Claude is writing meanwhile stays.
  const touched = useRef(new Set<number>());
  const server = form.questions.map((_, index): Answer => {
    const { value, experiences } = form.answers[index] ?? EMPTY_ANSWER;
    return { value, experiences };
  });
  const draft = useDraft(`${job.id}:form`, server, async (next) => {
    const sending = [...touched.current];
    touched.current.clear();
    const ok = await act("job/strider/update", {
      id: job.id,
      changes: sending.flatMap((index) => {
        const question = form.questions[index];
        const answer = next[index];
        return question && answer ? [{ index, question: question.title, ...answer }] : [];
      }),
    });
    if (!ok) for (const index of sending) touched.current.add(index);
    return ok;
  });
  const answers = form.questions.map((_, index) => draft.value[index] ?? EMPTY_ANSWER);
  // Two answers can arrive before the page is drawn again.
  const live = useRef(answers);
  useLayoutEffect(() => {
    live.current = answers;
  });
  const shown = { ...form, answers: answers.map((answer) => ({ ...EMPTY_ANSWER, ...answer })) };
  const problems = answerProblems(shown);
  const problem = formProblem(shown, now);
  const change = (index: number, patch: Partial<Answer>) => {
    touched.current.add(index);
    live.current = live.current.map((answer, at) =>
      at === index ? { ...answer, ...patch } : answer,
    );
    draft.set(live.current);
  };
  const [writing, setWriting] = useState(0);
  const left = form.deadline === null ? null : form.deadline - now;

  return (
    <div className="space-y-4">
      {(job.status === "sent" || job.status === "applied") && job.sentAt && (
        <p className="text-13 text-good">Answered {when(job.sentAt, now)}</p>
      )}
      {job.status === "failed" && job.error && (
        <div className="rounded-xl bg-bad-wash px-3.5 py-2.5 text-13 text-bad">
          Not sent: {job.error}
        </div>
      )}
      {form.blocked && job.status !== "sent" && job.status !== "applied" && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-warn-wash px-3.5 py-2.5 text-13">
          <span className="min-w-0 flex-1">{form.blocked}</span>
          <Button size="sm" onClick={() => window.open(job.url, "_blank", "noopener")}>
            <ExternalLink /> Open on Strider
          </Button>
        </div>
      )}
      {!locked && form.deadline !== null && left !== null && left > 0 && (
        <p
          className={cx(
            "flex items-center gap-1.5 text-13",
            left < 12 * 3_600_000 ? "font-medium text-warn" : "text-soft",
          )}
        >
          <Clock className="size-3.5" /> Closes {when(form.deadline, now)},{" "}
          {dateTime(form.deadline)}
        </p>
      )}
      {form.note && !locked && <p className="text-13 text-soft">{form.note}</p>}
      {busy === "form" && (
        <WorkProgress title="Filling in the form" step="Reading your CV" usual={45_000} />
      )}

      {!locked && form.questions.some(canWrite) && (
        <p className="text-13 text-soft">{WRITE_HINT}</p>
      )}
      <ol className="divide-y border-y">
        {form.questions.map((question, index) => (
          <Question
            key={`${index}:${question.title}`}
            jobId={job.id}
            number={index + 1}
            question={question}
            answer={answers[index] ?? EMPTY_ANSWER}
            stored={form.answers[index] ?? EMPTY_ANSWER}
            problem={problems[index] ?? null}
            experiences={form.experiences}
            locked={locked}
            onChange={(patch) => change(index, patch)}
            onBlur={() => void draft.flush()}
            onWriting={(more) => setWriting((count) => count + more)}
          />
        ))}
      </ol>

      {job.flags.length > 0 && !locked && <Flags flags={job.flags} />}
      {!locked && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            variant="primary"
            disabled={busy !== null || writing > 0 || problem !== null}
            onClick={async () => {
              await flushAll();
              onApprove({ questions: form.questions.map((question) => question.title), answers });
            }}
          >
            <Send /> {busy === "approve" ? "Sending…" : "Approve and send to Strider"}
          </Button>
          <Button disabled={busy !== null} onClick={onRedraft}>
            <RefreshCw className={cx(busy === "form" && "animate-spin")} />{" "}
            {form.answers.some(answered) ? "Redraft" : "Draft answers"}
          </Button>
          <span className="ml-auto">
            <Saved state={draft.state} />
          </span>
          <p className="w-full text-13 text-faint">
            {form.blocked
              ? "It can be sent once that is done and Herald has checked Strider again."
              : (problem ??
                "Herald sends exactly these answers, as you. Your own answers are kept for the next form.")}
          </p>
        </div>
      )}
    </div>
  );
}

const FROM: Record<NonNullable<FormAnswer["from"]>, string> = {
  cv: "From your CV",
  saved: "You answered this before",
  you: "Your answer",
  written: "Herald wrote this for you",
};

/** What is personal is not for Claude. */
const canWrite = ({ type, title, description }: FormQuestion) =>
  Boolean(TEXT_LIMIT[type]) && !isPersonal({ label: title, type: "text", hint: description });

function Question({
  jobId,
  number,
  question,
  answer,
  stored,
  problem,
  experiences,
  locked,
  onChange,
  onBlur,
  onWriting,
}: {
  jobId: string;
  number: number;
  question: FormQuestion;
  answer: Answer;
  stored: FormAnswer;
  problem: string | null;
  experiences: StriderForm["experiences"];
  locked: boolean;
  onChange: (patch: Partial<Answer>) => void;
  onBlur: () => void;
  onWriting: (change: 1 | -1) => void;
}) {
  const { value } = answer;
  const id = `strider-question-${number}`;
  const edited = value !== stored.value;
  const writer = useWriter({
    value: typeof value === "string" ? value : "",
    path: "job/strider/write",
    body: { id: jobId, index: number - 1, question: question.title },
    onText: (text) => onChange({ value: text }),
    onBusy: onWriting,
  });
  const yours = answered(answer) ? (writer.wrote ? "written" : "you") : null;
  const from = edited ? yours : stored.from;
  const limit = TEXT_LIMIT[question.type];
  const grow = useAutoGrow(typeof value === "string" ? value : "");
  return (
    <li className="py-4">
      <div className="flex items-start gap-3">
        <label htmlFor={id} className="min-w-0 flex-1 font-medium whitespace-pre-line">
          {number}. {question.title}
          {!question.required && <span className="font-normal text-faint"> (optional)</span>}
        </label>
        {problem && !locked && <Pill tone="warn">{problem}</Pill>}
      </div>
      {question.description && (
        <p className="mt-1 text-13 whitespace-pre-line text-soft">{question.description}</p>
      )}
      <div className="mt-2.5">
        {question.type === "boolean" ? (
          <Segmented
            label={question.title}
            value={typeof value === "string" ? value : ""}
            onChange={(next) => !locked && onChange({ value: next })}
            options={[
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" },
            ]}
          />
        ) : question.type === "numeric" ? (
          <Input
            id={id}
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            className="w-32"
            readOnly={locked}
            value={value ?? ""}
            onChange={(event) => {
              const next = event.target.valueAsNumber;
              onChange({ value: Number.isFinite(next) ? next : null });
            }}
            onBlur={onBlur}
          />
        ) : (
          <Textarea
            id={id}
            ref={grow}
            className={cx(
              "resize-none leading-relaxed",
              question.type === "long_text" ? "min-h-24" : "min-h-11",
            )}
            readOnly={locked || writer.busy}
            value={value ?? ""}
            aria-invalid={Boolean(problem)}
            onChange={(event) => onChange({ value: event.target.value })}
            onBlur={onBlur}
          />
        )}
      </div>
      {!locked && writer.note}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 text-13 text-faint">
        <span className="min-w-0">
          {from ? FROM[from] : ""}
          {!edited && !writer.note && stored.basis && `${from ? ": " : ""}${stored.basis}`}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2">
          {limit && typeof value === "string" && value !== "" && (
            <span className={cx("tab", value.length > limit && "text-bad")}>
              {value.length} of {limit}
            </span>
          )}
          {!locked && canWrite(question) && writer.button}
        </span>
      </div>
      {wantsExperience(question, answer) && (
        <fieldset className="mt-3" disabled={locked}>
          <legend className="mb-1.5 text-13 text-soft">
            The jobs in your Strider profile this is about
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {experiences.map((item) => {
              const on = answer.experiences.includes(item.id);
              if (locked && !on) return null;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    onChange({
                      experiences: on
                        ? answer.experiences.filter((other) => other !== item.id)
                        : [...answer.experiences, item.id],
                    })
                  }
                  className={cx(
                    "min-h-8 rounded-lg border px-2.5 py-1 text-left text-13 text-soft hover:text-ink max-md:min-h-11",
                    on && "border-accent bg-accent-wash text-accent-ink",
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
    </li>
  );
}
