CREATE TABLE `recent_recipients` (
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`last_used_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `email`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `recent_recipients` (`user_id`, `email`, `last_used_at`)
SELECT t.`owner_id`, r.`email`, max(t.`created_at`)
FROM `transfer_recipients` r JOIN `transfers` t ON t.`id` = r.`transfer_id`
WHERE t.`status` <> 'uploading'
GROUP BY t.`owner_id`, r.`email`;
