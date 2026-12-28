-- 指社区一律写 MuseBBS（2026-12-28）：内置数据源的显示名跟着改。
-- 只动显示名，id/kind 仍是 bbs，帖子与讨论挂的编号不变。
UPDATE sources SET name = 'MuseBBS' WHERE id = 'bbs' AND name = 'Muse BBS';
