-- 恢复一条被误标撤销的已提炼共识（过期/撤销分状态之前，面板
-- 「过期了」与撤销共用 dismissed，点了就消失且不可恢复；内容
-- 本身没问题、记忆文件里还在，恢复为已记住 distilled）。条件
-- 写死这一条，且同帖同提议已有未撤销条目时不重复恢复。
UPDATE consensus SET status = 'distilled'
WHERE id = 2 AND thread_id = 384 AND status = 'dismissed' AND body IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM consensus other
    WHERE other.thread_id = 384 AND other.hint = consensus.hint
      AND other.id != consensus.id AND other.status != 'dismissed'
  );
