CREATE TABLE `engine_access` (
	`engine_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`engine_id`, `user_id`)
);
--> statement-breakpoint
DROP INDEX `engines_team_id_unique`;--> statement-breakpoint
CREATE INDEX `engines_team_id_idx` ON `engines` (`team_id`);--> statement-breakpoint
ALTER TABLE `team_members` ADD `role` text DEFAULT 'member' NOT NULL;