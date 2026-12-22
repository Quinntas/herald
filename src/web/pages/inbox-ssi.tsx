import { ChevronDown, RefreshCw, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import {
  estimateSsi,
  PILLAR_NAMES,
  PILLARS,
  type Pillar,
  type PillarName,
  type SsiHabits,
  type SsiState,
} from "@core/ssi.ts";
import type { Snapshot } from "@core/types.ts";
import { act } from "../lib/data.ts";
import { Link } from "../lib/router.tsx";
import { when } from "../ui/bits.tsx";
import { Button, cx, Dialog, Field, Input, Panel, Select } from "../ui/kit.tsx";
import { TaskProgress } from "../ui/progress.tsx";

const HELP = "https://www.linkedin.com/help/sales-navigator/answer/a105145";
const points = (value: number) => value.toFixed(1).replace(/\.0$/, "");

function PillarRow({ pillar, anchored }: { pillar: Pillar; anchored: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-2.5">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${PILLARS[pillar.name]}: ${points(pillar.points)} of 25`}
        onClick={() => setOpen(!open)}
        className="group block w-full text-left"
      >
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-13 group-hover:underline">
            {PILLARS[pillar.name]}
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            <span className="tab text-13 font-medium">{points(pillar.points)}</span>
            <span className="text-2xs text-faint">of 25</span>
            <ChevronDown className={cx("size-3.5 text-faint", open && "rotate-180")} />
          </span>
        </span>
        <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-sunken">
          <span
            className="block h-full rounded-full bg-accent"
            style={{ width: `${(pillar.points / 25) * 100}%` }}
          />
        </span>
      </button>
      {open && (
        <>
          <ul className="mt-3 space-y-2">
            {pillar.signals.map((signal) => (
              <li key={signal.label} className="flex items-baseline justify-between gap-3 text-13">
                <span className="min-w-0">
                  <span className="block">{signal.label}</span>
                  <span
                    className={cx("block text-2xs", signal.unknown ? "text-warn" : "text-faint")}
                  >
                    {signal.detail}
                  </span>
                </span>
                <span className="tab shrink-0 text-soft">
                  {points(signal.points)} of {signal.max}
                </span>
              </li>
            ))}
          </ul>
          {anchored && (
            <p className="mt-2 text-2xs text-faint">
              The total above also counts the real score you typed in, so it differs from the sum.
            </p>
          )}
        </>
      )}
    </li>
  );
}

/** The score LinkedIn hides from free accounts, worked out from what it says it is made of. */
export function SsiPanel({ snapshot, now }: { snapshot: Snapshot; now: number }) {
  const [editing, setEditing] = useState(false);
  const { ssi, posts, engagements, settings, tasks, connections, people } = snapshot;
  const estimate = estimateSsi({
    state: ssi,
    profile: settings.profile,
    posts,
    engagements,
    ticks: people.ticks,
    now,
  });
  return (
    <Panel title="SSI score" aside="Herald's estimate">
      <div className="flex items-baseline gap-3">
        <span className="tab text-4xl font-medium tracking-tight">{estimate.total}</span>
        <span className="text-13 text-soft">
          probably {estimate.low} to {estimate.high}, of 100
        </span>
      </div>
      <ul className="mt-3 divide-y border-y">
        {estimate.pillars.map((pillar) => (
          <PillarRow key={pillar.name} pillar={pillar} anchored={estimate.anchored} />
        ))}
      </ul>
      <TaskProgress name="ssi" className="mt-4 mb-0" />
      <div className="mt-4 flex flex-wrap gap-2">
        {connections.browser.signedIn && (
          <Button
            size="sm"
            disabled={tasks.ssi.running}
            onClick={() => void act("run", { task: "ssi" })}
          >
            <RefreshCw /> {ssi.reading ? "Read again" : "Read my LinkedIn"}
          </Button>
        )}
        <Button size="sm" onClick={() => setEditing(true)}>
          <SlidersHorizontal /> Improve it
        </Button>
      </div>
      <p className="mt-3 text-2xs text-faint">
        {ssi.reading ? (
          `Your LinkedIn pages were read ${when(ssi.reading.at, now)}. ${connections.browser.signedIn ? "Herald reads them every week." : "Sign in to LinkedIn in Settings to read them again."}`
        ) : connections.browser.signedIn ? (
          "Not read yet, so most of this is typical values. Reading opens only your own pages, then repeats every week."
        ) : (
          <>
            Most of this is typical values.{" "}
            <Link to="/settings#connections" className="underline">
              Sign in to LinkedIn in Herald's Firefox
            </Link>{" "}
            to read your own.
          </>
        )}
      </p>
      {editing && <Improve ssi={ssi} onClose={() => setEditing(false)} />}
    </Panel>
  );
}

/** Each choice stands for the middle of its range. */
const QUESTIONS: { key: keyof SsiHabits; label: string; options: [number, string][] }[] = [
  {
    key: "activeDays",
    label: "Days a week you open LinkedIn",
    options: [
      [1, "1 or less"],
      [2.5, "2 or 3"],
      [4.5, "4 or 5"],
      [7, "Every day"],
    ],
  },
  {
    key: "searches",
    label: "People you search for a week",
    options: [
      [0, "None"],
      [2, "1 to 3"],
      [6, "4 to 10"],
      [20, "More than 10"],
    ],
  },
  {
    key: "profileViews",
    label: "Profiles you open a week",
    options: [
      [0, "None"],
      [3, "1 to 5"],
      [12, "6 to 20"],
      [35, "More than 20"],
    ],
  },
  {
    key: "messages",
    label: "Messages you send a week",
    options: [
      [0, "None"],
      [3, "1 to 5"],
      [12, "6 to 20"],
      [35, "More than 20"],
    ],
  },
  {
    key: "replyRate",
    label: "Messages that get an answer",
    options: [
      [15, "Few"],
      [50, "About half"],
      [85, "Most"],
    ],
  },
  {
    key: "groups",
    label: "Groups you are in",
    options: [
      [0, "None"],
      [2, "1 to 3"],
      [7, "4 to 10"],
      [15, "More than 10"],
    ],
  },
  {
    key: "endorsements",
    label: "Endorsements on your skills",
    options: [
      [0, "None"],
      [5, "1 to 10"],
      [25, "11 to 40"],
      [70, "More than 40"],
    ],
  },
];

const today = () => new Date().toLocaleDateString("en-CA");

function Improve({ ssi, onClose }: { ssi: SsiState; onClose: () => void }) {
  const [habits, setHabits] = useState(ssi.habits);
  const { real } = ssi;
  const [total, setTotal] = useState(real && !real.pillars ? String(real.total) : "");
  const [parts, setParts] = useState(
    () =>
      Object.fromEntries(
        PILLAR_NAMES.map((name) => [name, real?.pillars ? String(real.pillars[name]) : ""]),
      ) as Record<PillarName, string>,
  );
  const [date, setDate] = useState(
    real ? new Date(real.at).toLocaleDateString("en-CA") : "2026-09-01",
  );
  const [problem, setProblem] = useState<string | null>(null);

  const number = (text: string) => (text.trim() ? Number(text.replace(",", ".")) : null);
  async function save() {
    const values = PILLAR_NAMES.map((name) => number(parts[name]));
    const some = values.some((value) => value !== null);
    const all = values.every((value) => value !== null && value >= 0 && value <= 25);
    if (some && !all) return setProblem("Type all four parts, each from 0 to 25, or none of them.");
    const sum = all
      ? values.reduce<number>((left, value) => left + (value ?? 0), 0)
      : number(total);
    if (sum !== null && !(sum >= 0 && sum <= 100))
      return setProblem("The total goes from 0 to 100.");
    const at = Date.parse(`${date}T12:00`);
    if (sum !== null && (Number.isNaN(at) || date > today()))
      return setProblem("Say when you saw that score.");
    const saved = await act(
      "ssi",
      {
        habits,
        real:
          sum === null
            ? null
            : {
                at,
                total: sum,
                pillars: all
                  ? Object.fromEntries(PILLAR_NAMES.map((name, index) => [name, values[index]]))
                  : null,
              },
      },
      "Estimate updated",
    );
    if (saved) onClose();
  }

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Improve the estimate"
      note="Everything here is optional. The more you fill in, the narrower the range."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <h3 className="font-medium">A real score you once saw</h3>
      <p className="mt-0.5 mb-3 text-13 text-soft">
        This helps most. An old screenshot is fine. The four parts are better than the total alone.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {PILLAR_NAMES.map((name) => (
          <Field key={name} label={PILLARS[name]}>
            {(id) => (
              <Input
                id={id}
                inputMode="decimal"
                placeholder="0 to 25"
                value={parts[name]}
                onChange={(event) => setParts({ ...parts, [name]: event.target.value })}
              />
            )}
          </Field>
        ))}
        <Field label="Or only the total">
          {(id) => (
            <Input
              id={id}
              inputMode="decimal"
              placeholder="0 to 100"
              disabled={PILLAR_NAMES.some((name) => parts[name].trim())}
              value={total}
              onChange={(event) => setTotal(event.target.value)}
            />
          )}
        </Field>
        <Field label="When you saw it">
          {(id) => (
            <Input
              id={id}
              type="date"
              max={today()}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          )}
        </Field>
      </div>

      <h3 className="mt-6 font-medium">What Herald cannot read</h3>
      <p className="mt-0.5 mb-3 text-13 text-soft">
        In the last three months, roughly, with what you did from the People list. Herald keeps your
        answer until what you ticked there is more, and never adds the two.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {QUESTIONS.map(({ key, label, options }) => (
          <Field key={key} label={label}>
            {(id) => (
              <Select
                id={id}
                value={String(habits[key] ?? "") || "unsure"}
                options={[
                  { value: "unsure", label: "Not sure" },
                  ...options.map(([value, text]) => ({ value: String(value), label: text })),
                ]}
                onChange={(value) =>
                  setHabits({ ...habits, [key]: value === "unsure" ? null : Number(value) })
                }
              />
            )}
          </Field>
        ))}
      </div>
      {problem && (
        <p role="alert" className="mt-4 text-13 text-bad">
          {problem}
        </p>
      )}
      <p className="mt-6 text-13 text-faint">
        LinkedIn{" "}
        <a href={HELP} target="_blank" rel="noreferrer" className="underline">
          lists what feeds the score
        </a>{" "}
        but not how much each thing weighs. Those weights are Herald's, so treat the number as a
        guide.
      </p>
    </Dialog>
  );
}
