ALTER TABLE discussions ADD COLUMN turn_id TEXT;
--> statement-breakpoint
ALTER TABLE discussions ADD COLUMN turn_seq INTEGER;
--> statement-breakpoint
ALTER TABLE discussions ADD COLUMN more_coming INTEGER NOT NULL DEFAULT 0;
