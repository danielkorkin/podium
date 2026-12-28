CREATE TABLE "issue_test_states" (
	"issue_id" text COLLATE "C",
	"run_json" json,
	"stale" boolean NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "issue_test_states_pk" PRIMARY KEY("workspace_id","issue_id")
);
--> statement-breakpoint
ALTER TABLE "issue_test_states" ADD CONSTRAINT "fk_issue_test_states_issue_id_issues_id_fk" FOREIGN KEY ("workspace_id","issue_id") REFERENCES "issues"("workspace_id","id") ON DELETE CASCADE;