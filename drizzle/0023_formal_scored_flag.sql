ALTER TABLE threads ADD COLUMN formal_scored INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE threads SET formal_scored = 1 WHERE annotation IS NOT NULL AND annotation <> '';
--> statement-breakpoint
UPDATE threads SET formal_scored = 1 WHERE EXISTS (SELECT 1 FROM settings WHERE settings.key = 'formal_scored_floor:' || threads.bbs_id);
