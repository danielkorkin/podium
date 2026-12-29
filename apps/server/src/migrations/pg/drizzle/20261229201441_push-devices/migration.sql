CREATE TABLE "push_devices" (
	"sign_in_id" text COLLATE "C",
	"user_id" text COLLATE "C" NOT NULL,
	"bundle_id" text COLLATE "C" NOT NULL,
	"environment" text COLLATE "C" NOT NULL,
	"private" boolean NOT NULL,
	"device_token" text COLLATE "C",
	"start_token" text COLLATE "C",
	"activity_id" text COLLATE "C",
	"activity_token" text COLLATE "C",
	"activity_started_at" bigint,
	"start_claimed_at" bigint,
	"burst_used" boolean NOT NULL,
	"quiet_since" bigint,
	"waiting_seen_at" bigint NOT NULL,
	"waiting_seen" bigint NOT NULL,
	"sent_hash" text COLLATE "C",
	"sent_attention" text COLLATE "C",
	"sent_at" bigint,
	"hold_until" bigint,
	"registered_at" bigint NOT NULL,
	"workspace_id" text COLLATE "C",
	CONSTRAINT "push_devices_pk" PRIMARY KEY("workspace_id","sign_in_id")
);
--> statement-breakpoint
CREATE INDEX "idx_push_devices_user" ON "push_devices" ("workspace_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_push_devices_device_token" ON "push_devices" ("workspace_id","device_token");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_push_devices_start_token" ON "push_devices" ("workspace_id","start_token");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_push_devices_activity_token" ON "push_devices" ("workspace_id","activity_token");