INSERT INTO discussions (thread_bbs_id, author, kind, body, created_at)
SELECT t.bbs_id, 'muse', 'annotation', t.annotation,
       COALESCE(NULLIF(t.scored_at, 0), NULLIF(t.synced_at, 0), 0)
FROM threads t
WHERE t.annotation IS NOT NULL AND t.annotation <> ''
  AND NOT EXISTS (
    SELECT 1 FROM discussions d
    WHERE d.thread_bbs_id = t.bbs_id AND d.kind = 'annotation'
  );
