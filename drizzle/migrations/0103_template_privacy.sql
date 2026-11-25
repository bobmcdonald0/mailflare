-- Composer templates are private to their author. Existing templates are hidden from other readers of a shared mailbox, and the JMAP change floor is raised so synced clients resync.
UPDATE `messages` SET `private_draft` = 1 WHERE `status` = 'template';--> statement-breakpoint
UPDATE `jmap_change_floor` SET `seq` = max(seq, COALESCE((SELECT max(seq) FROM jmap_changes), 0)) WHERE `id` = 1;
