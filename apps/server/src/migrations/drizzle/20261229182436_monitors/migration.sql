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
ALTER TABLE `subscriptions` ADD `filter_json` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `once` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `expires_at` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `group_ms` integer;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `wake` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `note` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `created_by_session_id` text;--> statement-breakpoint
CREATE INDEX `idx_monitor_notices_subscriber` ON `monitor_notices` (`workspace_id`,`subscriber_id`,`state`,`due_at`);--> statement-breakpoint
CREATE INDEX `idx_monitor_notices_recent` ON `monitor_notices` (`workspace_id`,`monitor_id`,`created_at`);