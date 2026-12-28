CREATE TABLE consensus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  source_floor INTEGER,
  hint TEXT,
  body TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  distilled_at INTEGER
);
