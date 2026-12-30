CREATE TABLE `monitor_command_approvals` (
	`user_id` text NOT NULL,
	`hash` text NOT NULL,
	`machine_id` text NOT NULL,
	`folder` text NOT NULL,
	`command` text NOT NULL,
	`every_ms` integer NOT NULL,
	`approved_at` text NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `monitor_command_approvals_pk` PRIMARY KEY(`workspace_id`, `user_id`, `hash`)
);
--> statement-breakpoint
CREATE TABLE `monitor_commands` (
	`monitor_id` text NOT NULL,
	`user_id` text NOT NULL,
	`machine_id` text NOT NULL,
	`folder` text NOT NULL,
	`command` text NOT NULL,
	`every_ms` integer NOT NULL,
	`hash` text NOT NULL,
	`request_id` text,
	`command_id` text,
	`next_at` integer,
	`result_hash` text,
	`matched` integer DEFAULT 0 NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`outcome` text,
	`output` text,
	`ran_at` text,
	`workspace_id` text NOT NULL,
	CONSTRAINT `monitor_commands_pk` PRIMARY KEY(`workspace_id`, `monitor_id`),
	CONSTRAINT `fk_monitor_commands_monitor_id_subscriptions_id_fk` FOREIGN KEY (`workspace_id`,`monitor_id`) REFERENCES `subscriptions`(`workspace_id`,`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `monitor_notices` (
	`monitor_id` text NOT NULL,
	`occurrence` text NOT NULL,
	`subscriber_kind` text NOT NULL,
	`subscriber_id` text NOT NULL,
	`event` text NOT NULL,
	`text` text NOT NULL,
	`private_to_user_id` text,
	`session_id` text,
	`issue_id` text,
	`caused_by_session_id` text,
	`at` text NOT NULL,
	`created_at` text NOT NULL,
	`due_at` text NOT NULL,
	`hourly` integer DEFAULT 0 NOT NULL,
	`state` text NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `monitor_notices_pk` PRIMARY KEY(`workspace_id`, `monitor_id`, `occurrence`)
);
--> statement-breakpoint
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
ALTER TABLE `subscriptions` ADD `filter_json` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `once` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `expires_at` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `group_ms` integer;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `wake` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `note` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `created_by_session_id` text;--> statement-breakpoint
CREATE INDEX `idx_monitor_commands_content` ON `monitor_commands` (`workspace_id`,`user_id`,`hash`);--> statement-breakpoint
CREATE INDEX `idx_monitor_notices_subscriber` ON `monitor_notices` (`workspace_id`,`subscriber_id`,`state`,`due_at`);--> statement-breakpoint
CREATE INDEX `idx_monitor_notices_recent` ON `monitor_notices` (`workspace_id`,`monitor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_overseer_entries_run` ON `overseer_entries` (`workspace_id`,`run_id`,`owner_user_id`,`id`);--> statement-breakpoint
CREATE INDEX `idx_overseer_runs_owner` ON `overseer_runs` (`workspace_id`,`owner_user_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `overseer_runs_one_open` ON `overseer_runs` (`workspace_id`,`owner_user_id`) WHERE "ended_at" IS NULL;