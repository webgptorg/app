CREATE TABLE `engine_tombstones` (
	`engine_id` text PRIMARY KEY NOT NULL,
	`public_key` text NOT NULL,
	`hostname` text NOT NULL,
	`removed_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `engine_tombstones_public_key_unique` ON `engine_tombstones` (`public_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `engine_tombstones_hostname_unique` ON `engine_tombstones` (`hostname`);--> statement-breakpoint
CREATE TABLE `unlink_nonces` (
	`engine_id` text NOT NULL,
	`nonce` text NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`engine_id`, `nonce`)
);
--> statement-breakpoint
CREATE INDEX `unlink_nonces_expires_at_idx` ON `unlink_nonces` (`expires_at`);--> statement-breakpoint
ALTER TABLE `org_audit_log` ADD `actor_kind` text DEFAULT 'user' NOT NULL;--> statement-breakpoint
-- ADR 0028: an owner's revocation is a removal now, and every removed engine's identity is kept for good.
UPDATE `engines` SET `status_reason` = 'removed' WHERE `status` = 'suspended' AND `status_reason` = 'owner-revoked';--> statement-breakpoint
INSERT INTO `engine_tombstones` (`engine_id`, `public_key`, `hostname`, `removed_at`)
	SELECT `engine_id`, `public_key`, `hostname`, `updated_at` FROM `engines`
	WHERE `status` = 'suspended' AND `status_reason` = 'removed'
	ON CONFLICT DO NOTHING;
