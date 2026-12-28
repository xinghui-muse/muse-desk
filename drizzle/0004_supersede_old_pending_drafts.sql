-- 同一帖只留最新一版草稿等点头（仓库 3443b6e）：清理现存数据，
-- 每帖待处理草稿（pending / failed）只留 id 最大的一版，其余标
-- discarded、按钮消失。255 帖点评出新稿后旧稿按钮还在，就是这批。
UPDATE discussions
SET status = 'discarded'
WHERE kind = 'draft'
  AND status IN ('pending', 'failed')
  AND EXISTS (
    SELECT 1 FROM discussions AS newer
    WHERE newer.thread_bbs_id = discussions.thread_bbs_id
      AND newer.kind = 'draft'
      AND newer.status IN ('pending', 'failed')
      AND newer.id > discussions.id
  );
