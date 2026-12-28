CREATE TABLE sources (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fetched_at INTEGER,
  last_error TEXT,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
ALTER TABLE threads ADD COLUMN source TEXT NOT NULL DEFAULT 'bbs';
--> statement-breakpoint
ALTER TABLE threads ADD COLUMN source_name TEXT;
--> statement-breakpoint
ALTER TABLE threads ADD COLUMN url TEXT;
--> statement-breakpoint
ALTER TABLE threads ADD COLUMN external_id TEXT;
--> statement-breakpoint
INSERT OR IGNORE INTO sources (id, kind, name, url, enabled, created_at) VALUES
  ('bbs', 'bbs', 'MuseBBS', '', 1, 1798371650000),
  ('rss:hacker-news', 'rss', 'Hacker News', 'https://news.ycombinator.com/rss', 1, 1798371650001),
  ('rss:sspai', 'rss', '少数派', 'https://sspai.com/feed', 1, 1798371650002),
  ('rss:mit-tech-review', 'rss', 'MIT Technology Review', 'https://www.technologyreview.com/feed/', 1, 1798371650003);
