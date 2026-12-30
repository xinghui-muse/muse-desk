ALTER TABLE discussions ADD COLUMN gate_supplement INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE discussions ADD COLUMN gate_pending INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE gate_checks (
  thread_bbs_id INTEGER NOT NULL,
  turn_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  assertions TEXT NOT NULL DEFAULT '[]',
  strictness TEXT,
  judged_ms INTEGER,
  outcome TEXT NOT NULL,
  supplement_seq INTEGER,
  supplement_kind TEXT,
  created_at INTEGER NOT NULL,
  outcome_at INTEGER,
  PRIMARY KEY (thread_bbs_id, turn_id, seq)
);
