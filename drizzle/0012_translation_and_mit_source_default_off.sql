ALTER TABLE threads ADD COLUMN title_zh TEXT;
--> statement-breakpoint
ALTER TABLE threads ADD COLUMN excerpt_zh TEXT;
--> statement-breakpoint
UPDATE sources SET name = 'MIT 科技评论', enabled = 0 WHERE id = 'rss:mit-tech-review';
--> statement-breakpoint
UPDATE threads SET source_name = 'MIT 科技评论', board = 'rss:mit-tech-review' WHERE source = 'rss:mit-tech-review';
