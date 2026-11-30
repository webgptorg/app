-- Access moves from the team to each project (ADR 0026): a v1 team has at most one engine, so each member's access to
-- the team is their access to that engine. `none` is no row.
INSERT INTO `engine_access` (`engine_id`, `user_id`, `access`, `updated_at`)
	SELECT `engines`.`engine_id`, `team_members`.`user_id`, `team_members`.`access`, `team_members`.`created_at`
	FROM `team_members` INNER JOIN `engines` ON `engines`.`team_id` = `team_members`.`team_id`
	WHERE `team_members`.`access` <> 'none'
	ON CONFLICT DO NOTHING;
