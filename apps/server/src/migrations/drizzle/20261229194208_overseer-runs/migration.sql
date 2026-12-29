CREATE TABLE `overseer_entries` (
	`id` text NOT NULL,
	`run_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`created_at` text NOT NULL,
	`session_id` text,
	`issue_id` text,
	`prompt_id` text,
	`needs` text,
	`why` text,
	`options_json` text,
	`state` text,
	`answer` text,
	`settled_at` text,
	`workspace_id` text NOT NULL,
	CONSTRAINT `overseer_entries_pk` PRIMARY KEY(`workspace_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `overseer_runs` (
	`id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`started_at` text NOT NULL,
	`session_id` text,
	`starts` integer DEFAULT 0 NOT NULL,
	`session_started_at` text,
	`handover_asked_at` text,
	`ended_at` text,
	`handover` text,
	`handover_source` text,
	`workspace_id` text NOT NULL,
	CONSTRAINT `overseer_runs_pk` PRIMARY KEY(`workspace_id`, `id`)
);
--> statement-breakpoint
ALTER TABLE `sessions` ADD `role` text;--> statement-breakpoint
CREATE INDEX `idx_overseer_entries_run` ON `overseer_entries` (`workspace_id`,`run_id`,`owner_user_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_overseer_runs_owner` ON `overseer_runs` (`workspace_id`,`owner_user_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `overseer_runs_one_open` ON `overseer_runs` (`workspace_id`,`owner_user_id`) WHERE "ended_at" IS NULL;