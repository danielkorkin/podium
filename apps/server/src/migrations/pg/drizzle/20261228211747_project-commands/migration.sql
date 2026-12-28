CREATE TABLE "project_command_approvals" (
	"user_id" text COLLATE "C",
	"repo_id" text COLLATE "C",
	"hash" text COLLATE "C",
	"approved_at" timestamp(3) with time zone NOT NULL,
	"scripts" json,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "project_command_approvals_pk" PRIMARY KEY("workspace_id","user_id","repo_id","hash")
);
--> statement-breakpoint
CREATE TABLE "project_command_overrides" (
	"user_id" text COLLATE "C",
	"repo_id" text COLLATE "C",
	"overrides" json NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "project_command_overrides_pk" PRIMARY KEY("workspace_id","user_id","repo_id")
);
