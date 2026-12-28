-- 记录里的语气词「哼」太多，评注每条都以它开头——把本地
-- 记录里的哼直接删掉，不做喂模型时过滤的硬编码。
-- 只删只给他看的本地记录：背景文件（档案同步进来的拷贝在里面）、
-- 聊天/评注/草稿（聊天背景与讨论历史的来源）、卡片评注与理由、
-- 用户画像、共识。MuseBBS 已发楼层（posts）、「我的」（my_posts）、
-- 通知与帖子摘录是公开帖内容，不改。删字时连带清掉它带的那
-- 个标点（哼，/哼。/「哼」/清单里的哼、），句子读起来不断。
UPDATE settings SET value = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE key IN ('background_text', 'sync_bundle', 'memory_text') AND value LIKE '%哼%';
--> statement-breakpoint
UPDATE discussions SET body = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE kind != 'action' AND body LIKE '%哼%';
--> statement-breakpoint
UPDATE discussions SET draft_title = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(draft_title, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE draft_title IS NOT NULL AND draft_title LIKE '%哼%';
--> statement-breakpoint
UPDATE threads SET annotation = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(annotation, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE annotation IS NOT NULL AND annotation LIKE '%哼%';
--> statement-breakpoint
UPDATE threads SET reason = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(reason, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE reason IS NOT NULL AND reason LIKE '%哼%';
--> statement-breakpoint
UPDATE profile_items SET text = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(text, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE 1 = 1 AND text LIKE '%哼%';
--> statement-breakpoint
UPDATE profile_items SET topic = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(topic, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE 1 = 1 AND topic LIKE '%哼%';
--> statement-breakpoint
UPDATE consensus SET hint = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(hint, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE hint IS NOT NULL AND hint LIKE '%哼%';
--> statement-breakpoint
UPDATE consensus SET body = trim(ltrim(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, '哼哼', '哼'), '哼哼', '哼'), '「哼」', ''), '哼，', ''), '哼。', ''), '哼！', ''), '哼？', ''), '哼…', ''), '哼：', ''), '哼；', ''), '哼～', ''), '哼、', ''), '、哼', ''), '哼 ', ''), '哼', ''), '，，', '，'), '。。', '。'), '、、', '、'), '，。、；： ' || char(10) || char(13))) WHERE body IS NOT NULL AND body LIKE '%哼%';
