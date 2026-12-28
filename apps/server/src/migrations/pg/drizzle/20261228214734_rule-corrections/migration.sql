CREATE TABLE "rule_correction_sessions" (
	"correction_id" text COLLATE "C",
	"session_id" text COLLATE "C",
	"at" timestamp(3) with time zone NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "rule_correction_sessions_pk" PRIMARY KEY("workspace_id","correction_id","session_id")
);
--> statement-breakpoint
CREATE TABLE "rule_corrections" (
	"id" text COLLATE "C",
	"owner_user_id" text COLLATE "C" NOT NULL,
	"repo_id" text COLLATE "C" NOT NULL,
	"text" text COLLATE "C" NOT NULL,
	"normalized" text COLLATE "C" NOT NULL,
	"status" text COLLATE "C" NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"settled_at" timestamp(3) with time zone,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "rule_corrections_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE INDEX "idx_rule_correction_sessions_session" ON "rule_correction_sessions" ("workspace_id","session_id");--> statement-breakpoint
CREATE INDEX "idx_rule_corrections_owner" ON "rule_corrections" ("workspace_id","owner_user_id","repo_id");