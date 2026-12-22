import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ActivityItem } from "../core/types.ts";

/**
 * T3 Code keeps every conversation with a coding agent in a local SQLite database. Herald reads it,
 * never writes it: for each recent thread, its title and project, what you asked, and how the
 * agent wrapped up. Those become source material for posts, and Claude pulls the takeaways out of them.
 *
 * The database belongs to T3 Code and its layout can change between versions; anything unexpected
 * means "no threads", never an error that stops the other sources.
 */

export function defaultT3Path(): string {
  return process.env.T3_STATE_DB || join(homedir(), ".t3", "userdata", "statev2.sqlite");
}

export const t3Found = (path: string) => existsSync(path || defaultT3Path());

interface ThreadRow {
  thread_id: string;
  title: string;
  project: string | null;
  updated_at: string;
  messages: number;
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

/** Pulls the text out of a message payload, tolerating shape changes. */
function textOf(payload: string): string {
  try {
    const data = JSON.parse(payload) as { text?: unknown };
    return typeof data.text === "string" ? data.text.trim() : "";
  } catch {
    return "";
  }
}

export function t3Threads(path: string, since: number, limit = 60): ActivityItem[] {
  const file = path || defaultT3Path();
  if (!existsSync(file)) return [];
  let db: Database | null = null;
  try {
    db = new Database(file, { readonly: true });
    db.exec("PRAGMA query_only = 1");
    const threads = db
      .query(
        `select t.thread_id, t.title, p.title as project, t.updated_at,
           (select count(*) from orchestration_v2_projection_messages m where m.thread_id = t.thread_id) as messages
         from orchestration_v2_projection_threads t
         left join projection_projects p on p.project_id = t.project_id
         where t.deleted_at is null and t.updated_at > ?
         order by t.updated_at desc
         limit ?`,
      )
      .all(new Date(since).toISOString(), limit * 3) as ThreadRow[];
    const messages = db.query(
      `select role, payload_json from orchestration_v2_projection_messages
       where thread_id = ? and streaming = 0 order by created_at`,
    );
    const items: ActivityItem[] = [];
    for (const thread of threads) {
      // A thread with one question and one answer rarely holds a lesson.
      if (thread.messages < 4) continue;
      const rows = messages.all(thread.thread_id) as { role: string; payload_json: string }[];
      const asks = rows
        .filter((row) => row.role === "user")
        .map((row) => textOf(row.payload_json))
        .filter(Boolean);
      const replies = rows
        .filter((row) => row.role === "assistant")
        .map((row) => textOf(row.payload_json))
        .filter((text) => text.length > 200);
      if (!asks.length || !replies.length) continue;
      const digest = [
        `Asked: ${clip(asks[0] ?? "", 900)}`,
        ...asks.slice(1, 4).map((ask) => `Then: ${clip(ask, 400)}`),
        // The last long replies are where agents report what was done and found.
        ...replies.slice(-2).map((reply) => `Agent: ${clip(reply, 1600)}`),
      ].join("\n\n");
      items.push({
        id: `thread:${thread.thread_id}`,
        kind: "thread",
        repo: thread.project && thread.project !== "No project" ? thread.project : null,
        title: thread.title || "Untitled thread",
        detail: clip(digest, 4000),
        url: null,
        at: Date.parse(thread.updated_at) || Date.now(),
        usedBy: null,
        takeaway: null,
        checked: false,
      });
      if (items.length >= limit) break;
    }
    return items;
  } catch (error) {
    console.error(
      "[herald] could not read T3 Code threads:",
      error instanceof Error ? error.message : error,
    );
    return [];
  } finally {
    db?.close();
  }
}
