ALTER TABLE "session_activity" ADD COLUMN "person_typed_at" timestamp(3) with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "person_wrote_first" boolean DEFAULT false NOT NULL;