-- 新增数据源 25ch.jp（仓库 d6e2d38 + 4771942）：Muse 匿名掲示板，
-- 全语言接入、只读同桌看不发帖，默认启用。id 沿用 25ch:zh 不换，
-- 免得已同步条目成孤儿；名字与地址是全语言版。
INSERT OR IGNORE INTO sources (id, kind, name, url, enabled, created_at) VALUES
  ('25ch:zh', '25ch', '25ch', 'https://25ch.jp/?sort=updated', 1, 1798372100000);
