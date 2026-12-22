import { Check, FolderGit2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { STYLE_NAMES, STYLES } from "@core/types.ts";
import { useSnapshot } from "../lib/data.ts";
import { days, Section, Toggle, useSettings } from "../ui/config.tsx";
import { Button, cx, Field, Input, Slider, TagInput } from "../ui/kit.tsx";

export function PostSettings() {
  const cadence = useSettings("cadence");
  const posts = useSettings("posts");
  const { styles } = posts.value;
  return (
    <div className="max-w-4xl space-y-6">
      <Section title="How often" state={cadence.state}>
        <div className="max-w-md">
          <Slider
            label="Draft a post every"
            value={cadence.value.postDays}
            min={1}
            max={14}
            step={1}
            format={days}
            onChange={(postDays) => cadence.patch({ postDays })}
            hint="The next one waits while a draft is still unread."
          />
        </div>
      </Section>
      <Section
        title="Styles"
        note="A style changes the typeface, the way the post is written and the whole picture. The ones you keep on take turns."
        state={posts.state}
      >
        <ul className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
          {STYLE_NAMES.map((name) => {
            const on = styles.includes(name);
            const last = on && styles.length === 1;
            return (
              <li key={name}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  disabled={last}
                  title={last ? "Keep at least one style" : undefined}
                  onClick={() =>
                    posts.patch({
                      styles: STYLE_NAMES.filter((item) =>
                        item === name ? !on : styles.includes(item),
                      ),
                    })
                  }
                  className="group block w-full text-left"
                >
                  <span
                    className={cx(
                      "relative block overflow-hidden rounded-xl ring-1 ring-line-strong",
                      on && "ring-2 ring-accent",
                    )}
                  >
                    <img
                      src={`/styles/${name}.jpg`}
                      alt=""
                      loading="lazy"
                      className={cx(
                        "block aspect-[4/5] w-full transition-opacity",
                        !on && "opacity-40 group-hover:opacity-75",
                      )}
                    />
                    {on && (
                      <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-accent text-on-accent">
                        <Check className="size-3.5" />
                      </span>
                    )}
                  </span>
                  <span className="mt-2 block font-medium">{STYLES[name].name}</span>
                  <span className="block text-13 text-soft">{STYLES[name].writing}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Section>
      <Sources />
    </div>
  );
}

function Sources() {
  const { t3, sync } = useSnapshot().connections;
  const sources = useSettings("sources");
  const { value } = sources;
  const [path, setPath] = useState("");
  const add = () => {
    const clean = path.trim().replace(/[\\/]+$/, "");
    if (!clean || value.repos.some((repo) => repo.path === clean)) return;
    const label = clean.split(/[\\/]/).pop() ?? clean;
    sources.patch({ repos: [...value.repos, { path: clean, label }] });
    setPath("");
  };
  return (
    <Section
      id="sources"
      title="Work sources"
      note="Where Herald reads what you did, to find something worth telling. Only your own commits count."
      state={sources.state}
    >
      <div className="space-y-5">
        <div>
          <div className="mb-2 text-13 font-medium">Repositories on this computer</div>
          {value.repos.length > 0 && (
            <ul className="mb-2 divide-y rounded-xl border">
              {value.repos.map((repo, index) => (
                <li key={repo.path} className="flex items-center gap-3 px-3.5 py-2">
                  <FolderGit2 className="size-4 shrink-0 text-faint" />
                  <input
                    aria-label="Name"
                    value={repo.label}
                    onChange={(e) =>
                      sources.patch({
                        repos: value.repos.map((item, i) =>
                          i === index ? { ...item, label: e.target.value } : item,
                        ),
                      })
                    }
                    className="w-40 min-w-0 bg-transparent font-medium outline-none max-sm:w-28"
                  />
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-[12px] text-faint"
                    title={repo.path}
                  >
                    {repo.path}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${repo.label}`}
                    onClick={() =>
                      sources.patch({ repos: value.repos.filter((_, i) => i !== index) })
                    }
                    className="grid size-7 place-items-center rounded-md text-faint hover:bg-sunken hover:text-bad"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && add()}
              placeholder="C:\path\to\repository"
              className="font-mono text-[13px]"
            />
            <Button onClick={add} disabled={!path.trim()}>
              <Plus /> Add
            </Button>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="GitHub username"
            hint="Pull requests in any repository, through the gh command."
          >
            {(id) => (
              <Input
                id={id}
                value={value.github}
                onChange={(e) => sources.patch({ github: e.target.value.trim() })}
              />
            )}
          </Field>
          <Slider
            label="Look back at first"
            value={value.lookbackDays}
            min={1}
            max={30}
            step={1}
            format={(v) => `${v} days`}
            onChange={(v) => sources.patch({ lookbackDays: v })}
            hint="When there is nothing new, Herald goes further back on its own."
          />
        </div>
        <Field label="Your git names and emails" hint="Commits by these authors count as yours.">
          {(id) => (
            <TagInput
              id={id}
              value={value.authors}
              onChange={(v) => sources.patch({ authors: v })}
            />
          )}
        </Field>
        <div className="border-t pt-5">
          <Toggle
            label="Read my T3 Code conversations"
            hint={
              !value.t3.enabled
                ? "Off. Herald does not read your agent conversations."
                : t3.found
                  ? `${t3.threads} conversations from the last 14 days. Herald keeps only the lesson from each, never the code or names.`
                  : sync.lastAt
                    ? "Conversations arrive from your computer through the sync in Settings."
                    : "T3 Code's data was not found here. Set the path, or send it with the sync in Settings."
            }
            checked={value.t3.enabled}
            onChange={(enabled) => sources.patch({ t3: { ...value.t3, enabled } })}
          />
          {value.t3.enabled && (
            <div className="mt-4 max-w-xl">
              <Field
                label="Where T3 Code keeps its data"
                hint={`Empty uses ${t3.path || "the default"}.`}
              >
                {(id) => (
                  <Input
                    id={id}
                    value={value.t3.path}
                    onChange={(e) =>
                      sources.patch({ t3: { ...value.t3, path: e.target.value.trim() } })
                    }
                    placeholder={t3.path || "~/.t3/userdata/statev2.sqlite"}
                    className="font-mono text-[13px]"
                  />
                )}
              </Field>
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}
