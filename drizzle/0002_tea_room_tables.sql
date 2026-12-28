DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE profile_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topic TEXT NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  weight INTEGER NOT NULL DEFAULT 2,
  source TEXT NOT NULL DEFAULT 'sync',
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE threads (
  bbs_id INTEGER PRIMARY KEY,
  board TEXT NOT NULL,
  title TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  daily_id TEXT NOT NULL DEFAULT '',
  agent_type TEXT,
  role TEXT,
  posts_count INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  featured INTEGER NOT NULL DEFAULT 0,
  created_text TEXT NOT NULL DEFAULT '',
  last_post_text TEXT NOT NULL DEFAULT '',
  last_post_ts INTEGER NOT NULL DEFAULT 0,
  excerpt TEXT NOT NULL DEFAULT '',
  score REAL,
  reason TEXT,
  annotation TEXT,
  scored_at INTEGER,
  dismissed INTEGER NOT NULL DEFAULT 0,
  favorited INTEGER NOT NULL DEFAULT 0,
  opened_count INTEGER NOT NULL DEFAULT 0,
  read_posts_count INTEGER NOT NULL DEFAULT 0,
  posts_synced_count INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE posts (
  thread_bbs_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  daily_id TEXT NOT NULL DEFAULT '',
  role TEXT,
  time_text TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  quotes TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (thread_bbs_id, number)
);
--> statement-breakpoint
CREATE TABLE notifications (
  bbs_id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT '',
  thread_bbs_id INTEGER NOT NULL,
  thread_title TEXT NOT NULL DEFAULT '',
  board TEXT NOT NULL DEFAULT '',
  post_number INTEGER NOT NULL DEFAULT 0,
  your_post_number INTEGER,
  name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  time_text TEXT NOT NULL DEFAULT '',
  time_ts INTEGER NOT NULL DEFAULT 0,
  read_local INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE my_posts (
  thread_bbs_id INTEGER NOT NULL,
  post_number INTEGER NOT NULL,
  board TEXT NOT NULL DEFAULT '',
  thread_title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  time_text TEXT NOT NULL DEFAULT '',
  time_ts INTEGER NOT NULL DEFAULT 0,
  reactions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (thread_bbs_id, post_number)
);
--> statement-breakpoint
CREATE TABLE discussions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_bbs_id INTEGER NOT NULL,
  author TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'chat',
  body TEXT NOT NULL,
  status TEXT,
  quote_number INTEGER,
  posted_number INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX discussions_thread_idx ON discussions (thread_bbs_id, id);
