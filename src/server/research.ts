import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ActivityItem, Settings } from "../core/types.ts";
import { clip, gitActivity, NOISE, run } from "./activity.ts";
import { pool } from "./pool.ts";
import { scanText } from "./privacy.ts";

/**
 * Finds what you did about a subject, however long ago: in every branch of the repositories you
 * list, and in your pull requests and commits anywhere on GitHub. Like `activity.ts` it only
 * reads. From the code itself it takes how many files mention something, never the lines.
 */

/** A repository Claude can choose to look into. */
export interface KnownRepo {
  name: string;
  /** "owner/name" on GitHub, when it is known there. */
  github: string | null;
  /** Where it is on this machine, if it is. */
  path: string | null;
  about: string;
}

/** What to look for, as Claude put it: a few words each, and the repositories it fits best. */
export interface Search {
  terms: string[];
  repos: string[];
}

const HOUR = 3_600_000;
const MOST_TERMS = 6;
const MOST_REPOS = 4;

/** Results for as long as one form takes, so its next step does not ask GitHub again. */
const kept = new Map<string, { at: number; value: Promise<unknown> }>();
function remembered<T>(key: string, most: number, find: () => Promise<T>): Promise<T> {
  const known = kept.get(key);
  if (known && Date.now() - known.at < most) return known.value as Promise<T>;
  const value = find();
  kept.set(key, { at: Date.now(), value });
  value.catch(() => kept.delete(key));
  if (kept.size > 200) kept.delete(kept.keys().next().value as string);
  return value;
}

