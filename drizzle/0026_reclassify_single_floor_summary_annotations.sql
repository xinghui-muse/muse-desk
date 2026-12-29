WITH RECURSIVE refs(id, rest, ref) AS (
  SELECT id, body, 0
  FROM discussions
  WHERE kind = 'annotation' AND annotation_summary = 1
  UNION ALL
  SELECT
    id,
    substr(rest, instr(rest, '#') + 1),
    CASE
      WHEN substr(rest, instr(rest, '#') + 1, 1) GLOB '[0-9]'
        AND (
          substr(
            substr(rest, instr(rest, '#') + 1),
            length(CAST(CAST(substr(rest, instr(rest, '#') + 1) AS INTEGER) AS TEXT)) + 1,
            1
          ) = '楼'
          OR substr(
            substr(rest, instr(rest, '#') + 1),
            length(CAST(CAST(substr(rest, instr(rest, '#') + 1) AS INTEGER) AS TEXT)) + 1,
            2
          ) = ' 楼'
        )
      THEN CAST(substr(rest, instr(rest, '#') + 1) AS INTEGER)
      ELSE 0
    END
  FROM refs
  WHERE instr(rest, '#') > 0
),
single_focus AS (
  SELECT d.id AS id
  FROM discussions d
  WHERE d.kind = 'annotation'
    AND d.annotation_summary = 1
    AND d.annotation_floor IS NOT NULL
    AND (
      (
        (d.body GLOB '这一批就 #[0-9]* 楼*'
         OR d.body GLOB '这一批只有 #[0-9]* 楼*')
        AND CAST(substr(d.body, instr(d.body, '#') + 1) AS INTEGER)
              = d.annotation_floor
      )
      OR (
        EXISTS (
          SELECT 1 FROM refs
          WHERE refs.id = d.id AND refs.ref = d.annotation_floor
        )
        AND NOT EXISTS (
          SELECT 1 FROM refs
          WHERE refs.id = d.id
            AND refs.ref > 0
            AND refs.ref <> d.annotation_floor
        )
      )
    )
)
UPDATE discussions
SET annotation_summary = 0
WHERE id IN (SELECT id FROM single_focus);
-- 单楼评注认回逐楼（2026-12-29 他截图问单贴显示，#149 单楼
-- 评注前面带了批总结淡线）：批总结只认跨两楼以上的批，识别
-- 口径在服务端落库处定死（按这一趟评的楼层跨度标
-- annotation_summary，单楼一批的 summary 标 0 不带线）。存
-- 量行没有批跨度账，按正文焦点认：全文提到的楼只有一个、
-- 且就是它挂的那一楼——它评的就是这一楼，别的楼没提，前面
-- 那条收束上文的线是误标（迁移 0025 只认正文以「#N 楼」开
-- 场的，漏了「哼，……。#149 楼说……」这类）。模型自报
-- 「这一批就/只有 #N 楼」的同理，哪怕正文顺带提了旧楼作上
-- 下文。真批总结（提到多个楼、或焦点不在挂的那楼、或整串
-- 总结不提楼号）不动；正文与落点一字不改，只清标记。
