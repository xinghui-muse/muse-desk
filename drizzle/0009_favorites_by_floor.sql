CREATE TABLE favorites (
  thread_bbs_id INTEGER NOT NULL,
  floor INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (thread_bbs_id, floor)
);
--> statement-breakpoint
INSERT OR IGNORE INTO favorites (thread_bbs_id, floor, created_at)
SELECT bbs_id, 0, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM threads WHERE favorited = 1;
