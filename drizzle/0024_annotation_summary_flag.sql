ALTER TABLE discussions ADD COLUMN annotation_summary INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
-- 批总结标记回填（2026-12-29 他定批总结前面加横线区隔、与逐楼
-- 短评拉开）：两层评注落地时没记哪条是批总结，存量行按落地批次
-- 推——逐楼短评与批总结同一趟连续落库（毫秒级间隔，批总结排在
-- 最后），所以同一帖里紧跟着还有下一条评注（60 秒内）的不是批
-- 总结；孤条与每批末条是批总结。两层之前的存量评注整批一条、
-- 本来就是批总结，批次相隔数小时，同样认得出。整批只有一条逐
-- 楼短评、没写总结的会被认成批总结——那种批罕见，多一条横线
-- 不伤阅读；新落地的行由服务端写准标记，不再靠推。
UPDATE discussions
SET annotation_summary = 1
WHERE kind = 'annotation'
  AND NOT EXISTS (
    SELECT 1
    FROM discussions d2
    WHERE d2.thread_bbs_id = discussions.thread_bbs_id
      AND d2.kind = 'annotation'
      AND d2.id > discussions.id
      AND d2.created_at - discussions.created_at BETWEEN 0 AND 60000
  );
