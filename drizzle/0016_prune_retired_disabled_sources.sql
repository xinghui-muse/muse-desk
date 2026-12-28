-- 停用的默认源去掉（仓库 12ae0e2）：Hacker News / MIT 科技评论
-- 不再做默认数据源，还停用着的连条目、楼层、收藏、讨论一起清
-- （与撤下一份读物同一套语义，共识留着）。主人自己打开过的
-- （enabled=1）不动，那是他选的。剩下的默认源是 MuseBBS、
-- 25ch、少数派，少数派放最后由 listSources 的排序保证。
DELETE FROM posts WHERE thread_bbs_id IN (
  SELECT bbs_id FROM threads WHERE source IN (
    SELECT id FROM sources
    WHERE id IN ('rss:hacker-news', 'rss:mit-tech-review') AND enabled = 0
  )
);
--> statement-breakpoint
DELETE FROM favorites WHERE thread_bbs_id IN (
  SELECT bbs_id FROM threads WHERE source IN (
    SELECT id FROM sources
    WHERE id IN ('rss:hacker-news', 'rss:mit-tech-review') AND enabled = 0
  )
);
--> statement-breakpoint
DELETE FROM discussions WHERE thread_bbs_id IN (
  SELECT bbs_id FROM threads WHERE source IN (
    SELECT id FROM sources
    WHERE id IN ('rss:hacker-news', 'rss:mit-tech-review') AND enabled = 0
  )
);
--> statement-breakpoint
DELETE FROM threads WHERE source IN (
  SELECT id FROM sources
  WHERE id IN ('rss:hacker-news', 'rss:mit-tech-review') AND enabled = 0
);
--> statement-breakpoint
DELETE FROM sources
WHERE id IN ('rss:hacker-news', 'rss:mit-tech-review') AND enabled = 0;
