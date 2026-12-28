CREATE TABLE `saved_prompts` (
	`id` text NOT NULL,
	`owner_user_id` text,
	`repo_id` text,
	`name` text NOT NULL,
	`text` text NOT NULL,
	`revision` integer NOT NULL,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `saved_prompts_pk` PRIMARY KEY(`workspace_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `idx_saved_prompts_place` ON `saved_prompts` (`workspace_id`,`owner_user_id`,`repo_id`);