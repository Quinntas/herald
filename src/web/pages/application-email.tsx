import { RefreshCw, Send, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import type { ApplicationEmail, Job, Snapshot } from "@core/types.ts";
import { recipientProblem } from "@core/mailbox.ts";
import { act, api } from "../lib/data.ts";
import { flushAll, useAutoGrow, useDraft } from "../lib/hooks.ts";
import { Link } from "../lib/router.tsx";
import { when } from "../ui/bits.tsx";
import { Flags, Saved } from "../ui/feed.tsx";
import { Button, cx, Field, Input, Select, Textarea } from "../ui/kit.tsx";
import { WorkProgress } from "../ui/progress.tsx";

/** The whole posting, which the list leaves out. Null until it is here. */
export function useDescription(job: Pick<Job, "id" | "excerpt">) {
  const [description, setDescription] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api<{ description: string }>(`job?id=${encodeURIComponent(job.id)}`)
      .then((data) => live && setDescription(data.description))
      .catch(() => live && setDescription(job.excerpt));
    return () => {
      live = false;
    };
  }, [job.id, job.excerpt]);
  return description;
}

/** One action at a time, by name, so its button can say it is at it. */
export function useRun() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (label: string, path: string, body: object, done?: string) => {
    setBusy(label);
    await act(path, body, done);
    setBusy(null);
  };
  return { busy, setBusy, run };
}

/** The application email of a job: written, checked and sent from here. */
export function EmailPanel({
  job,
  posting,
  snapshot,
  busy,
  run,
}: {
  job: Job;
  posting: string;
  snapshot: Snapshot;
  busy: string | null;
  run: ReturnType<typeof useRun>["run"];
}) {
  return (
    <>
      {job.status === "sent" && job.sentAt && (
        <p className="mb-3 text-13 text-good">Sent {when(job.sentAt)}</p>
      )}
      {job.status === "failed" && job.error && (
        <div className="mb-4 rounded-xl bg-bad-wash px-3.5 py-2.5 text-13 text-bad">
          Not sent: {job.error}
        </div>
      )}
      {busy === "draft" && (
        <div className="mb-4">
          <WorkProgress
            title="Writing the email"
            step="Matching the posting to your CV"
            usual={25_000}
          />
        </div>
      )}
      {job.email ? (
        <Composer
          job={job}
          posting={posting}
          email={job.email}
          snapshot={snapshot}
          busy={busy}
          onRedraft={() =>
            void run("draft", "job/draft", { id: job.id, only: "email" }, "New draft ready")
          }
          onSend={() => void run("send", "job/approve", { id: job.id }, "Sending…")}
        />
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p className="max-w-[60ch] text-soft">
            Applications go to {job.emails.join(" or ")}. Herald writes one for this posting from
            your CV and attaches it.
          </p>
          <Button
            variant="primary"
            disabled={busy !== null}
            onClick={() =>
              void run("draft", "job/draft", { id: job.id, only: "email" }, "Draft ready")
            }
          >
            <Sparkles /> {busy === "draft" ? "Writing…" : "Write the email"}
          </Button>
        </div>
      )}
    </>
  );
}

function Composer({
  job,
  posting,
  email,
  snapshot,
  busy,
  onRedraft,
  onSend,
}: {
  job: Job;
  posting: string;
  email: ApplicationEmail;
  snapshot: Snapshot;
  busy: string | null;
  onRedraft: () => void;
  onSend: () => void;
}) {
  const locked = job.status === "sent" || job.status === "sending" || job.status === "scheduled";
  const draft = useDraft(job.id, email, (next) => act("job/update", { id: job.id, email: next }));
  const grow = useAutoGrow(draft.value.body);
  const patch = (change: Partial<ApplicationEmail>) => draft.set({ ...draft.value, ...change });
  const cvs = snapshot.settings.cvs;
  const google = snapshot.connections.google;
  const problem = locked ? null : recipientProblem(draft.value.to, posting);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="To">
          {(id) => (
            <Input
              id={id}
              value={draft.value.to}
              aria-invalid={Boolean(problem)}
              readOnly={locked}
              onChange={(event) => patch({ to: event.target.value })}
            />
          )}
        </Field>
        <Field label="CV attached">
          {(id) => (
            <Select
              id={id}
              value={draft.value.cvId ?? "none"}
              onChange={(value) => patch({ cvId: value === "none" ? null : value })}
              options={[
                ...cvs.map((cv) => ({
                  value: cv.id,
                  label: `${cv.name} (${cv.lang.toUpperCase()})`,
                })),
                { value: "none", label: "No attachment" },
              ]}
            />
          )}
        </Field>
      </div>
      {problem && (
        <p role="alert" className="rounded-xl bg-bad-wash px-3.5 py-2.5 text-13 text-bad">
          {problem}.
        </p>
      )}
      <Field label="Subject">
        {(id) => (
          <Input
            id={id}
            value={draft.value.subject}
            readOnly={locked}
            onChange={(event) => patch({ subject: event.target.value })}
          />
        )}
      </Field>
      <Field label="Message">
        {(id) => (
          <Textarea
            id={id}
            ref={grow}
            value={draft.value.body}
            readOnly={locked}
            onChange={(event) => patch({ body: event.target.value })}
            onBlur={() => void draft.flush()}
            className="min-h-48 resize-none leading-relaxed"
          />
        )}
      </Field>
      {!locked && Boolean(email.asks?.length) && (
        <div className="rounded-xl bg-warn-wash px-3.5 py-2.5 text-13">
          <span className="font-medium text-warn">The posting also asks for: </span>
          {email.asks?.join(", ")}. Add it before you send.
        </div>
      )}
      <Flags flags={job.flags} />
      {!locked && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            variant="primary"
            disabled={busy !== null || !google.connected || problem !== null}
            onClick={async () => {
              await flushAll();
              onSend();
            }}
          >
            <Send /> {busy === "send" ? "Sending…" : `Send from ${google.email ?? "Gmail"}`}
          </Button>
          <Button disabled={busy !== null} onClick={onRedraft}>
            <RefreshCw className={cx(busy === "draft" && "animate-spin")} />{" "}
            {busy === "draft" ? "Writing…" : "Redraft"}
          </Button>
          <span className="ml-auto">
            <Saved state={draft.state} />
          </span>
          {!google.connected && (
            <p className="w-full text-13 text-warn">
              Connect Google in{" "}
              <Link to="/settings#connections" className="underline">
                Settings
              </Link>{" "}
              to send from your Gmail.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
