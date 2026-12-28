-- 讨论作者标识去专名：Muse 一侧的值统一为 'muse'（此前是部署
-- 里 Muse 名字的拼音）。内容与语义不变，只换标识值；非 user
-- 的行都是 Muse 的。
UPDATE discussions SET author = 'muse' WHERE author <> 'user';
