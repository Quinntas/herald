import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "./client.ts";
import { meta } from "./schema.ts";

test("a save waits for another program's lock instead of failing", async () => {
  const folder = mkdtempSync(join(tmpdir(), "herald-lock-"));
  const file = join(folder, "test.db");
  const db = await openDb({ url: file });
  const holder = Bun.spawn(
    [
      process.execPath,
      "-e",
      `import { Database } from "bun:sqlite";
       const db = new Database(process.env.FILE);
       db.run("BEGIN IMMEDIATE");
       console.log("locked");
       await Bun.sleep(400);
       db.run("COMMIT");
       db.close();`,
    ],
    { env: { ...process.env, FILE: file }, stdout: "pipe" },
  );
  await holder.stdout.getReader().read();
  await db.insert(meta).values({ key: "kept", value: "yes" });
  expect(await db.select().from(meta)).toEqual([{ key: "kept", value: "yes" }]);
  await holder.exited;
  db.close();
  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // Windows can hold the file a little longer; the system clears its temp folder.
  }
});
