CREATE TABLE chat_timing_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  turn_id TEXT NOT NULL DEFAULT '',
  bbs_id INTEGER,
  stage TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  dur_ms REAL,
  chars INTEGER,
  meta TEXT
);
--> statement-breakpoint
CREATE INDEX chat_timing_events_turn_idx ON chat_timing_events (turn_id, at_ms);
--> statement-breakpoint
CREATE INDEX chat_timing_events_at_idx ON chat_timing_events (at_ms);
