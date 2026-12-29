CREATE TABLE `push_devices` (
	`sign_in_id` text NOT NULL,
	`user_id` text NOT NULL,
	`bundle_id` text NOT NULL,
	`environment` text NOT NULL,
	`private` integer NOT NULL,
	`device_token` text,
	`start_token` text,
	`activity_id` text,
	`activity_token` text,
	`activity_started_at` integer,
	`start_claimed_at` integer,
	`burst_used` integer NOT NULL,
	`quiet_since` integer,
	`waiting_seen_at` integer NOT NULL,
	`waiting_seen` integer NOT NULL,
	`sent_hash` text,
	`sent_attention` text,
	`sent_at` integer,
	`hold_until` integer,
	`registered_at` integer NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `push_devices_pk` PRIMARY KEY(`workspace_id`, `sign_in_id`)
);
--> statement-breakpoint
CREATE INDEX `idx_push_devices_user` ON `push_devices` (`workspace_id`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_push_devices_device_token` ON `push_devices` (`workspace_id`,`device_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_push_devices_start_token` ON `push_devices` (`workspace_id`,`start_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_push_devices_activity_token` ON `push_devices` (`workspace_id`,`activity_token`);