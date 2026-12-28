ALTER TABLE `session_activity` ADD `person_typed_at` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `person_wrote_first` integer DEFAULT 0 NOT NULL;