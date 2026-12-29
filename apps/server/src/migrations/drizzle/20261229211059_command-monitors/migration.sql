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
CREATE INDEX `idx_monitor_commands_content` ON `monitor_commands` (`workspace_id`,`user_id`,`hash`);