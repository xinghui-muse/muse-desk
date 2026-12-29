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
),
matched AS (
  SELECT
    d.id AS id,
    CAST(substr(d.body, instr(d.body, '#') + 1) AS INTEGER) AS focus
  FROM discussions d
  WHERE d.kind = 'annotation'
    AND d.annotation_summary = 1
    AND d.annotation_floor IS NOT NULL
    AND (substr(d.body, 1, 1) = '#'
         OR (substr(d.body, 2, 1) = '，' AND substr(d.body, 3, 1) = '#'))
    AND substr(
          d.body,
          instr(d.body, '#') + 1
            + length(CAST(CAST(substr(d.body, instr(d.body, '#') + 1) AS INTEGER) AS TEXT)),
          2
        ) = ' 楼'
    AND CAST(substr(d.body, instr(d.body, '#') + 1) AS INTEGER)
          BETWEEN 1 AND d.annotation_floor
    AND length(d.body) > instr(d.body, '楼') + 1
    AND NOT EXISTS (
      SELECT 1 FROM discussions d2
      WHERE d2.thread_bbs_id = d.thread_bbs_id
        AND d2.kind = 'annotation'
        AND d2.id <> d.id
        AND abs(d2.created_at - d.created_at) <= 60000
    )
    AND NOT EXISTS (
      SELECT 1 FROM refs
      WHERE refs.id = d.id
        AND refs.ref > CAST(substr(d.body, instr(d.body, '#') + 1) AS INTEGER)
    )
)
UPDATE discussions
SET annotation_summary = 0,
    annotation_floor = (SELECT m.focus FROM matched m WHERE m.id = discussions.id)
WHERE id IN (SELECT id FROM matched);
-- 单楼焦点评注认回逐楼短评（2026-12-29 他截图问问题在哪，
-- 澄清：只修识别与落点，评注文字不改）：两层评注上线前的存
-- 量行整批一条挂批末楼，迁移 0024 把孤条全标成批总结，于是
-- 只评一楼的短评也堆在批末楼下、还带批总结的分割线与金边
-- （如 #16、#17 两条都堆在 #17 楼下）。认回的判据：孤条
-- （同帖 60 秒内没有同批落地的兄弟行，两层新批不动）、正文
-- 以「#N 楼」开场（可带一个语气字加逗号）、全文提到的楼都
-- 不高于 N——它评的就是 N 楼，别的楼只是上下文。这类行改
-- 挂 N 楼下、annotation_summary 清零，界面实底无分割线；正
-- 文一字不动。真批总结（写范围、提到更高楼、或与逐楼短评
-- 同批落地）不在此列，照旧挂批末楼。
