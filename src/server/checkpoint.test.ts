import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkpoint } from "./checkpoint.ts";
import { linkedin } from "./jobs.ts";
import { DEFAULT_SETTINGS } from "./store.ts";

const root = mkdtempSync(join(tmpdir(), "herald-scan-"));
const dir = join(root, "scan");
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a scan cut short", () => {
  test("goes on with what it had, for the same settings only", () => {
    const first = Checkpoint.open("a", dir);
    first.set("posts", [1, 2]);
    expect(Checkpoint.state(dir)).toBe("waiting");
    const again = Checkpoint.open("a", dir);
    expect(again).toMatchObject({ resumed: true, startedAt: first.startedAt });
    expect(again.get<number[]>("posts")).toEqual([1, 2]);
    const other = Checkpoint.open("b", dir);
    expect(other.resumed).toBe(false);
    expect(other.get("posts")).toBeUndefined();
  });
  test("leaves nothing behind once done", () => {
    Checkpoint.open("a", dir).clear();
    expect(Checkpoint.state(dir)).toBe("none");
  });
  test("a damaged file costs that part only", () => {
    const scan = Checkpoint.open("a", dir);
    scan.set("posts", [1]);
    scan.set("linkedin", [2]);
    writeFileSync(join(dir, "posts.json"), '[1, "cut sh');
    expect(scan.get("posts")).toBeUndefined();
    expect(scan.get<number[]>("linkedin")).toEqual([2]);
  });
  test("closing keeps the last good progress", () => {
    const scan = Checkpoint.open("a", dir);
    scan.set("posts", [1]);
    scan.freeze();
    scan.set("posts", []);
    scan.clear();
    expect(scan.get<number[]>("posts")).toEqual([1]);
  });
  test("is let go after a few tries or a day", () => {
    for (let i = 0; i < 4; i += 1) Checkpoint.open("a", dir);
    expect(Checkpoint.state(dir)).toBe("spent");
    expect(Checkpoint.open("a", dir).resumed).toBe(false);
    const old = { key: "a", startedAt: Date.now() - 25 * 3_600_000, tries: 1 };
    writeFileSync(join(dir, "head.json"), JSON.stringify(old));
    expect(Checkpoint.state(dir)).toBe("spent");
  });
  test("LinkedIn is not asked again for what was read", async () => {
    const card = {
      id: "1",
      title: "Senior Backend Engineer",
      company: "Acme",
      location: "Brazil",
      date: null,
    };
    let asked = 0;
    const found = await linkedin(DEFAULT_SETTINGS, new Set(), 21, undefined, {
      minutes: 1,
      read: async () => {
        asked += 1;
        return null;
      },
      from: {
        cards: [card],
        open: [
          { keywords: "senior", location: "Brazil", away: false, page: 3, done: true, empty: 0 },
        ],
        full: { "1": "The whole posting" },
        spent: 1000,
      },
    });
    expect(asked).toBe(0);
    expect(found).toMatchObject({
      jobs: [{ externalId: "1", description: "The whole posting" }],
      complete: true,
    });
  });
});
