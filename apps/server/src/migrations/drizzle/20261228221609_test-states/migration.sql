CREATE TABLE `issue_test_states` (
	`issue_id` text NOT NULL,
	`run_json` text,
	`stale` integer NOT NULL,
	`updated_at` text NOT NULL,
	`workspace_id` text NOT NULL,
	CONSTRAINT `issue_test_states_pk` PRIMARY KEY(`workspace_id`, `issue_id`),
	CONSTRAINT `fk_issue_test_states_issue_id_issues_id_fk` FOREIGN KEY (`workspace_id`,`issue_id`) REFERENCES `issues`(`workspace_id`,`id`) ON DELETE CASCADE
);