/** Plain words only. A page's text is behind them, and they become arguments of git and gh. */
export const cleanTerms = (terms: string[]) =>
  [
    ...new Set(
      terms.map((term) =>
        term
          .toLowerCase()
          .replace(/[^\p{L}\p{N}.+# -]+/gu, " ")
          .replace(/\s+/g, " ")
          .replace(/^[\s.-]+|[\s.-]+$/g, "")
          .slice(0, 40),
      ),
    ),
  ]
    .filter((term) => term.length > 1)
    .slice(0, MOST_TERMS);

/** Every repository of yours: the ones you list in Settings, and the ones on your GitHub. */
export async function knownRepos({ sources }: Settings): Promise<KnownRepo[]> {
  const { github: login, repos } = sources;
  const remote =
    login && Bun.which("gh")
      ? await remembered(`repos:${login}`, HOUR, async () => {
          const out = await run([
            "gh", "repo", "list", login, "--limit", "200", "--source",
            "--json", "name,nameWithOwner,description,primaryLanguage",
          ]); // prettier-ignore
          return JSON.parse(out) as {
            name: string;
            nameWithOwner: string;
            description: string | null;
            primaryLanguage: { name: string } | null;
          }[];
        }).catch(() => [])
      : [];
  const known = new Map<string, KnownRepo>();
  for (const { name, nameWithOwner, description, primaryLanguage } of remote)
    known.set(name.toLowerCase(), {
      name,
      github: nameWithOwner,
      path: null,
      about: [description, primaryLanguage?.name].filter(Boolean).join(", "),
    });
  for (const { label, path } of repos) {
    const same = known.get(label.toLowerCase());
    known.set(label.toLowerCase(), { github: null, about: "", ...same, name: label, path });
  }
  return [...known.values()];
}

const json = async <T>(cmd: string[]) => JSON.parse(await run(cmd)) as T;

function pullRequests(login: string, term: string) {
  return remembered(`prs:${login}:${term}`, HOUR, async () => {
    const rows = await json<
      {
        title: string;
        body: string | null;
        url: string;
        repository: { name: string; nameWithOwner: string };
        createdAt: string;
        closedAt: string | null;
        state: string;
        number: number;
      }[]
    >([
      "gh", "search", "prs", "--author", login, "--limit", "20",
      "--json", "title,body,url,repository,createdAt,closedAt,state,number", "--", term,
    ]); // prettier-ignore
    return rows.map((row): ActivityItem => ({
      id: `pr:${row.repository.nameWithOwner}#${row.number}`,
      kind: "pr",
      repo: row.repository.name,
      title: row.title,
      detail: clip(`${row.state.toLowerCase()} PR\n${(row.body ?? "").trim()}`, 1500),
      url: row.url,
      at: Date.parse(row.closedAt ?? row.createdAt),
      usedBy: null,
    }));
  });
}

function commits(login: string, term: string) {
  return remembered(`commits:${login}:${term}`, HOUR, async () => {
    const rows = await json<
      {
        sha: string;
        url: string;
        commit: { message: string; author: { date: string } };
        repository: { name: string };
      }[]
    >([
      "gh", "search", "commits", "--author", login, "--limit", "20",
      "--json", "sha,commit,repository,url", "--", term,
    ]); // prettier-ignore
    return rows.flatMap((row): ActivityItem[] => {
      const [title = "", ...rest] = row.commit.message.split("\n");
      if (NOISE.test(title.trim())) return [];
      return [
        {
          id: `commit:${row.sha}`,
          kind: "commit",
          repo: row.repository.name,
          title: title.trim(),
          detail: clip(rest.join("\n").trim(), 1200),
          url: row.url,
          at: Date.parse(row.commit.author.date),
          usedBy: null,
        },
      ];
    });
  });
}

/** What a repository is: how its README starts, and how much of its code mentions each term. */
async function aboutRepo(repo: KnownRepo, terms: string[]): Promise<ActivityItem | null> {
  const here = repo.path && existsSync(join(repo.path, ".git")) ? repo.path : null;
  const readme = here
    ? await run(["git", "-C", here, "show", "HEAD:README.md"]).catch(() => "")
    : repo.github
      ? await run([
          "gh", "api", `repos/${repo.github}/readme`, "-H", "Accept: application/vnd.github.raw",
        ]).catch(() => "") // prettier-ignore
      : "";
  const used = here
    ? await Promise.all(
        terms.map(async (term) => {
          // It ends with an error when nothing matches.
          const files = await run([
            "git", "-C", here, "grep", "-I", "-l", "-i", "-F", "-e", term, "HEAD",
          ]).catch(() => ""); // prettier-ignore
          return { term, files: files.split("\n").filter(Boolean).length };
        }),
      )
    : [];
  const mentions = used
    .filter(({ files }) => files)
    .map(({ term, files }) => `${term} in ${files}`);
  // A setup guide may hold what should stay on this machine.
  const text = readme
    .split("\n")
    .filter((line) => !scanText(line, []).length && !/^\s*(<|!\[|\[!\[)/.test(line))
    .join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  if (!text && !mentions.length && !repo.about) return null;
  return {
    id: `repo:${repo.name}`,
    kind: "note",
    repo: repo.name,
    title: "What this whole project is",
    detail: [
      repo.about,
      mentions.length ? `Files that mention: ${mentions.join(", ")}` : "",
      clip(text, 900),
    ]
      .filter(Boolean)
      .join("\n"),
    url: null,
    at: Date.now(),
    usedBy: null,
  };
}

/** How well an item answers the search: the terms it has, a title counting double. */
export function fits(item: Pick<ActivityItem, "title" | "detail">, terms: string[]): number {
  const [title, detail] = [item.title.toLowerCase(), item.detail.toLowerCase()];
  const has = (text: string, term: string) => term.split(" ").every((word) => text.includes(word));
  return terms.reduce(
    (sum, term) => sum + (has(title, term) ? 2 : has(`${title}\n${detail}`, term) ? 1 : 0),
    0,
  );
}

/**
 * The work that fits a search best, from everywhere at once. `known` is what Herald has already
 * collected, agent conversations included. A source that fails is left out.
 */
export async function searchWork(
  settings: Settings,
  search: Search,
  repos: KnownRepo[],
  known: ActivityItem[],
  most = 24,
): Promise<ActivityItem[]> {
  const terms = cleanTerms(search.terms);
  const { authors, github: login, repos: listed } = settings.sources;
  const wanted = search.repos.map((name) => name.trim().toLowerCase());
  const chosen = repos.filter(({ name }) => wanted.includes(name.toLowerCase())).slice(0, MOST_REPOS); // prettier-ignore
  const quiet = (error: unknown): ActivityItem[] => {
    console.error("[herald] search:", error instanceof Error ? error.message : error);
    return [];
  };
  const asks = login && Bun.which("gh") ? terms.flatMap((term) => [() => pullRequests(login, term), () => commits(login, term)]) : []; // prettier-ignore
  const local: ActivityItem[][] = [];
  const remote: ActivityItem[][] = [];
  const about: (ActivityItem | null)[] = [];
  await Promise.all([
    // Without a name to look for, git would list everyone's commits.
    pool(terms.length && authors.length ? listed : [], 4, async (repo) => {
      local.push(await gitActivity(repo, authors, 0, terms).catch(quiet));
    }),
    pool(asks, 4, async (ask) => {
      remote.push(await ask().catch(quiet));
    }),
    pool(chosen, 4, async (repo) => {
      about.push(await aboutRepo(repo, terms).catch(() => null));
    }),
  ]);
  // The same commit or pull request comes from more than one place.
  const found = new Map([...remote, ...local, known].flat().map((item) => [item.id, item]));
  const ranked = [...found.values()]
    .map((item) => ({
      item,
      score: fits(item, terms) + (wanted.includes(item.repo?.toLowerCase() ?? "") ? 0.5 : 0),
    }))
    .filter(({ score }) => score >= 1)
    .sort((a, b) => b.score - a.score || b.item.at - a.item.at);
  // One change copied to several branches is one piece of work.
  const titles = new Set<string>();
  const best = ranked.filter(({ item }) => {
    const title = `${item.repo}|${item.title.toLowerCase()}`;
    return titles.has(title) ? false : titles.add(title);
  });
  return [...about.filter((item) => item !== null), ...best.slice(0, most).map(({ item }) => item)];
}
