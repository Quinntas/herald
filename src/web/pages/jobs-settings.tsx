import { FileText, Plus, Search, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { booleanProblem } from "@core/boolean.ts";
import { SOURCE_LABEL, TALENT, type Cv, type Settings, type Snapshot } from "@core/types.ts";
import { act, api, report, useSnapshot } from "../lib/data.ts";
import { combined } from "../lib/hooks.ts";
import { href, Link } from "../lib/router.tsx";
import { days, Section, Toggle, useSettings } from "../ui/config.tsx";
import {
  Button,
  Field,
  Input,
  Pill,
  Segmented,
  Select,
  Slider,
  Switch,
  TagInput,
} from "../ui/kit.tsx";

const EVERY = [6, 12, 24, 48, 72, 168].map((hours) => ({
  value: String(hours),
  label: hours < 24 ? `${hours} hours` : hours === 168 ? "Week" : days(hours / 24),
}));

export function JobSettings() {
  const snapshot = useSnapshot();
  const jobs = useSettings("jobs");
  const cadence = useSettings("cadence");
  const { value, patch } = jobs;
  return (
    <div className="max-w-3xl space-y-6">
      <Section title="When and how far back" state={combined(jobs.state, cadence.state)}>
        <div className="grid items-start gap-6 sm:grid-cols-2">
          <Field label="Scan every">
            {(id) => (
              <Select
                id={id}
                value={String(cadence.value.jobsHours)}
                onChange={(hours) => cadence.patch({ jobsHours: Number(hours) })}
                options={EVERY}
              />
            )}
          </Field>
          <Slider
            label="Only postings from the last"
            value={value.maxAgeWeeks}
            min={1}
            max={12}
            step={1}
            format={(v) => `${v} ${v === 1 ? "week" : "weeks"}`}
            onChange={(maxAgeWeeks) => patch({ maxAgeWeeks })}
          />
          <Slider
            label="Time on LinkedIn per scan"
            value={value.linkedinMinutes}
            min={0}
            max={15}
            step={0.5}
            format={(v) => (v ? `${v} min` : "Skip LinkedIn")}
            onChange={(linkedinMinutes) => patch({ linkedinMinutes })}
            hint="At most. After the first scan Herald only reads what is new, and stops when there is no more. Much faster when its Firefox is signed in."
          />
        </div>
      </Section>

      <Section title="What to search for" state={jobs.state}>
        <div className="space-y-5">
          <Searches value={value.searches} onChange={(searches) => patch({ searches })} />
          <Field
            label="Searches for hiring posts"
            hint="Openings people announce on LinkedIn, in the words they would use. Three or four words find the most. Your own feed is read too. Needs Herald's Firefox signed in to LinkedIn."
          >
            {(id) => (
              <TagInput
                id={id}
                value={value.postSearches}
                onChange={(postSearches) => patch({ postSearches })}
                placeholder="e.g. vaga backend senior remoto"
              />
            )}
          </Field>
          <Field
            label="Roles, for the other boards"
            hint="Plain role names. Boards other than LinkedIn do not understand AND and OR."
          >
            {(id) => (
              <TagInput
                id={id}
                value={value.queries}
                onChange={(queries) => patch({ queries })}
                placeholder="e.g. Senior Backend Engineer"
              />
            )}
          </Field>
          <Field label="Places" hint="Used on LinkedIn. Leave empty for anywhere.">
            {(id) => (
              <TagInput
                id={id}
                value={value.locations}
                onChange={(locations) => patch({ locations })}
                placeholder="e.g. Brazil"
              />
            )}
          </Field>
          <Field label="Skip titles with">
            {(id) => (
              <TagInput
                id={id}
                value={value.exclude}
                onChange={(exclude) => patch({ exclude })}
                placeholder="e.g. clearance"
              />
            )}
          </Field>
          <Toggle
            label="Remote only"
            checked={value.remoteOnly}
            onChange={(remoteOnly) => patch({ remoteOnly })}
          />
        </div>
      </Section>

      <Section
        title="Startups and small companies"
        note="Two more steps in each scan. What they find is tagged in the list, with the equity and team size when the posting gives them."
        state={jobs.state}
      >
        <div className="space-y-5">
          <Toggle
            label="Startups looking for their first engineers"
            checked={value.startups}
            onChange={(startups) => patch({ startups })}
            hint="Founding engineer searches on LinkedIn, its posts and Himalayas, and Y Combinator's newest companies that are hiring."
          />
          <Toggle
            label="Small companies"
            checked={value.small}
            onChange={(small) => patch({ small })}
            hint="Small teams on LinkedIn and its posts, and Y Combinator companies of up to 50 people."
          />
          <TagJobs snapshot={snapshot} />
        </div>
      </Section>

      <Section title="Where to look" state={jobs.state}>
        <Sources
          names={(Object.keys(value.sources) as Source[]).filter((it) => !TALENTS.includes(it))}
          value={value.sources}
          onChange={(sources) => patch({ sources })}
        />
        {value.sources.yc && !snapshot.connections.yc.signedIn && (
          <p className="mt-3 text-2xs text-faint">
            YC startups reads a few companies a day.{" "}
            <Link to="/settings#connections" className="text-accent-ink hover:underline">
              Sign in to Y Combinator
            </Link>{" "}
            and each scan reads every open engineering job there.
          </p>
        )}
      </Section>

      <Section
        title="Talent networks"
        note="Turing's competitors, read as a step of their own in each scan. They vet you once, then place you in contract work, much of it writing and judging code for AI labs. Most want an account before you apply: sign in once in the window Fill in the form opens."
        state={jobs.state}
      >
        <Sources names={TALENTS} value={value.sources} onChange={(sources) => patch({ sources })} />
      </Section>

      <Section
        title="Applications"
        note={
          <>
            Emails, and LinkedIn messages for hiring posts. Written when a scan ends. Your phone,
            links and signature are in{" "}
            <Link to={href("/settings")} className="text-accent-ink hover:underline">
              Settings
            </Link>
            .
          </>
        }
        state={jobs.state}
      >
        <div className="grid items-start gap-6 sm:grid-cols-2">
          <Slider
            label="Write to the best"
            value={value.autoDraft}
            min={0}
            max={20}
            step={1}
            format={(v) => (v ? `${v} per scan` : "None")}
            onChange={(autoDraft) => patch({ autoDraft })}
          />
          <Slider
            label="Only for matches of at least"
            value={value.minScore}
            min={0}
            max={90}
            step={5}
            format={(v) => `${v} / 100`}
            onChange={(minScore) => patch({ minScore })}
          />
        </div>
        <div className="mt-6">
          <Toggle
            label="Update applications from Gmail"
            checked={value.readMail}
            onChange={(readMail) => patch({ readMail })}
            hint={
              snapshot.connections.google.canRead ? (
                "Every two hours, Herald looks for mail from the companies you applied to and Claude reads what it says. Nothing in your mailbox changes."
              ) : (
                <>
                  Herald cannot read your mail yet.{" "}
                  <Link to="/settings#connections" className="text-warn underline">
                    Reconnect Google in Settings
                  </Link>{" "}
                  and allow it.
                </>
              )
            }
          />
        </div>
      </Section>

      <StriderSettings snapshot={snapshot} />

      <Cvs snapshot={snapshot} />
    </div>
  );
}

type Source = keyof Settings["jobs"]["sources"];
const TALENTS: Source[] = [...TALENT];

function Sources({
  names,
  value,
  onChange,
}: {
  names: Source[];
  value: Settings["jobs"]["sources"];
  onChange: (next: Settings["jobs"]["sources"]) => void;
}) {
  return (
    <div className="grid gap-x-8 sm:grid-cols-2">
      {names.map((source) => (
        <div key={source} className="flex h-11 items-center justify-between gap-3 border-b">
          <span className="text-13">{SOURCE_LABEL[source]}</span>
          <Switch
            label={SOURCE_LABEL[source]}
            checked={value[source]}
            onChange={(on) => onChange({ ...value, [source]: on })}
          />
        </div>
      ))}
    </div>
  );
}

/** Jobs from before there were tags, or tagged from their words alone, read by Claude once. */
function TagJobs({ snapshot }: { snapshot: Snapshot }) {
  const left = snapshot.jobs.filter(
    (job) => job.tags?.by === "rules" && job.status !== "dismissed",
  ).length;
  const task = snapshot.tasks.tags;
  if (!left && !task.running) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-13 text-faint">
        {left} {left === 1 ? "job was" : "jobs were"} tagged from keywords alone. Claude can read
        them and find what those miss.
      </p>
      <Button size="sm" disabled={task.running} onClick={() => void act("run", { task: "tags" })}>
        {task.running ? "Reading…" : "Tag with Claude"}
      </Button>
    </div>
  );
}

