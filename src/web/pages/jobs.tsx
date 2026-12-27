import {
  ArrowLeft,
  Bell,
  BellRing,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ClipboardList,
  Copy,
  ExternalLink,
  Globe,
  Mail,
  MailSearch,
  MapPin,
  MessageSquareText,
  PencilLine,
  Radar,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { Command } from "cmdk";
import { Popover } from "radix-ui";
import { useState } from "react";
import {
  NOTE_MAX,
  REPLY_KINDS,
  REPLY_LABEL,
  SOURCE_LABEL,
  type Job,
  type JobMessage,
  type JobSource,
  type ReplyKind,
  type Snapshot,
} from "@core/types.ts";
import {
  applyWay,
  byLastReply,
  companiesOf,
  companyKey,
  companyName,
  compareJobs,
  isOngoing,
  kindOf,
  lastReply,
  SORTS,
  type ApplyWay,
  type CompanyCount,
  type JobSort,
} from "@core/openings.ts";
import { applyAddress, openingPage } from "@core/apply.ts";
import { siteLabel, siteOf, TAG_LABEL, tagsOf, tagText, type Tag } from "@core/tags.ts";
import { act, copyAndOpen, hideJob, useSnapshot } from "../lib/data.ts";
import { flushAll, useAutoGrow, useDraft } from "../lib/hooks.ts";
import { href, Link, navigate, setQuery, useLocation } from "../lib/router.tsx";
import { shortDate, when } from "../ui/bits.tsx";
import { Tabs } from "../ui/config.tsx";
import { Flags, JobStatusPill, Saved } from "../ui/feed.tsx";
import {
  Button,
  cx,
  Empty,
  Field,
  Input,
  Page,
  Panel,
  Pill,
  Segmented,
  Select,
  Textarea,
} from "../ui/kit.tsx";
import { TaskProgress, WorkProgress } from "../ui/progress.tsx";
import { EmailPanel, useDescription, useRun } from "./application-email.tsx";
import { FillForm, openForm } from "./fill-form.tsx";
import { ReminderForm, ReminderNotice, Replies } from "./job-followup.tsx";
import { JobSettings } from "./jobs-settings.tsx";
import { StriderFormEditor } from "./strider-form.tsx";

type View = "review" | "ongoing" | "applied";

/** Someone to write to: an address in the posting, or the person who posted it. */
const reachable = (job: Job) => job.emails.length > 0 || Boolean(job.poster);

const VIEWS: Record<View, (job: Job) => boolean> = {
  review: (job) => ["new", "drafted", "failed", "scheduled", "sending"].includes(job.status),
  ongoing: isOngoing,
  applied: (job) => job.status === "sent" || job.status === "applied",
};

/** "listing" takes in every site that lists jobs, so all but people's own posts on LinkedIn. */
type PostedOn = JobSource | "listing";
const postedOn = (job: Job, on: PostedOn) =>
  on === "listing" ? kindOf(job) === "listing" : siteOf(job) === on;
const TAGS = Object.keys(TAG_LABEL) as Tag[];
const WAYS: Record<ApplyWay, string> = {
  form: "Strider form",
  email: "Email",
  message: "Message",
  site: "Website",
};

/** As wide as its words, so the three share the row without cutting any of them short. */
const FILTER = "h-8 w-auto min-w-0 flex-auto gap-1 px-2 text-[13px] max-md:text-[13px]";

const CHIP = "inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-2xs font-medium whitespace-nowrap text-soft hover:text-ink max-md:h-9"; // prettier-ignore
const CHOSEN = "border-accent bg-accent-wash text-accent-ink";

/** How far down the list you were, for when you come back to it. */
let listTop = 0;
const backDown = (list: HTMLElement | null) => {
  if (list) list.scrollTop = listTop;
};

/** The value in the address when it is one the filter knows. */
const pick = <T extends string>(known: Record<T, unknown>, value: string | undefined) =>
  value !== undefined && Object.hasOwn(known, value) ? (value as T) : null;

/** The jobs to list, and how many each choice of a filter would show with the others as they are. */
function sift(
  jobs: Job[],
  wanted: {
    view: View;
    search: string;
    on: PostedOn | null;
    way: ApplyWay | null;
    company: string | null;
    tags: Tag[];
    /** Only the ones that stand here. For the jobs you hear back from. */
    stage: ReplyKind | null;
    sort: JobSort;
  },
) {
  const { view, on, way, company, tags, stage } = wanted;
  const words = wanted.search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = jobs.filter(VIEWS[view]).filter((job) => {
    const hay = `${job.title} ${job.company} ${job.location}`.toLowerCase();
    return words.every((word) => hay.includes(word));
  });
  const shown = stage ? found.filter((job) => job.stage === stage) : found;
  const bySite = (job: Job) => !on || postedOn(job, on);
  const byWay = (job: Job) => !way || applyWay(job) === way;
  const byCompany = (job: Job) => !company || companyKey(job) === company;
  // With two tags chosen, a job needs both: "startup" and "equity" is a narrower wish.
  const byTags = (job: Job) => {
    const has = tagsOf(job);
    return tags.every((tag) => has.includes(tag));
  };
  const fits = (job: Job) => bySite(job) && byWay(job) && byCompany(job) && byTags(job);
  const list = shown.filter(fits);
  return {
    list: list.sort(
      view === "ongoing" && wanted.sort === "suggested" ? byLastReply : compareJobs[wanted.sort],
    ),
    stages: Object.groupBy(found.filter(fits), (job) => job.stage ?? "received"),
    sites: Object.groupBy(
      shown.filter((job) => byWay(job) && byCompany(job) && byTags(job)),
      siteOf,
    ),
    ways: Object.groupBy(
      shown.filter((job) => bySite(job) && byCompany(job) && byTags(job)),
      applyWay,
    ),
    companies: companiesOf(shown.filter((job) => bySite(job) && byWay(job) && byTags(job))),
    tagged: Object.fromEntries(
      TAGS.map((tag) => [tag, list.filter((job) => tagsOf(job).includes(tag)).length]),
    ),
  };
}

export function Jobs() {
  const snapshot = useSnapshot();
  const { query } = useLocation();
  const view = pick(VIEWS, query.view) ?? "review";
  const stage = view === "ongoing" ? pick(REPLY_LABEL, query.stage) : null;
  // Links from before there was a filter by site used ?kind=post.
  const on: PostedOn | null =
    query.on === "listing" || query.kind === "listing"
      ? "listing"
      : pick(SOURCE_LABEL, query.kind === "post" ? "linkedin-posts" : query.on);
  const wanted = (query.tags ?? "").split(",");
  const tags = TAGS.filter((tag) => wanted.includes(tag));
  const way = pick(WAYS, query.apply);
  const company = query.company || null;
  const sort = pick(SORTS, query.sort) ?? "suggested";
  const search = query.q ?? "";
  const task = snapshot.tasks.jobs;
  const writing = snapshot.tasks.applications;
  const { minScore } = snapshot.settings.jobs;
  // Good matches with someone to write to and nothing written yet.
  const unwritten = snapshot.jobs.filter(
    (job) => job.status === "new" && reachable(job) && (job.score ?? 0) >= minScore,
  ).length;

  const { list, sites, ways, companies, tagged, stages } = sift(snapshot.jobs, {
    view,
    search,
    on,
    way,
    company,
    tags,
    stage,
    sort,
  });
  const filtered = Boolean(search.trim() || on || way || company || tags.length || stage);
  const siteCount = (site: JobSource) => sites[site]?.length ?? 0;
  const listings = (Object.keys(sites) as JobSource[])
    .filter((site) => site !== "linkedin-posts")
    .reduce((sum, site) => sum + siteCount(site), 0);

  const selected = query.id ? snapshot.jobs.find((job) => job.id === query.id) : undefined;
  const chosenCompany = company
    ? (companies.find((item) => item.key === company)?.name ??
      snapshot.jobs.find((job) => companyKey(job) === company)?.company ??
      company)
    : null;
  /** The other jobs of the selected one's company, in the view you are in. */
  const siblings = selected
    ? snapshot.jobs.filter(
        (job) =>
          job.id !== selected.id && VIEWS[view](job) && companyKey(job) === companyKey(selected),
      ).length
    : 0;
  const clear = { on: null, kind: null, apply: null, tags: null, company: null, stage: null, q: null }; // prettier-ignore
  const counts = Object.fromEntries(
    (Object.keys(VIEWS) as View[]).map((key) => [key, snapshot.jobs.filter(VIEWS[key]).length]),
  );

  const openings = (
    <>
      {!task.running && task.ok && task.message && (
        <p className="mb-5 text-13 text-faint">
          Last scan {when(task.last)}: {task.message}
        </p>
      )}
      <div className="grid gap-5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div className={cx("min-w-0 lg:flex lg:flex-col", selected && "max-lg:hidden")}>
          {view === "review" && unwritten > 0 && !task.running && !writing.running && (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-accent-wash/60 py-2 pr-2 pl-3.5 text-13">
              <span>
                {unwritten} {unwritten === 1 ? "match has" : "matches have"} someone to write to
              </span>
              <Button
                size="sm"
                variant="primary"
                onClick={() => void act("run", { task: "applications" })}
              >
                <Sparkles /> Write {unwritten === 1 ? "it" : `${Math.min(unwritten, 20)}`}
              </Button>
            </div>
          )}
          <Segmented
            label="Show"
            className="mb-3 flex w-full"
            value={view}
            onChange={(next) => setQuery({ view: next === "review" ? null : next, id: null })}
            options={[
              { value: "review", label: `To review ${counts.review || ""}` },
              { value: "ongoing", label: `Ongoing ${counts.ongoing || ""}` },
              { value: "applied", label: `Applied ${counts.applied || ""}` },
            ]}
          />
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
            <Input
              value={search}
              onChange={(event) => setQuery({ q: event.target.value })}
              placeholder="Filter by title, company, place"
              className="pl-9"
            />
          </div>
          <CompanyFilter
            chosen={company}
            name={chosenCompany}
            companies={companies}
            onChange={(next) => setQuery({ company: next })}
          />
          <div className="mb-3 flex gap-2">
            <Select
              label="Where it is posted"
              className={cx(FILTER, on && "border-accent")}
              value={on ?? "all"}
              onChange={(next) => setQuery({ on: next === "all" ? null : next, kind: null })}
              options={[
                { value: "all", label: "Any site" },
                { value: "listing", label: `All job boards (${listings})` },
                ...(Object.keys(SOURCE_LABEL) as JobSource[])
                  .filter((site) => siteCount(site) > 0 || site === on)
                  .sort((a, b) => siteCount(b) - siteCount(a))
                  .map((site) => ({
                    value: site,
                    label: `${SOURCE_LABEL[site]} (${siteCount(site)})`,
                  })),
              ]}
            />
            <Select
              label="How you apply"
              className={cx(FILTER, way && "border-accent")}
              value={way ?? "all"}
              onChange={(next) => setQuery({ apply: next === "all" ? null : next })}
              options={[
                { value: "all", label: "Any way" },
                ...(Object.keys(WAYS) as ApplyWay[]).map((key) => ({
                  value: key,
                  label: `${WAYS[key]} (${ways[key]?.length ?? 0})`,
                })),
              ]}
            />
            <Select
              label="Sort by"
              className={FILTER}
              value={sort}
              onChange={(next) => setQuery({ sort: next === "suggested" ? null : next })}
              options={(Object.keys(SORTS) as JobSort[]).map((key) => ({
                value: key,
                label: SORTS[key],
              }))}
            />
          </div>
          {view === "ongoing" && (
            <div role="group" aria-label="Where it stands" className="mb-2 flex flex-wrap gap-1.5">
              {REPLY_KINDS.filter((kind) => stages[kind] || kind === stage).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={kind === stage}
                  onClick={() => setQuery({ stage: kind === stage ? null : kind })}
                  className={cx(CHIP, kind === stage && CHOSEN)}
                >
                  {REPLY_LABEL[kind]}{" "}
                  <span className="tab opacity-70">{stages[kind]?.length ?? 0}</span>
                </button>
              ))}
            </div>
          )}
          <div role="group" aria-label="Tags" className="mb-3 flex flex-wrap gap-1.5">
            {TAGS.map((tag) => {
              const chosen = tags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={chosen}
                  onClick={() => {
                    const next = chosen ? tags.filter((other) => other !== tag) : [...tags, tag];
                    setQuery({ tags: next.length ? next.join(",") : null });
                  }}
                  className={cx(CHIP, chosen && CHOSEN)}
                >
                  {TAG_LABEL[tag]} <span className="tab opacity-70">{tagged[tag] ?? 0}</span>
                </button>
              );
            })}
          </div>
          {list.length === 0 ? (
            <Panel>
              <Empty icon={<Briefcase />} title={filtered ? "No matches" : "Nothing here"}>
                {filtered ? (
                  <Button size="sm" onClick={() => setQuery(clear)}>
                    Clear filters
                  </Button>
                ) : view === "review" ? (
                  task.next ? (
                    `The next scan runs ${when(task.next)}.`
                  ) : (
                    "Run a scan to find openings."
                  )
                ) : view === "ongoing" ? (
                  "A job comes here when the company writes back, or when you say yourself where it stands."
                ) : null}
              </Empty>
            </Panel>
          ) : (
            <ul
              ref={backDown}
              onScroll={(event) => (listTop = event.currentTarget.scrollTop)}
              className="lg:overflow-y-auto [scrollbar-width:thin] -m-1 space-y-1.5 p-1 lg:min-h-0 lg:flex-1"
            >
              {list.slice(0, 200).map((job) => (
                <li key={job.id}>
                  <JobRow job={job} active={job.id === selected?.id} query={query} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={cx("min-w-0", !selected && "max-lg:hidden")}>
          {selected ? (
            <Detail
              key={selected.id}
              job={selected}
              snapshot={snapshot}
              siblings={company === companyKey(selected) ? 0 : siblings}
              onSiblings={() => setQuery({ ...clear, company: companyKey(selected) })}
            />
          ) : (
            <Panel>
              <Empty icon={<Mail />} title="Pick a job">
                Its description, why it fits, and the email or message Herald drafted for it show
                here.
              </Empty>
            </Panel>
          )}
        </div>
      </div>
    </>
  );

  return (
    <Page
      fill={!query.tab || query.tab === "openings"}
      title="Jobs"
      lead="Openings from LinkedIn and job boards, scored against your profile. The ones with someone to write to get an email or a LinkedIn message, ready for you to review."
      actions={
        <>
          {snapshot.connections.strider.signedIn && (
            <Button
              disabled={snapshot.tasks.strider.running}
              onClick={() => void act("run", { task: "strider" })}
            >
              <ClipboardList /> {snapshot.tasks.strider.running ? "Checking…" : "Check Strider"}
            </Button>
          )}
          {snapshot.connections.google.canRead && (
            <Button
              disabled={snapshot.tasks.mail.running}
              onClick={() => void act("run", { task: "mail" })}
            >
              <MailSearch /> {snapshot.tasks.mail.running ? "Reading…" : "Check replies"}
            </Button>
          )}
          <Button
            variant="primary"
            disabled={task.running}
            onClick={() => void act("run", { task: "jobs" })}
          >
            <Radar /> {task.running ? "Scanning…" : "Scan now"}
          </Button>
        </>
      }
    >
      <Tabs
        keepOpen
        tabs={[
          { value: "openings", label: "Openings" },
          { value: "fill", label: "Fill a form", count: snapshot.filling ? 1 : 0 },
          { value: "settings", label: "Settings" },
        ]}
      />
      <TaskProgress name="jobs" />
      <TaskProgress name="applications" />
      <TaskProgress name="strider" />
      <TaskProgress name="mail" />
      <TaskProgress name="tags" />
      {query.tab === "settings" ? <JobSettings /> : query.tab === "fill" ? <FillForm /> : openings}
    </Page>
  );
}

/** There can be hundreds, so it is searched and not only scrolled. */
function CompanyFilter({
  chosen,
  name,
  companies,
  onChange,
}: {
  chosen: string | null;
  /** What the chosen one is called. */
  name: string | null;
  companies: CompanyCount[];
  onChange: (key: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const choose = (key: string | null) => {
    onChange(key);
    setOpen(false);
  };
  const row = "flex h-9 cursor-pointer items-center gap-3 rounded-lg px-2.5 text-13 data-[selected=true]:bg-sunken max-md:h-11"; // prettier-ignore
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div className="mb-2 flex gap-1">
        <Popover.Trigger
          aria-label={`Company: ${name ?? "any"}`}
          className={cx(
            "flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line-strong/70 bg-bg px-2 text-left text-13 outline-none focus-visible:border-accent max-md:h-11",
            chosen && "border-accent",
          )}
        >
          <Building2 className="size-3.5 shrink-0 text-faint" />
          <span className="min-w-0 flex-1 truncate">{name ?? "Any company"}</span>
          <ChevronDown className="size-4 shrink-0 text-faint" />
        </Popover.Trigger>
        {chosen && (
          <Button size="sm" variant="ghost" aria-label="Any company" onClick={() => choose(null)}>
            <X />
          </Button>
        )}
      </div>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          className="z-60 w-(--radix-popover-trigger-width) min-w-64 animate-pop overflow-hidden rounded-xl border bg-raised shadow-(--shadow)"
        >
          <Command
            label="Companies"
            // Its own matching also takes letters far apart, which among names finds too many.
            filter={(_, search, words) =>
              words?.[0]?.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0
            }
          >
            <Command.Input
              placeholder={`Search ${companies.length} companies`}
              className="h-10 w-full border-b bg-transparent px-3.5 text-13 outline-none placeholder:text-faint max-md:h-11 max-md:text-base"
            />
            <Command.List className="max-h-72 overflow-y-auto p-1 [scrollbar-width:thin]">
              <Command.Empty className="px-2.5 py-3 text-13 text-faint">
                No company by that name here
              </Command.Empty>
              {companies.map(({ key, name, count }) => (
                <Command.Item
                  key={key}
                  value={key}
                  keywords={[name]}
                  onSelect={() => choose(key)}
                  className={cx(row, key === chosen && "font-medium text-accent-ink")}
                >
                  <span className="min-w-0 flex-1 truncate" title={name}>
                    {name}
                  </span>
                  <span className="tab text-faint">{count}</span>
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Score({ score }: { score: number | null }) {
  if (score === null) return <span className="text-2xs text-faint">–</span>;
  return (
    <span
      className={cx(
        "tab grid h-7 w-9 shrink-0 place-items-center rounded-lg text-13 font-semibold",
        score >= 75
          ? "bg-good-wash text-good"
          : score >= 55
            ? "bg-accent-wash text-accent-ink"
            : "bg-sunken text-soft",
      )}
      title="How well it fits, 0 to 100"
    >
      {score}
    </span>
  );
}

const WAY_TAG: Record<ApplyWay, { icon: typeof Mail; label: string }> = {
  form: { icon: ClipboardList, label: "Form to answer" },
  email: { icon: Mail, label: "Email" },
  message: { icon: MessageSquareText, label: "Message" },
  site: { icon: Globe, label: "Apply on site" },
};

function JobRow({
  job,
  active,
  query,
}: {
  job: Job;
  active: boolean;
  /** Kept in the link, so opening a job leaves the filters as they are. */
  query: Record<string, string>;
}) {
  const way = applyWay(job);
  const { icon: Icon, label } = WAY_TAG[way];
  const heard = lastReply(job);
  return (
    <Link
      to={href("/jobs", { ...query, id: job.id })}
      className={cx(
        "flex items-start gap-3 rounded-xl border bg-panel px-3.5 py-3 transition-colors duration-75 hover:border-line-strong",
        active && "border-accent ring-1 ring-accent",
      )}
    >
      <Score score={job.score} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium leading-snug">{job.title}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-13">
          <Building2 className="size-3.5 shrink-0 text-faint" />
          <span className="max-w-[70%] shrink-0 truncate font-medium" title={companyName(job)}>
            {companyName(job)}
          </span>
          {job.location && <span className="min-w-0 truncate text-soft">{job.location}</span>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {job.status !== "new" && <JobStatusPill job={job} />}
          {job.status === "new" && (
            <span
              className={cx(
                "inline-flex items-center gap-1 text-2xs",
                way === "site" ? "text-soft" : "text-accent-ink",
              )}
            >
              <Icon className="size-3" /> {label}
            </span>
          )}
          <span className="text-2xs text-faint">
            {siteLabel(job)} · {when(job.postedAt ?? job.foundAt)}
          </span>
          {job.strider?.deadline && ["new", "drafted", "failed"].includes(job.status) && (
            <span className="text-2xs text-warn">closes {when(job.strider.deadline)}</span>
          )}
          {job.reminder && (
            <span
              className={cx(
                "inline-flex items-center gap-1 text-2xs",
                job.reminder.due ? "font-medium text-accent-ink" : "text-soft",
              )}
            >
              {job.reminder.due ? <BellRing className="size-3" /> : <Bell className="size-3" />}
              {job.reminder.due?.why === "accepted"
                ? "Accepted"
                : job.reminder.due
                  ? "Reminder"
                  : job.reminder.at
                    ? when(job.reminder.at)
                    : "Waiting to connect"}
            </span>
          )}
        </div>
        {heard && isOngoing(job) && (
          <div className="mt-1.5 text-13 text-soft">
            <span className="line-clamp-2">{heard.summary}</span>
            <span className="text-2xs text-faint">They wrote {when(heard.at)}</span>
          </div>
        )}
        <JobTagPills job={job} className="mt-1.5" />
      </div>
    </Link>
  );
}

const TAG_TONE: Record<Tag, "accent" | "good" | "warn" | "quiet"> = {
  founding: "accent",
  equity: "good",
  startup: "warn",
  small: "quiet",
};

/** What stands out about the company and the offer. Each has its own colour and its own words. */
function JobTagPills({ job, className }: { job: Job; className?: string }) {
  const { tags } = job;
  const shown = tagsOf(job);
  if (!tags || !shown.length) return null;
  return (
    <div className={cx("flex flex-wrap gap-1", className)}>
      {shown.map((tag) => (
        <Pill key={tag} tone={TAG_TONE[tag]}>
          {tagText(tag, tags)}
        </Pill>
      ))}
    </div>
  );
}

function Detail({
  job,
  snapshot,
  siblings,
  onSiblings,
}: {
  job: Job;
  snapshot: Snapshot;
  /** How many more this company has in the view, and the way to list them. */
  siblings: number;
  onSiblings: () => void;
}) {
  const [reminding, setReminding] = useState(false);
  const description = useDescription(job);
  const { busy, setBusy, run } = useRun();
  // A post on LinkedIn about an opening is not the opening.
  const opening = openingPage(job, description ?? job.excerpt);
  // Not when applying is a comment or a message, or only through LinkedIn's own Easy Apply.
  const canFill =
    !["applied", "sent", "dismissed"].includes(job.status) &&
    applyAddress(job, description ?? job.excerpt) !== null;
  const byEmail = job.emails.length > 0 && job.status !== "dismissed";
  // Anyone can be written to on LinkedIn, so every open job has this one.
  // On Strider it goes through their form.
  const byMessage = job.status !== "dismissed" && !job.strider;
  const tabs = [
    { name: "description" as const, label: "Description" },
    ...(job.strider ? [{ name: "form" as const, label: "Strider form" }] : []),
    ...(byEmail
      ? [{ name: "email" as const, label: job.email ? "Application email" : "Apply by email" }]
      : []),
    ...(byMessage ? [{ name: "message" as const, label: "LinkedIn message" }] : []),
  ];
  const [view, setView] = useState<"description" | "form" | "email" | "message">(
    job.status !== "drafted" && job.status !== "failed"
      ? "description"
      : job.strider
        ? "form"
        : job.email || job.emails.length
          ? "email"
          : job.message
            ? "message"
            : "description",
  );
  const tab = tabs.some((item) => item.name === view) ? view : "description";

  // On a wide screen the panel ends where the window does and scrolls by itself, so the end of the
  // description and the email are both in reach however long the list beside it is.
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border bg-panel lg:max-h-full">
      <header className="shrink-0 px-5 pt-5 max-md:px-4 max-md:pt-4">
        <button
          type="button"
          onClick={() => setQuery({ id: null })}
          className="mb-3 inline-flex items-center gap-1 text-13 text-soft hover:text-ink lg:hidden"
        >
          <ArrowLeft className="size-3.5" /> All jobs
        </button>
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-lg font-semibold leading-snug tracking-tight">{job.title}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-13 text-soft">
              <span className="inline-flex items-center gap-1 font-medium text-ink">
                <Building2 className="size-3.5 shrink-0" />
                {companyName(job)}
              </span>
              {siblings > 0 && (
                <button
                  type="button"
                  onClick={onSiblings}
                  className="text-accent-ink hover:underline max-md:min-h-11"
                >
                  {siblings} more from them
                </button>
              )}
              {job.location && (
                <span className="inline-flex max-w-full items-center gap-1" title={job.location}>
                  <MapPin className="size-3.5 shrink-0" />
                  <span className="line-clamp-1">{job.location}</span>
                </span>
              )}
              {job.remote && <span>Remote</span>}
              {job.salary && <span>{job.salary}</span>}
              <span className="text-faint">
                {siteLabel(job)}, {job.postedAt ? shortDate(job.postedAt) : "recent"}
              </span>
            </div>
          </div>
          <Score score={job.score} />
        </div>
        <JobTagPills job={job} className="mt-2.5" />
        {job.fit && <p className="mt-2.5 text-13 text-soft">{job.fit}</p>}
        {job.poster && (
          <p className="mt-2.5 text-13 text-soft">
            Posted by{" "}
            <a
              href={job.poster.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-ink hover:underline"
            >
              {job.poster.name}
            </a>
            {job.poster.headline && `, ${job.poster.headline}`}
          </p>
        )}
        {job.how && (
          <p className="mt-2 text-13">
            <span className="font-medium">How to apply:</span> {job.how}
          </p>
        )}
        {job.easyApply && !canFill && (
          <p className="mt-2 text-13 text-soft">
            Only takes LinkedIn's Easy Apply, which is yours to do on LinkedIn.
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={() => window.open(opening ?? job.url, "_blank", "noopener")}>
            <ExternalLink /> Open posting
          </Button>
          {opening && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => window.open(job.url, "_blank", "noopener")}
            >
              <ExternalLink /> Post on LinkedIn
            </Button>
          )}
          {!opening && job.form && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => window.open(job.form?.url, "_blank", "noopener")}
            >
              <ExternalLink /> Form on {job.form.name}
            </Button>
          )}
          {canFill && (
            <Button
              size="sm"
              variant={applyWay(job) === "email" ? "plain" : "primary"}
              disabled={busy !== null}
              onClick={async () => {
                if (snapshot.filling?.jobId === job.id)
                  return navigate(href("/jobs", { tab: "fill" }));
                setBusy("fill");
                await openForm({ jobId: job.id });
                setBusy(null);
              }}
            >
              <PencilLine /> {busy === "fill" ? "Finding the form…" : "Fill in the form"}
            </Button>
          )}
          {!job.reminder && job.status !== "dismissed" && (
            <Button size="sm" variant="ghost" onClick={() => setReminding(!reminding)}>
              <Bell /> Remind me
            </Button>
          )}
          {job.status !== "applied" && job.status !== "sent" && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void act("job/status", { id: job.id, status: "applied" }, "Marked as applied")
              }
            >
              <Check /> I applied
            </Button>
          )}
          {job.status !== "dismissed" ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void hideJob(
                  job.id,
                  "job/status",
                  { id: job.id, status: "dismissed" },
                  job.strider
                    ? "Off your list here. It is not declined on Strider"
                    : "Off your list",
                );
                setQuery({ id: null });
              }}
            >
              <X /> Not for me
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void act("job/status", { id: job.id, status: "new" }, "Back in review")
              }
            >
              Bring back
            </Button>
          )}
        </div>
        {reminding ? (
          <ReminderForm job={job} snapshot={snapshot} onClose={() => setReminding(false)} />
        ) : (
          job.reminder && (
            <ReminderNotice job={job} reminder={job.reminder} onEdit={() => setReminding(true)} />
          )
        )}
        {(job.status === "applied" || job.status === "sent") && <Replies job={job} />}
        <div
          role="tablist"
          className="mt-3 -mx-5 flex gap-5 border-b px-5 max-md:-mx-4 max-md:px-4"
        >
          {tabs.map(({ name, label }) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              onClick={() => setView(name)}
              className={cx(
                "-mb-px h-10 border-b-2 border-transparent text-13 whitespace-nowrap text-soft hover:text-ink max-md:h-11",
                tab === name && "border-accent font-medium text-ink",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <div
        role="tabpanel"
        hidden={tab !== "description"}
        className="lg:overflow-y-auto [scrollbar-width:thin] min-h-0 flex-1 px-5 py-4 max-md:px-4"
      >
        {description === null ? (
          <div className="space-y-2">
            {[90, 75, 82, 60].map((width) => (
              <div
                key={width}
                className="h-3 animate-pulse rounded bg-sunken"
                style={{ width: `${width}%` }}
              />
            ))}
          </div>
        ) : (
          <div className="max-w-[72ch] leading-relaxed whitespace-pre-line">{description}</div>
        )}
      </div>

      {job.strider && (
        <div
          role="tabpanel"
          hidden={tab !== "form"}
          className="lg:overflow-y-auto [scrollbar-width:thin] min-h-0 flex-1 px-5 py-4 max-md:px-4"
        >
          <StriderFormEditor
            job={job}
            form={job.strider}
            busy={busy}
            onRedraft={() =>
              void run("form", "job/strider/draft", { id: job.id }, "New answers ready")
            }
            onApprove={(seen) =>
              void run("approve", "job/strider/approve", { id: job.id, ...seen }, "Sending…")
            }
          />
        </div>
      )}

      {byEmail && (
        <div
          role="tabpanel"
          hidden={tab !== "email"}
          className="lg:overflow-y-auto [scrollbar-width:thin] min-h-0 flex-1 px-5 py-4 max-md:px-4"
        >
          <EmailPanel
            job={job}
            posting={description ?? job.excerpt}
            snapshot={snapshot}
            busy={busy}
            run={run}
          />
        </div>
      )}

      {byMessage && (
        <div
          role="tabpanel"
          hidden={tab !== "message"}
          className="lg:overflow-y-auto [scrollbar-width:thin] min-h-0 flex-1 px-5 py-4 max-md:px-4"
        >
          {busy === "message" && (
            <div className="mb-4">
              <WorkProgress
                title="Writing the message"
                step="Matching the posting to your CV"
                usual={20_000}
              />
            </div>
          )}
          {job.message ? (
            <MessageComposer
              job={job}
              message={job.message}
              busy={busy !== null}
              onRemind={job.reminder || reminding ? undefined : () => setReminding(true)}
              onRedraft={() =>
                void run("message", "job/draft", { id: job.id, only: "message" }, "New draft ready")
              }
            />
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p className="max-w-[60ch] text-soft">
                {job.poster
                  ? `Herald writes a short message to ${job.poster.name} from your CV, and a note for a connection request.`
                  : "This posting names nobody. Herald writes a short message you can send to a recruiter at the company, and a note for a connection request."}
              </p>
              <Button
                variant="primary"
                disabled={busy !== null}
                onClick={() =>
                  void run("message", "job/draft", { id: job.id, only: "message" }, "Draft ready")
                }
              >
                <Sparkles /> {busy === "message" ? "Writing…" : "Write the message"}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Where to send it: the person who posted, or recruiters at the company. */
const recipientUrl = (job: Job) =>
  job.poster?.url ||
  `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${job.company} recruiter`)}`;

/** Herald writes the message and you send it, so nothing is sent on LinkedIn in your name. */
function MessageComposer({
  job,
  message,
  busy,
  onRemind,
  onRedraft,
}: {
  job: Job;
  message: JobMessage;
  busy: boolean;
  /** Opens the reminder, when there is none yet. */
  onRemind?: () => void;
  onRedraft: () => void;
}) {
  const { body, note } = message;
  const draft = useDraft(`${job.id}:message`, { body, note }, (next) =>
    act("job/message", { id: job.id, message: next }),
  );
  const grow = useAutoGrow(draft.value.body);
  const connected = job.poster?.degree === 1;
  const send = async (text: string) => {
    await copyAndOpen(text, recipientUrl(job));
    void flushAll();
  };
  const long = draft.value.note.length > NOTE_MAX;
  return (
    <div className="space-y-3">
      {message.sentAt && <p className="text-13 text-good">Sent {when(message.sentAt)}</p>}
      <Field
        label="Message"
        hint={
          connected
            ? "You are connected, so this goes straight to their inbox."
            : "LinkedIn delivers this to your connections, and to others when their profile allows it."
        }
      >
        {(id) => (
          <Textarea
            id={id}
            ref={grow}
            value={draft.value.body}
            onChange={(event) => draft.set({ ...draft.value, body: event.target.value })}
            onBlur={() => void draft.flush()}
            className="min-h-36 resize-none leading-relaxed"
          />
        )}
      </Field>
      {!connected && (
        <Field
          label="Note for a connection request"
          hint={`${draft.value.note.length} of ${NOTE_MAX} characters`}
        >
          {(id) => (
            <Textarea
              id={id}
              value={draft.value.note}
              aria-invalid={long}
              onChange={(event) => draft.set({ ...draft.value, note: event.target.value })}
              onBlur={() => void draft.flush()}
              className="min-h-20 resize-none leading-relaxed"
            />
          )}
        </Field>
      )}
      {message.asks.length > 0 && !message.sentAt && (
        <div className="rounded-xl bg-warn-wash px-3.5 py-2.5 text-13">
          <span className="font-medium text-warn">The posting also asks for: </span>
          {message.asks.join(", ")}. Add it before you send.
        </div>
      )}
      <Flags flags={job.flags} />
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button variant="primary" onClick={() => void send(draft.value.body)}>
          <Copy /> Copy message, {job.poster ? `open ${job.poster.name}` : "find a recruiter"}
        </Button>
        {!connected && (
          <Button disabled={long} onClick={() => void send(draft.value.note)}>
            <Copy /> Copy note
          </Button>
        )}
        {!connected && onRemind && (
          <Button onClick={onRemind}>
            <Bell /> Tell me when they accept
          </Button>
        )}
        {!message.sentAt && (
          <Button
            onClick={async () => {
              await flushAll();
              void act("job/messaged", { id: job.id }, "Marked as applied");
            }}
          >
            <Check /> I sent it
          </Button>
        )}
        <Button variant="ghost" disabled={busy} onClick={onRedraft}>
          <RefreshCw /> Redraft
        </Button>
        <span className="ml-auto">
          <Saved state={draft.state} />
        </span>
      </div>
    </div>
  );
}
