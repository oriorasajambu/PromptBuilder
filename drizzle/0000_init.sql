CREATE TABLE `auth_tokens` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`user_id` int unsigned NOT NULL,
	`purpose` enum('invite','reset') NOT NULL,
	`token_hash` char(64) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`used_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `auth_tokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `auth_tokens_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `blocks` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`kind` enum('shot','pose','gesture','expression','background','outfit') NOT NULL,
	`group_id` int unsigned,
	`slug` varchar(191) NOT NULL,
	`code` varchar(8),
	`title` varchar(150) NOT NULL,
	`description` text NOT NULL,
	`payload` json NOT NULL,
	`sort` smallint unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`deleted_at` datetime(3),
	CONSTRAINT `blocks_id` PRIMARY KEY(`id`),
	CONSTRAINT `blocks_slug_unique` UNIQUE(`slug`),
	CONSTRAINT `blocks_code_unique` UNIQUE(`code`)
);
--> statement-breakpoint
CREATE TABLE `characters` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`user_id` int unsigned NOT NULL,
	`name` varchar(100) NOT NULL,
	`gender` enum('female','male') NOT NULL,
	`hair` varchar(300) NOT NULL,
	`eyes` varchar(300) NOT NULL,
	`extra_tags` text NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`deleted_at` datetime(3),
	CONSTRAINT `characters_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `content_groups` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`kind` enum('location','outfit') NOT NULL,
	`gender` enum('female','male'),
	`slug` varchar(191) NOT NULL,
	`title` varchar(150) NOT NULL,
	`sort` smallint unsigned NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`deleted_at` datetime(3),
	CONSTRAINT `content_groups_id` PRIMARY KEY(`id`),
	CONSTRAINT `content_groups_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
CREATE TABLE `images` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`source` enum('static','upload') NOT NULL,
	`path` varchar(100) NOT NULL,
	`width` smallint unsigned NOT NULL,
	`height` smallint unsigned NOT NULL,
	`block_id` int unsigned,
	`is_primary` boolean NOT NULL DEFAULT false,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`deleted_at` datetime(3),
	CONSTRAINT `images_id` PRIMARY KEY(`id`),
	CONSTRAINT `images_source_path_idx` UNIQUE(`source`,`path`)
);
--> statement-breakpoint
CREATE TABLE `login_attempts` (
	`key` char(64) NOT NULL,
	`attempts` int unsigned NOT NULL,
	`window_started_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `login_attempts_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `saved_prompts` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`user_id` int unsigned NOT NULL,
	`title` varchar(150) NOT NULL,
	`shot_id` int unsigned,
	`pose_id` int unsigned,
	`gesture_id` int unsigned,
	`expression_id` int unsigned,
	`outfit_id` int unsigned,
	`background_id` int unsigned,
	`character` json NOT NULL,
	`extra_tags` text NOT NULL,
	`negative_prompt` text NOT NULL,
	`mode` enum('auto','custom') NOT NULL DEFAULT 'auto',
	`custom_text` mediumtext,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`deleted_at` datetime(3),
	CONSTRAINT `saved_prompts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` char(64) NOT NULL,
	`user_id` int unsigned NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `sessions_token_hash` PRIMARY KEY(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` int unsigned AUTO_INCREMENT NOT NULL,
	`email` varchar(254) NOT NULL,
	`name` varchar(100) NOT NULL,
	`password_hash` varchar(255),
	`role` enum('user','admin') NOT NULL DEFAULT 'user',
	`last_sign_in_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`deleted_at` datetime(3),
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
ALTER TABLE `auth_tokens` ADD CONSTRAINT `auth_tokens_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `blocks` ADD CONSTRAINT `blocks_group_id_content_groups_id_fk` FOREIGN KEY (`group_id`) REFERENCES `content_groups`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `characters` ADD CONSTRAINT `characters_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `images` ADD CONSTRAINT `images_block_id_blocks_id_fk` FOREIGN KEY (`block_id`) REFERENCES `blocks`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_prompts` ADD CONSTRAINT `saved_prompts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_prompts` ADD CONSTRAINT `saved_prompts_shot_id_blocks_id_fk` FOREIGN KEY (`shot_id`) REFERENCES `blocks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_prompts` ADD CONSTRAINT `saved_prompts_pose_id_blocks_id_fk` FOREIGN KEY (`pose_id`) REFERENCES `blocks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_prompts` ADD CONSTRAINT `saved_prompts_gesture_id_blocks_id_fk` FOREIGN KEY (`gesture_id`) REFERENCES `blocks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_prompts` ADD CONSTRAINT `saved_prompts_expression_id_blocks_id_fk` FOREIGN KEY (`expression_id`) REFERENCES `blocks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_prompts` ADD CONSTRAINT `saved_prompts_outfit_id_blocks_id_fk` FOREIGN KEY (`outfit_id`) REFERENCES `blocks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `saved_prompts` ADD CONSTRAINT `saved_prompts_background_id_blocks_id_fk` FOREIGN KEY (`background_id`) REFERENCES `blocks`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `blocks_kind_idx` ON `blocks` (`kind`);--> statement-breakpoint
CREATE INDEX `saved_prompts_user_idx` ON `saved_prompts` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `sessions_expires_idx` ON `sessions` (`expires_at`);