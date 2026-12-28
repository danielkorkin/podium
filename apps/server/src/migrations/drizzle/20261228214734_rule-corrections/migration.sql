CREATE TABLE `rule_correction_sessions` (
	`correction_id` text NOT NULL,
	`session_id` text NOT NULL,
	`at` text NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `rule_correction_sessions_pk` PRIMARY KEY(`workspace_id`, `correction_id`, `session_id`)
);
--> statement-breakpoint
CREATE TABLE `rule_corrections` (
	`id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`repo_id` text NOT NULL,
	`text` text NOT NULL,
	`normalized` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`settled_at` text,
	`workspace_id` text NOT NULL,
	CONSTRAINT `rule_corrections_pk` PRIMARY KEY(`workspace_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `idx_rule_correction_sessions_session` ON `rule_correction_sessions` (`workspace_id`,`session_id`);--> statement-breakpoint
CREATE INDEX `idx_rule_corrections_owner` ON `rule_corrections` (`workspace_id`,`owner_user_id`,`repo_id`);