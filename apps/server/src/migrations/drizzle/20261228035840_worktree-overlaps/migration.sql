CREATE TABLE `issue_overlaps` (
	`issue_id` text NOT NULL,
	`other_issue_id` text NOT NULL,
	`files_json` text NOT NULL,
	`file_count` integer NOT NULL,
	`generated_count` integer NOT NULL,
	`merge` text NOT NULL,
	`cut` integer NOT NULL,
	`updated_at` text NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `issue_overlaps_pk` PRIMARY KEY(`workspace_id`, `issue_id`, `other_issue_id`),
	CONSTRAINT `fk_issue_overlaps_issue_id_issues_id_fk` FOREIGN KEY (`workspace_id`,`issue_id`) REFERENCES `issues`(`workspace_id`,`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_issue_overlaps_other_issue_id_issues_id_fk` FOREIGN KEY (`workspace_id`,`other_issue_id`) REFERENCES `issues`(`workspace_id`,`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `issue_worktree_changes` (
	`issue_id` text NOT NULL,
	`changes_json` text NOT NULL,
	`updated_at` text NOT NULL,
	`compared_at` text,
	`workspace_id` text NOT NULL,
	CONSTRAINT `issue_worktree_changes_pk` PRIMARY KEY(`workspace_id`, `issue_id`),
	CONSTRAINT `fk_issue_worktree_changes_issue_id_issues_id_fk` FOREIGN KEY (`workspace_id`,`issue_id`) REFERENCES `issues`(`workspace_id`,`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_issue_overlaps_other` ON `issue_overlaps` (`workspace_id`,`other_issue_id`);