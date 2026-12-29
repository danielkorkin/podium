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
CREATE INDEX "idx_monitor_commands_content" ON "monitor_commands" ("workspace_id","user_id","hash");--> statement-breakpoint
ALTER TABLE "monitor_commands" ADD CONSTRAINT "fk_monitor_commands_monitor_id_subscriptions_id_fk" FOREIGN KEY ("workspace_id","monitor_id") REFERENCES "subscriptions"("workspace_id","id") ON DELETE CASCADE;