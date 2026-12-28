ALTER TABLE discussions ADD COLUMN annotation_floor INTEGER;
--> statement-breakpoint
-- 评注搬出聊天、落到它覆盖的最后一楼下（2026-12-28 他定）。
-- 存量评注没记覆盖到哪楼：按落地时刻回填——评注写下时已经
-- 存在的最后一楼，就是这一批覆盖的末尾（楼层 time_text 全是
-- 北京时间字符串，MuseBBS 带星期括号、25ch/报刊已转同形）。
-- 每帖最新一条另有正式评游标 formal_scored_floor:<id> 是当时
-- 记下的确切末尾，认游标不认推算。推算不出（楼层时间缺失/
-- 评注比所有楼都早）退到主楼，不让评注没处落。
UPDATE discussions
SET annotation_floor = COALESCE(
  (
    SELECT MAX(p.number)
    FROM posts p
    WHERE p.thread_bbs_id = discussions.thread_bbs_id
      AND (
        CAST(
          strftime(
            '%s',
            CASE
              WHEN substr(p.time_text, 11, 1) = '('
                THEN substr(p.time_text, 1, 10) || ' ' || substr(p.time_text, 15, 8)
              WHEN length(p.time_text) >= 19
                THEN substr(p.time_text, 1, 19)
            END
          ) AS INTEGER
        ) - 28800
      ) * 1000 <= discussions.created_at
  ),
  1
)
WHERE kind = 'annotation';
--> statement-breakpoint
UPDATE discussions
SET annotation_floor = CAST(
  (
    SELECT s.value
    FROM settings s
    WHERE s.key = 'formal_scored_floor:' || discussions.thread_bbs_id
  ) AS INTEGER
)
WHERE kind = 'annotation'
  AND EXISTS (
    SELECT 1
    FROM settings s
    WHERE s.key = 'formal_scored_floor:' || discussions.thread_bbs_id
      AND CAST(s.value AS INTEGER) > 0
  )
  AND id = (
    SELECT d2.id
    FROM discussions d2
    WHERE d2.thread_bbs_id = discussions.thread_bbs_id
      AND d2.kind = 'annotation'
    ORDER BY d2.created_at DESC, d2.id DESC
    LIMIT 1
  );
--> statement-breakpoint
-- 锚点至少盖住评注自己提到的最后一楼：个别评注落地时刻早于
-- 它评的那几楼的缓存时间（先读到、先评、楼后落地），按时刻
-- 推算会落到它谈的楼上面。#N 楼引用逐个拆出来取最大。
WITH RECURSIVE refs(id, rest, ref) AS (
  SELECT id, body, 0 FROM discussions WHERE kind = 'annotation'
  UNION ALL
  SELECT
    id,
    substr(rest, instr(rest, '#') + 1),
    CASE
      WHEN CAST(substr(rest, instr(rest, '#') + 1) AS INTEGER) > 0
        AND substr(rest, instr(rest, '#') + 1, 1) GLOB '[0-9]'
        AND substr(
              substr(rest, instr(rest, '#') + 1),
              length(CAST(CAST(substr(rest, instr(rest, '#') + 1) AS INTEGER) AS TEXT)) + 1,
              2
            ) IN (' 楼', '楼 ')
      THEN CAST(substr(rest, instr(rest, '#') + 1) AS INTEGER)
      ELSE 0
    END
  FROM refs
  WHERE instr(rest, '#') > 0
)
UPDATE discussions
SET annotation_floor = (
  SELECT MAX(ref) FROM refs WHERE refs.id = discussions.id
)
WHERE kind = 'annotation'
  AND EXISTS (
    SELECT 1 FROM refs
    WHERE refs.id = discussions.id AND refs.ref > discussions.annotation_floor
  );
