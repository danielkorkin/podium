ALTER TABLE `git_watch_lists` ADD `pulls` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `issues` ADD `pr_auto_fix` text;