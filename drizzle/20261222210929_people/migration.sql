CREATE TABLE `people` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`day` text NOT NULL,
	`done_at` integer,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `people_day` ON `people` (`day`);--> statement-breakpoint
CREATE INDEX `people_done` ON `people` (`done_at`);