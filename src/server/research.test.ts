import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActivityItem, Settings } from "../core/types.ts";
import { cleanTerms, fits, searchWork } from "./research.ts";
import { DEFAULT_SETTINGS } from "./store.ts";

const folder = mkdtempSync(join(tmpdir(), "herald-research-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

test("what to look for comes down to plain words", () => {
  expect(cleanTerms(["Race Condition", "race condition", "--upload-pack=x", "repo:acme/x", "c#", " "])).toEqual([
    "race condition",
    "upload-pack x",
    "repo acme x",
    "c#",
  ]); // prettier-ignore
  expect(cleanTerms(Array.from({ length: 20 }, (_, index) => `term ${index}`))).toHaveLength(6);
});

test("a title that says it counts more than a mention", () => {
  const terms = ["rate limit", "queue"];
  expect(fits({ title: "Limit the rate of webhooks", detail: "" }, terms)).toBe(2);
  expect(fits({ title: "Webhooks", detail: "They wait in a queue" }, terms)).toBe(1);
  expect(fits({ title: "Webhooks", detail: "" }, terms)).toBe(0);
});

test("finds your commits however old, and what a project is, without its secrets", async () => {
  const git = (...args: string[]) => {
    const { exitCode, stderr } = Bun.spawnSync(["git", "-C", folder, ...args], {
      env: { ...process.env, GIT_AUTHOR_DATE: "2021-03-04T10:00:00Z" },
    });
    if (exitCode) throw new Error(stderr.toString());
  };
  const commit = (name: string, message: string) => {
    writeFileSync(join(folder, `${message.length}.ts`), "const queue = [];");
    git("add", ".");
    git("-c", `user.name=${name}`, "-c", "user.email=x@example.com", "commit", "-m", message);
  };
  git("init", "-q");
  writeFileSync(join(folder, "README.md"), "# Ledger\n\nMoves money.\n\nAPI_KEY=abcd1234efgh\n");
  commit("Ana", "Give each payment an idempotency key\n\nA retry sent it twice.");
  commit("Ana", "Draw the settings page again");
  commit("Bia", "Check the idempotency key on refunds too");

  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    sources: { ...DEFAULT_SETTINGS.sources, repos: [{ path: folder, label: "ledger" }], authors: ["Ana"] },
  }; // prettier-ignore
  const thread = { id: "thread:1", kind: "thread", repo: null, title: "Why a queue needs an idempotency key", detail: "", url: null, at: 1, usedBy: null } as ActivityItem; // prettier-ignore
  const found = await searchWork(
    settings,
    { terms: ["idempotency"], repos: ["Ledger", "not a repository"] },
    [{ name: "ledger", github: null, path: folder, about: "" }],
    [thread, { ...thread, id: "thread:2", title: "Colours" }],
  );
  expect(found.map(({ kind, title }) => [kind, title])).toEqual([
    ["note", "What this whole project is"],
    ["commit", "Give each payment an idempotency key"],
    ["thread", "Why a queue needs an idempotency key"],
  ]);
  expect(found[1]?.detail).toContain("A retry sent it twice.");
  expect(found[0]?.detail).toContain("Moves money.");
  expect(found[0]?.detail).not.toContain("abcd1234");
});
