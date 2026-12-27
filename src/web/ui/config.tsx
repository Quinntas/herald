import { ExternalLink, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { followPage, pageKind, pageName } from "@core/follow.ts";
import type { EngageKind, Settings } from "@core/types.ts";
import { act, useSnapshot } from "../lib/data.ts";
import { useDraft, type SaveState } from "../lib/hooks.ts";
import { setQuery, useLocation } from "../lib/router.tsx";
import { Saved } from "./feed.tsx";
import { Button, cx, Input, Panel, Pill, Switch } from "./kit.tsx";

/** One section of the settings, saved by itself shortly after each change. */
export function useSettings<K extends keyof Settings>(key: K) {
  const server = useSnapshot().settings[key];
  const draft = useDraft<Settings[K]>(`settings:${key}`, server, (value) =>
    act("settings", { [key]: value }),
  );
  return {
    value: draft.value,
    state: draft.state,
    set: draft.set,
    patch: (change: Partial<Settings[K]>) =>
      draft.set({ ...(draft.value as object), ...change } as Settings[K]),
  };
}

/** A page's own views, kept in the address: what it holds, and how it is set up. */
export function Tabs({
  tabs,
  keepOpen = false,
}: {
  tabs: { value: string; label: string; count?: number }[];
  /** What is open in the first tab stays open while you look at another. */
  keepOpen?: boolean;
}) {
  const { query } = useLocation();
  const current = query.tab ?? tabs[0]?.value;
  return (
    <div role="tablist" className="mb-6 flex gap-5 border-b">
      {tabs.map((tab, index) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={tab.value === current}
          onClick={() =>
            setQuery({ tab: index ? tab.value : null, ...(keepOpen ? {} : { id: null }) })
          }
          className={cx(
            "-mb-px flex h-10 items-center gap-1.5 border-b-2 border-transparent text-soft hover:text-ink max-md:h-11",
            tab.value === current && "border-accent font-medium text-ink",
          )}
        >
          {tab.label}
          {Boolean(tab.count) && <span className="tab text-13 text-faint">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Section({
  id,
  title,
  note,
  children,
  state,
}: {
  id?: string;
  title: string;
  note?: ReactNode;
  children: ReactNode;
  /** Shows "Saved" by the title once something here changed. */
  state?: SaveState;
}) {
  return (
    <section id={id} className="scroll-mt-6">
      <Panel>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="font-medium">{title}</h2>
            {note && <p className="mt-0.5 max-w-[68ch] text-13 text-soft">{note}</p>}
          </div>
          {state && <Saved state={state} className="shrink-0 pt-1" />}
        </div>
        {children}
      </Panel>
    </section>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  hint?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-13">{label}</div>
        {hint && <div className="text-13 text-faint">{hint}</div>}
      </div>
      <Switch label={label} checked={checked} onChange={onChange} />
    </div>
  );
}

/** The LinkedIn pages a search starts from. Paste any address; it is checked and shortened. */
export function Follow({
  kind,
  value,
  onChange,
}: {
  kind: EngageKind;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [adding, setAdding] = useState("");
  const page = followPage(adding, kind);
  const add = () => {
    if (!page.path) return;
    if (!value.includes(page.path)) onChange([page.path, ...value]);
    setAdding("");
  };
  return (
    <div>
      <div className="flex gap-2">
        <Input
          aria-label="LinkedIn page to follow"
          value={adding}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && add()}
          placeholder={
            kind === "post"
              ? "linkedin.com/company/… or someone's post"
              : "linkedin.com/newsletters/… or an article"
          }
        />
        <Button onClick={add} disabled={!page.path}>
          <Plus /> Add
        </Button>
      </div>
      {adding.trim() && page.problem && <p className="mt-1.5 text-13 text-warn">{page.problem}.</p>}
      {value.length > 0 && (
        <ul className="mt-3 grid gap-x-6 sm:grid-cols-2">
          {value.map((path) => (
            <li key={path} className="flex h-10 items-center gap-2 border-b text-13">
              <span className="min-w-0 flex-1 truncate capitalize">{pageName(path)}</span>
              <Pill>{pageKind(path)}</Pill>
              <a
                href={path.startsWith("http") ? path : `https://www.linkedin.com/${path}`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Open ${pageName(path)}`}
                className="grid size-7 place-items-center rounded-md text-faint hover:bg-sunken hover:text-ink"
              >
                <ExternalLink className="size-3.5" />
              </a>
              <button
                type="button"
                aria-label={`Remove ${pageName(path)}`}
                onClick={() => onChange(value.filter((other) => other !== path))}
                className="grid size-7 place-items-center rounded-md text-faint hover:bg-sunken hover:text-bad"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const days = (value: number) => `${value} ${value === 1 ? "day" : "days"}`;
export const hour = (value: number) => `${String(value).padStart(2, "0")}:00`;
