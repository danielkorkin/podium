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
ALTER TABLE "subscriptions" ADD COLUMN "filter_json" json;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "once" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "expires_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "group_ms" bigint;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "wake" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "note" text COLLATE "C";--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "created_by_session_id" text COLLATE "C";--> statement-breakpoint
CREATE INDEX "idx_monitor_notices_subscriber" ON "monitor_notices" ("workspace_id","subscriber_id","state","due_at");--> statement-breakpoint
CREATE INDEX "idx_monitor_notices_recent" ON "monitor_notices" ("workspace_id","monitor_id","created_at");