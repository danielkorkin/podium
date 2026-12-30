CREATE TABLE "monitor_command_approvals" (
	"user_id" text COLLATE "C",
	"hash" text COLLATE "C",
	"machine_id" text COLLATE "C" NOT NULL,
	"folder" text COLLATE "C" NOT NULL,
	"command" text COLLATE "C" NOT NULL,
	"every_ms" bigint NOT NULL,
	"approved_at" timestamp(3) with time zone NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "monitor_command_approvals_pk" PRIMARY KEY("workspace_id","user_id","hash")
);
--> statement-breakpoint
CREATE TABLE "monitor_commands" (
	"monitor_id" text COLLATE "C",
	"user_id" text COLLATE "C" NOT NULL,
	"machine_id" text COLLATE "C" NOT NULL,
	"folder" text COLLATE "C" NOT NULL,
	"command" text COLLATE "C" NOT NULL,
	"every_ms" bigint NOT NULL,
	"hash" text COLLATE "C" NOT NULL,
	"request_id" text COLLATE "C",
	"command_id" text COLLATE "C",
	"next_at" bigint,
	"result_hash" text COLLATE "C",
	"matched" boolean DEFAULT false NOT NULL,
	"failures" bigint DEFAULT 0 NOT NULL,
	"outcome" text COLLATE "C",
	"output" text COLLATE "C",
	"ran_at" timestamp(3) with time zone,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "monitor_commands_pk" PRIMARY KEY("workspace_id","monitor_id")
);
--> statement-breakpoint
CREATE TABLE "monitor_notices" (
	"monitor_id" text COLLATE "C",
	"occurrence" text COLLATE "C",
	"subscriber_kind" text COLLATE "C" NOT NULL,
	"subscriber_id" text COLLATE "C" NOT NULL,
	"event" text COLLATE "C" NOT NULL,
	"text" text COLLATE "C" NOT NULL,
	"private_to_user_id" text COLLATE "C",
	"session_id" text COLLATE "C",
	"issue_id" text COLLATE "C",
	"caused_by_session_id" text COLLATE "C",
	"at" timestamp(3) with time zone NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"due_at" timestamp(3) with time zone NOT NULL,
	"hourly" boolean DEFAULT false NOT NULL,
	"state" text COLLATE "C" NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "monitor_notices_pk" PRIMARY KEY("workspace_id","monitor_id","occurrence")
);
--> statement-breakpoint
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
ALTER TABLE "subscriptions" ADD COLUMN "filter_json" json;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "once" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "expires_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "group_ms" bigint;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "wake" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "note" text COLLATE "C";--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "created_by_session_id" text COLLATE "C";--> statement-breakpoint
CREATE INDEX "idx_monitor_commands_content" ON "monitor_commands" ("workspace_id","user_id","hash");--> statement-breakpoint
CREATE INDEX "idx_monitor_notices_subscriber" ON "monitor_notices" ("workspace_id","subscriber_id","state","due_at");--> statement-breakpoint
CREATE INDEX "idx_monitor_notices_recent" ON "monitor_notices" ("workspace_id","monitor_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_overseer_entries_run" ON "overseer_entries" ("workspace_id","run_id","owner_user_id","id");--> statement-breakpoint
CREATE INDEX "idx_overseer_runs_owner" ON "overseer_runs" ("workspace_id","owner_user_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "overseer_runs_one_open" ON "overseer_runs" ("workspace_id","owner_user_id") WHERE "ended_at" IS NULL;--> statement-breakpoint
ALTER TABLE "monitor_commands" ADD CONSTRAINT "fk_monitor_commands_monitor_id_subscriptions_id_fk" FOREIGN KEY ("workspace_id","monitor_id") REFERENCES "subscriptions"("workspace_id","id") ON DELETE CASCADE;