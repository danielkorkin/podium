ALTER TABLE "git_watch_lists" ADD COLUMN "pulls" text COLLATE "C" DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "issues" ADD COLUMN "pr_auto_fix" json;