import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

const ROOT = join(import.meta.dir, "../../..");
/** Database, images, CVs and the browser profile. One folder to back up. */
const DATA_DIR = process.env.HERALD_DATA_DIR || join(ROOT, "data");

export interface DbOptions {
  /** A `libsql://` or `http(s)://` address uses Turso. Anything else is a local file path. */
  url: string;
  authToken?: string;
}

/** Local SQLite and Turso run the same queries through libSQL; moving is two variables. */
export async function openDb(options: DbOptions) {
  const remote = /^(libsql|https?|wss?):/.test(options.url);
  if (!remote) mkdirSync(dirname(options.url), { recursive: true });
  const client = createClient(
    remote
      ? { url: options.url, authToken: options.authToken }
      : // Another program reading the file (a backup, a script) may lock it for a moment. Wait for it
        // instead of losing what was being saved.
        { url: `file:${options.url.replaceAll("\\", "/")}`, timeout: 10_000 },
  );
  if (!remote) {
    await client.execute("PRAGMA journal_mode = WAL");
    await client.execute("PRAGMA synchronous = NORMAL");
  }
  const db = drizzle({ client });
  await migrate(db, { migrationsFolder: join(ROOT, "drizzle") });
  return Object.assign(db, { remote, close: () => client.close() });
}

export type Db = Awaited<ReturnType<typeof openDb>>;
export { DATA_DIR, ROOT };
