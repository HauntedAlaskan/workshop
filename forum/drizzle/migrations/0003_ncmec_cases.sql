CREATE TABLE `ncmec_cases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`post_id` integer NOT NULL,
	`thread_id` integer NOT NULL,
	`subject_user_id` integer NOT NULL,
	`flagged_by` integer NOT NULL,
	`flagged_at` integer NOT NULL,
	`mod_notes` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`ban_applied` integer DEFAULT false NOT NULL,
	`previous_post_status` text NOT NULL,
	`previous_thread_status` text,
	`evidence` text NOT NULL,
	`cybertip_report_id` text,
	`filed_at` integer,
	`filed_by` integer,
	`preserve_until` integer,
	`decline_reason` text DEFAULT '' NOT NULL,
	`handled_by` integer,
	`handled_at` integer
);
--> statement-breakpoint
CREATE INDEX `ncmec_cases_status_idx` ON `ncmec_cases` (`status`,`flagged_at`);--> statement-breakpoint
CREATE INDEX `ncmec_cases_post_idx` ON `ncmec_cases` (`post_id`);