const STRIDER_EVERY = [1, 2, 4, 6, 8, 12, 24];

function StriderSettings({ snapshot }: { snapshot: Snapshot }) {
  const { value, patch, state } = useSettings("strider");
  const { signedIn } = snapshot.connections.strider;
  return (
    <Section
      id="strider"
      title="Strider"
      note="Herald looks for invitations, fills in each form from your CV and emails you with the deadline. What the CV does not answer is left to you. A form is sent only after you approve it, and never with a required question open."
      state={state}
    >
      <div className="space-y-5">
        {!signedIn && (
          <p className="rounded-xl bg-warn-wash px-3.5 py-2.5 text-13">
            Not signed in, so nothing is checked.{" "}
            <Link to="/settings#connections" className="underline">
              Sign in under Settings
            </Link>
            .
          </p>
        )}
        <div className="max-w-xs">
          <Field label="Look for invitations every" hint="Invitations are often open for two days.">
            {(id) => (
              <Select
                id={id}
                value={String(value.everyHours)}
                onChange={(hours) => patch({ everyHours: Number(hours) })}
                options={STRIDER_EVERY.map((hours) => ({
                  value: String(hours),
                  label: hours === 1 ? "Hour" : `${hours} hours`,
                }))}
              />
            )}
          </Field>
        </div>
        <div>
          <div className="mb-1 text-13 font-medium">Your answers</div>
          <p className="mb-2 text-13 text-faint">
            {value.answers.length
              ? "Used again when a form asks the same thing. Remove one that is no longer true."
              : "What you answer yourself on a form is kept here and used the next time it is asked."}
          </p>
          {value.answers.length > 0 && (
            <ul className="divide-y rounded-xl border">
              {value.answers.map((item) => (
                <li key={item.question} className="flex items-start gap-3 px-3.5 py-2.5 text-13">
                  <span className="min-w-0 flex-1">
                    <span className="block text-soft">{item.question}</span>
                    <span className="line-clamp-3 font-medium">{item.value}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove the answer to ${item.question}`}
                    onClick={() =>
                      patch({ answers: value.answers.filter((other) => other !== item) })
                    }
                    className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-sunken hover:text-bad"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Section>
  );
}

/** LinkedIn searches, one per line, checked against LinkedIn's Boolean rules as you type. */
function Searches({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [adding, setAdding] = useState("");
  const update = (index: number, next: string) =>
    onChange(value.map((item, i) => (i === index ? next : item)));
  const add = () => {
    const clean = adding.trim();
    if (!clean || value.includes(clean)) return;
    onChange([...value, clean]);
    setAdding("");
  };
  const problem = booleanProblem(adding);
  return (
    <div>
      <div className="mb-1 text-13 font-medium">LinkedIn searches</div>
      <p className="mb-2 text-13 text-faint">
        Write <code className="font-mono">AND</code>, <code className="font-mono">OR</code> and{" "}
        <code className="font-mono">NOT</code> in capitals, “quotes” for a phrase, parentheses to
        group. No wildcards. Plain words are joined with AND.
      </p>
      {value.length > 0 && (
        <ul className="mb-2 divide-y rounded-xl border">
          {value.map((search, index) => {
            const issue = booleanProblem(search);
            return (
              <li key={index} className="px-3.5 py-2">
                <div className="flex items-center gap-3">
                  <Search className="size-4 shrink-0 text-faint" />
                  <input
                    aria-label={`Search ${index + 1}`}
                    value={search}
                    onChange={(e) => update(index, e.target.value)}
                    className="min-w-0 flex-1 bg-transparent font-mono text-[13px] outline-none"
                  />
                  <button
                    type="button"
                    aria-label="Remove search"
                    onClick={() => onChange(value.filter((_, i) => i !== index))}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-sunken hover:text-bad"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                {issue && <div className="mt-1 ml-7 text-2xs text-warn">{issue}</div>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          placeholder="senior AND (ai OR llm) NOT junior"
          className="font-mono text-[13px]"
          aria-invalid={Boolean(problem)}
        />
        <Button onClick={add} disabled={!adding.trim()}>
          <Plus /> Add
        </Button>
      </div>
      {problem && <div className="mt-1 text-2xs text-warn">{problem}</div>}
    </div>
  );
}

function Cvs({ snapshot }: { snapshot: Snapshot }) {
  const { cvs } = snapshot.settings;
  const file = useRef<HTMLInputElement>(null);
  const [lang, setLang] = useState<Cv["lang"]>("en");
  const [busy, setBusy] = useState<string | null>(null);
  const saveCvs = (next: Cv[]) => act("settings", { cvs: next });
  const upload = async (chosen: File | undefined) => {
    if (!chosen) return;
    setBusy("upload");
    try {
      await api(`cv/upload?name=${encodeURIComponent(chosen.name)}&lang=${lang}`, chosen);
    } catch (error) {
      report(error);
    }
    setBusy(null);
  };
  return (
    <Section
      id="cvs"
      title="CVs"
      note="Herald attaches the one in the posting's language. Word files can be turned into PDFs through your Drive."
    >
      {cvs.length > 0 && (
        <ul className="mb-3 divide-y rounded-xl border">
          {cvs.map((cv) => (
            <li key={cv.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
              <FileText className="size-4 shrink-0 text-faint" />
              <span className="min-w-0 flex-1 truncate">{cv.name}</span>
              <Pill>{cv.file.toLowerCase().endsWith(".pdf") ? "PDF" : "Word"}</Pill>
              <Segmented
                label="Language"
                value={cv.lang}
                onChange={(next) =>
                  void saveCvs(
                    cvs.map((item) => (item.id === cv.id ? { ...item, lang: next } : item)),
                  )
                }
                options={[
                  { value: "en", label: "EN" },
                  { value: "pt", label: "PT" },
                ]}
              />
              {!cv.file.toLowerCase().endsWith(".pdf") && snapshot.connections.google.connected && (
                <Button
                  size="sm"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy(cv.id);
                    await act("cv/convert", { id: cv.id }, "Converted to PDF");
                    setBusy(null);
                  }}
                >
                  {busy === cv.id ? "Converting…" : "Make PDF"}
                </Button>
              )}
              <button
                type="button"
                aria-label={`Remove ${cv.name}`}
                onClick={() => void saveCvs(cvs.filter((item) => item.id !== cv.id))}
                className="grid size-7 place-items-center rounded-md text-faint hover:bg-sunken hover:text-bad"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          label="Language of the new CV"
          value={lang}
          onChange={setLang}
          options={[
            { value: "en", label: "English" },
            { value: "pt", label: "Portuguese" },
          ]}
        />
        <Button disabled={busy !== null} onClick={() => file.current?.click()}>
          <Upload /> {busy === "upload" ? "Uploading…" : "Add a CV"}
        </Button>
        <input
          ref={file}
          type="file"
          hidden
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
    </Section>
  );
}
