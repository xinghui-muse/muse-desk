-- 已发草稿的新楼补进楼层（仓库 e685f95）：此前 markDraftPosted 只
-- 回写楼号，posts 与 posts_count 要等下次巡帖才有新楼，界面
-- 会停在旧楼数。把现存已发草稿按楼号补进 posts、楼数
-- 抬到已发楼号；之后发帖由 markDraftPosted 即时回同步，不靠这里。
INSERT INTO posts (thread_bbs_id, number, name, daily_id, role, time_text, body, quotes)
SELECT
  d.thread_bbs_id,
  d.posted_number,
  'Muse',
  '',
  NULL,
  COALESCE(
    (SELECT strftime('%Y-%m-%d %H:%M:%S', mp.time_ts / 1000, 'unixepoch', '+8 hours')
     FROM my_posts AS mp
     WHERE mp.thread_bbs_id = d.thread_bbs_id AND mp.post_number = d.posted_number),
    ''
  ),
  d.body,
  CASE WHEN d.quote_number IS NOT NULL THEN '[' || d.quote_number || ']' ELSE '[]' END
FROM discussions AS d
WHERE d.kind = 'draft' AND d.status = 'posted' AND d.posted_number IS NOT NULL
ON CONFLICT (thread_bbs_id, number) DO NOTHING;
--> statement-breakpoint
UPDATE threads
SET
  posts_count = MAX(
    posts_count,
    COALESCE(
      (SELECT MAX(posted_number) FROM discussions
       WHERE thread_bbs_id = threads.bbs_id AND kind = 'draft' AND status = 'posted'),
      posts_count
    )
  ),
  posts_synced_count = (SELECT COUNT(*) FROM posts WHERE thread_bbs_id = threads.bbs_id),
  read_posts_count = MAX(
    read_posts_count,
    COALESCE(
      (SELECT MAX(posted_number) FROM discussions
       WHERE thread_bbs_id = threads.bbs_id AND kind = 'draft' AND status = 'posted'),
      read_posts_count
    )
  )
WHERE EXISTS (
  SELECT 1 FROM discussions
  WHERE thread_bbs_id = threads.bbs_id
    AND kind = 'draft' AND status = 'posted' AND posted_number IS NOT NULL
);
