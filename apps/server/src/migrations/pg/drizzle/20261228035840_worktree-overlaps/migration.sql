CREATE TABLE "issue_overlaps" (
	"issue_id" text COLLATE "C",
	"other_issue_id" text COLLATE "C",
	"files_json" json NOT NULL,
	"file_count" bigint NOT NULL,
	"generated_count" bigint NOT NULL,
	"merge" text COLLATE "C" NOT NULL,
	"cut" boolean NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "issue_overlaps_pk" PRIMARY KEY("workspace_id","issue_id","other_issue_id")
);
--> statement-breakpoint
CREATE TABLE "issue_worktree_changes" (
	"issue_id" text COLLATE "C",
	"changes_json" json NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"compared_at" timestamp(3) with time zone,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "issue_worktree_changes_pk" PRIMARY KEY("workspace_id","issue_id")
);
--> statement-breakpoint
CREATE INDEX "idx_issue_overlaps_other" ON "issue_overlaps" ("workspace_id","other_issue_id");--> statement-breakpoint
ALTER TABLE "issue_overlaps" ADD CONSTRAINT "fk_issue_overlaps_issue_id_issues_id_fk" FOREIGN KEY ("workspace_id","issue_id") REFERENCES "issues"("workspace_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "issue_overlaps" ADD CONSTRAINT "fk_issue_overlaps_other_issue_id_issues_id_fk" FOREIGN KEY ("workspace_id","other_issue_id") REFERENCES "issues"("workspace_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "issue_worktree_changes" ADD CONSTRAINT "fk_issue_worktree_changes_issue_id_issues_id_fk" FOREIGN KEY ("workspace_id","issue_id") REFERENCES "issues"("workspace_id","id") ON DELETE CASCADE;