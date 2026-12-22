import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ActivityItem, Engagement, Job, OutreachItem, Post, Run } from "../../core/types.ts";

/**
 * Each record keeps its full shape as JSON, with the few fields that queries filter or sort on
 * pulled out into columns. Times are epoch milliseconds.
 */

export const meta = sqliteTable("meta", {
  key: text().primaryKey(),
  value: text({ mode: "json" }).$type<unknown>().notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text().primaryKey(),
  createdAt: integer("created_at").notNull(),
  lastSeen: integer("last_seen").notNull(),
});

export const posts = sqliteTable(
  "posts",
  {
    id: text().primaryKey(),
    status: text().notNull(),
    createdAt: integer("created_at").notNull(),
    data: text({ mode: "json" }).$type<Post>().notNull(),
  },
  (table) => [index("posts_status").on(table.status)],
);

export const engagements = sqliteTable(
  "engagements",
  {
    id: text().primaryKey(),
    status: text().notNull(),
    createdAt: integer("created_at").notNull(),
    data: text({ mode: "json" }).$type<Engagement>().notNull(),
  },
  (table) => [index("engagements_status").on(table.status)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text().primaryKey(),
    status: text().notNull(),
    foundAt: integer("found_at").notNull(),
    data: text({ mode: "json" }).$type<Job>().notNull(),
    /** The full posting. Kept out of the snapshot and read when you open a job. */
    description: text().notNull(),
  },
  (table) => [index("jobs_status").on(table.status), index("jobs_found").on(table.foundAt)],
);

export const activity = sqliteTable(
  "activity",
  {
    id: text().primaryKey(),
    at: integer().notNull(),
    data: text({ mode: "json" }).$type<ActivityItem>().notNull(),
  },
  (table) => [index("activity_at").on(table.at)],
);

export const runs = sqliteTable(
  "runs",
  {
    id: text().primaryKey(),
    startedAt: integer("started_at").notNull(),
    data: text({ mode: "json" }).$type<Run>().notNull(),
  },
  (table) => [index("runs_started").on(table.startedAt)],
);

/** The People list. Rows stay after their day, so nobody is listed twice and the ticks add up. */
export const people = sqliteTable(
  "people",
  {
    id: text().primaryKey(),
    kind: text().$type<OutreachItem["kind"]>().notNull(),
    status: text().notNull(),
    day: text().notNull(),
    doneAt: integer("done_at"),
    data: text({ mode: "json" }).$type<OutreachItem>().notNull(),
  },
  (table) => [index("people_day").on(table.day), index("people_done").on(table.doneAt)],
);
