import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { ActivityItem, RepoSource, Settings } from "../core/types.ts";
import { t3Threads } from "./t3.ts";

/**
 * Your work, as raw material for posts: commits from the repositories you list and pull requests
 * from GitHub. It only reads. Details stay on this machine and in the prompt to Claude; the
 * privacy rules keep them out of what gets published.
 */

const DAY = 86_400_000;

export async function run(cmd: string[], cwd?: string): Promise<string> {
  const child = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")} failed (${code})`);
  return out;
}

export const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

function githubBase(remote: string): string | null {
  const match = remote.trim().match(/github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/);
  return match ? `https://github.com/${match[1]}` : null;
}

/** Commits that say nothing about the work: housekeeping, stashes, merges. */
export const NOISE =
  /^(?:wip\b|fixup!|squash!|index on |untracked files on |on [\w./-]+: |initial commit$|first commit$|merge |bump |update readme|chore\(deps\)|\d+(?:\.\d+)+$)/i;

/** With `terms`, only the commits whose message has one of them. */
export async function gitActivity(
  repo: RepoSource,
  authors: string[],
  since: number,
  terms: string[] = [],
) {
  if (!existsSync(join(repo.path, ".git"))) return [];
  const remote = await run(["git", "-C", repo.path, "remote", "get-url", "origin"]).catch(() => "");
  const base = githubBase(remote);
  const out = await run([
    "git",
    "-C",
    repo.path,
    "log",
    // Branches and tags, not --all: that would also list stash entries ("WIP on main: ...").
    "--branches",
    "--remotes",
    "--tags",
    "--no-merges",
    `--since=${new Date(since).toISOString()}`,
    ...authors.map((author) => `--author=${author}`),
    ...(terms.length ? ["-i", "-F", ...terms.map((term) => `--grep=${term}`)] : []),
    "--format=%x1e%H%x1f%aI%x1f%s%x1f%b%x1f",
    "--name-only",
    "-n",
    "300",
  ]);
  const items: ActivityItem[] = [];
  for (const chunk of out.split("\x1e").slice(1)) {
    const [sha = "", date = "", subject = "", body = "", files = ""] = chunk.split("\x1f");
    if (!sha || NOISE.test(subject.trim()) || subject.trim().length < 8) continue;
    const paths = files
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const areas = [...new Set(paths.map((path) => path.split("/").slice(0, 3).join("/")))].slice(
      0,
      6,
    );
    items.push({
      id: `commit:${sha}`,
      kind: "commit",
      repo: repo.label,
      title: subject.trim(),
      detail: clip(
        [body.trim(), paths.length ? `${paths.length} files in ${areas.join(", ")}` : ""]
          .filter(Boolean)
          .join("\n"),
        1200,
      ),
      url: base ? `${base}/commit/${sha}` : null,
      at: Date.parse(date),
      usedBy: null,
    });
  }
  return items;
}

export async function githubActivity(login: string, since: number): Promise<ActivityItem[]> {
  if (!login || !Bun.which("gh")) return [];
  const day = new Date(since).toISOString().slice(0, 10);
  const out = await run([
    "gh",
    "search",
    "prs",
    "--author",
    login,
    "--updated",
    `>=${day}`,
    "--limit",
    "100",
    "--json",
    "title,body,url,repository,createdAt,closedAt,state,number",
  ]);
  const rows = JSON.parse(out) as {
    title: string;
    body: string;
    url: string;
    repository: { nameWithOwner: string; name: string };
    createdAt: string;
    closedAt: string | null;
    state: string;
    number: number;
  }[];
  return rows.map((row) => ({
    id: `pr:${row.repository.nameWithOwner}#${row.number}`,
    kind: "pr" as const,
    repo: row.repository.name,
    title: row.title,
    detail: clip(`${row.state.toLowerCase()} PR\n${(row.body ?? "").trim()}`, 1500),
    url: row.url,
    at: Date.parse(row.closedAt ?? row.createdAt),
    usedBy: null,
  }));
}

export async function collectActivity(
  settings: Settings,
  days: number,
): Promise<{
  items: ActivityItem[];
  errors: string[];
}> {
  const since = Date.now() - days * DAY;
  const { repos, authors, github } = settings.sources;
  const errors: string[] = [];
  const batches = await Promise.all([
    ...repos.map((repo) =>
      gitActivity(repo, authors, since).catch((error: unknown) => {
        errors.push(`${repo.label}: ${error instanceof Error ? error.message : String(error)}`);
        return [];
      }),
    ),
    githubActivity(github, since).catch((error: unknown) => {
      errors.push(`GitHub: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }),
    // Agent conversations pile up fast; two weeks back is plenty to find the lessons.
    Promise.resolve(
      settings.sources.t3.enabled
        ? t3Threads(settings.sources.t3.path, Math.max(since, Date.now() - 14 * DAY), 60)
        : [],
    ),
  ]);
  return { items: batches.flat(), errors };
}

/** Finds git repositories where you committed in the last year, to fill the list the first time. */
export async function discoverRepos(authors: string[]): Promise<RepoSource[]> {
  const home = homedir();
  const roots = [
    home,
    join(home, ".t3", "projects"),
    join(home, "Documents", "github"),
    join(home, "code"),
    join(home, "src"),
  ];
  const found: RepoSource[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    if (!existsSync(root)) continue;
    let names: string[] = [];
    try {
      names = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name);
    } catch {
      continue;
    }
    for (const name of names) {
      const path = join(root, name);
      if (seen.has(path) || !existsSync(join(path, ".git")) || name === "herald") continue;
      seen.add(path);
      const recent = await run([
        "git",
        "-C",
        path,
        "log",
        "--all",
        "-1",
        "--since=1.year",
        ...authors.map((author) => `--author=${author}`),
        "--format=%H",
      ]).catch(() => "");
      if (recent.trim()) found.push({ path, label: basename(path) });
    }
  }
  return found;
}

export async function gitIdentity(): Promise<{ names: string[]; login: string }> {
  const name = (await run(["git", "config", "--global", "user.name"]).catch(() => "")).trim();
  const login = Bun.which("gh")
    ? (await run(["gh", "api", "user", "--jq", ".login"]).catch(() => "")).trim()
    : "";
  return { names: [...new Set([name, login].filter(Boolean))], login };
}
