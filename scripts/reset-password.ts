/** Forgot the master password? Running this on the server removes it. Your data stays. */
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { DATA_DIR, openDb } from "../src/server/db/client.ts";
import { meta, sessions } from "../src/server/db/schema.ts";

const db = await openDb({
  url: process.env.TURSO_DATABASE_URL || process.env.HERALD_DB || join(DATA_DIR, "herald.db"),
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});
await db.delete(meta).where(eq(meta.key, "password"));
await db.delete(sessions);
db.close();
console.log("Password removed. Restart Herald and open it to choose a new one.");
