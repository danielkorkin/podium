CREATE TABLE "overseer_entries" (
	"id" text COLLATE "C",
	"run_id" text COLLATE "C" NOT NULL,
	"owner_user_id" text COLLATE "C" NOT NULL,
	"kind" text COLLATE "C" NOT NULL,
	"body" text COLLATE "C" NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"session_id" text COLLATE "C",
	"issue_id" text COLLATE "C",
	"prompt_id" text COLLATE "C",
	"needs" text COLLATE "C",
	"why" text COLLATE "C",
	"options_json" json,
	"state" text COLLATE "C",
	"answer" text COLLATE "C",
	"settled_at" timestamp(3) with time zone,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "overseer_entries_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE TABLE "overseer_runs" (
	"id" text COLLATE "C",
	"owner_user_id" text COLLATE "C" NOT NULL,
	"started_at" timestamp(3) with time zone NOT NULL,
	"session_id" text COLLATE "C",
	"starts" bigint DEFAULT 0 NOT NULL,
	"session_started_at" timestamp(3) with time zone,
	"handover_asked_at" timestamp(3) with time zone,
	"ended_at" timestamp(3) with time zone,
	"handover" text COLLATE "C",
	"handover_source" text COLLATE "C",
	"workspace_id" text COLLATE "C",
	CONSTRAINT "overseer_runs_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "role" text COLLATE "C";--> statement-breakpoint
CREATE INDEX "idx_overseer_entries_run" ON "overseer_entries" ("workspace_id","run_id","owner_user_id","id");--> statement-breakpoint
CREATE INDEX "idx_overseer_runs_owner" ON "overseer_runs" ("workspace_id","owner_user_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "overseer_runs_one_open" ON "overseer_runs" ("workspace_id","owner_user_id") WHERE "ended_at" IS NULL;