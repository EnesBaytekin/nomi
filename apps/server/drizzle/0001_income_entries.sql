-- Hand-reviewed. Runs with PRAGMA foreign_keys=OFF (set by runMigrations outside the transaction; a PRAGMA inside the
-- SQL would be a no-op because drizzle wraps all migration files in one transaction).
-- 1. Rebuild categories so the kind CHECK accepts 'income'. expenses is never rebuilt.
CREATE TABLE `__new_categories` (
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`sort_order` integer NOT NULL,
	`kind` text NOT NULL,
	PRIMARY KEY(`user_id`, `id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "categories_kind_check" CHECK(`kind` IN ('spending','investment','income'))
);
--> statement-breakpoint
INSERT INTO `__new_categories`(`user_id`, `id`, `name`, `color`, `sort_order`, `kind`) SELECT `user_id`, `id`, `name`, `color`, `sort_order`, `kind` FROM `categories`;
--> statement-breakpoint
DROP TABLE `categories`;
--> statement-breakpoint
ALTER TABLE `__new_categories` RENAME TO `categories`;
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_user_name_unique` ON `categories` (`user_id`,`name`);
--> statement-breakpoint
-- 2. Direction column on the existing table; existing rows become expenses through the default.
ALTER TABLE `expenses` ADD `direction` text DEFAULT 'expense' NOT NULL CONSTRAINT "expenses_direction_check" CHECK(`direction` IN ('expense','income'));
--> statement-breakpoint
-- 3. Backfill the income category and type for every existing user. A taken name gets a numeric suffix
-- ("Gelir (2)"); archived types count. The user's own rows are never converted.
INSERT INTO `categories`(`user_id`, `id`, `name`, `color`, `sort_order`, `kind`)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100)
SELECT u.id, lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  (SELECT CASE WHEN n.i = 1 THEN 'Gelir' ELSE 'Gelir (' || n.i || ')' END FROM n
      WHERE NOT EXISTS (SELECT 1 FROM categories x WHERE x.user_id = u.id AND x.name = CASE WHEN n.i = 1 THEN 'Gelir' ELSE 'Gelir (' || n.i || ')' END)
      ORDER BY n.i LIMIT 1),
  '#22c55e',
  COALESCE((SELECT MAX(c.sort_order) FROM `categories` c WHERE c.user_id = u.id), -1) + 1,
  'income'
FROM `users` u;
--> statement-breakpoint
INSERT INTO `expense_types`(`user_id`, `id`, `category_id`, `name`, `icon`, `sort_order`, `archived_at`)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100)
SELECT u.id, lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  (SELECT c.id FROM `categories` c WHERE c.user_id = u.id AND c.kind = 'income'),
  (SELECT CASE WHEN n.i = 1 THEN 'Ek gelir' ELSE 'Ek gelir (' || n.i || ')' END FROM n
      WHERE NOT EXISTS (SELECT 1 FROM expense_types x WHERE x.user_id = u.id AND x.name = CASE WHEN n.i = 1 THEN 'Ek gelir' ELSE 'Ek gelir (' || n.i || ')' END)
      ORDER BY n.i LIMIT 1),
  '💵',
  COALESCE((SELECT MAX(t.sort_order) FROM `expense_types` t WHERE t.user_id = u.id), -1) + 1,
  NULL
FROM `users` u;
--> statement-breakpoint
-- 4. Guard: any foreign key violation fails the CHECK, which rolls the whole migration back.
CREATE TABLE `__fk_guard` (`n` integer NOT NULL CHECK(`n` = 0));
--> statement-breakpoint
INSERT INTO `__fk_guard`(`n`) SELECT count(*) FROM pragma_foreign_key_check;
--> statement-breakpoint
DROP TABLE `__fk_guard`;
