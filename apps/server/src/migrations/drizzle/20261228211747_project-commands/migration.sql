CREATE TABLE `project_command_approvals` (
	`user_id` text NOT NULL,
	`repo_id` text NOT NULL,
	`hash` text NOT NULL,
	`approved_at` text NOT NULL,
	`scripts` text,
	`workspace_id` text NOT NULL,
	CONSTRAINT `project_command_approvals_pk` PRIMARY KEY(`workspace_id`, `user_id`, `repo_id`, `hash`)
);
--> statement-breakpoint
CREATE TABLE `project_command_overrides` (
	`user_id` text NOT NULL,
	`repo_id` text NOT NULL,
	`overrides` text NOT NULL,
	`updated_at` text NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `project_command_overrides_pk` PRIMARY KEY(`workspace_id`, `user_id`, `repo_id`)
);
