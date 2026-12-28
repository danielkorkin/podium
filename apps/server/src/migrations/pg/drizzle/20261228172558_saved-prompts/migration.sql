CREATE TABLE "saved_prompts" (
	"id" text COLLATE "C",
	"owner_user_id" text COLLATE "C",
	"repo_id" text COLLATE "C",
	"name" text COLLATE "C" NOT NULL,
	"text" text COLLATE "C" NOT NULL,
	"revision" bigint NOT NULL,
	"created_by" text COLLATE "C" NOT NULL,
	"updated_by" text COLLATE "C" NOT NULL,
	"created_at" timestamp(3) with time zone NOT NULL,
	"updated_at" timestamp(3) with time zone NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "saved_prompts_pk" PRIMARY KEY("workspace_id","id")
);
--> statement-breakpoint
CREATE INDEX "idx_saved_prompts_place" ON "saved_prompts" ("workspace_id","owner_user_id","repo_id");