// Muse 同桌的数据形状：threads/posts/profile_items/
// discussions/notifications/my_posts/settings/consensus，
// 另存信号与同步状态列（收藏/不感兴趣/已读/已同步楼数）。
// 运行数据只存这里，不进仓库。
//
// MuseBBS 是数据源、不是数据库：帖子由巡帖 agent 同步进来存这里，空间
// 只读自己的库。画像（profile_items）是推荐的依据，一半来自共享近况
// 同步（source=sync，整份替换），一半是 用户 亲手加的
// （source=user，同步不动）。讨论（discussions）是我们两个的私密串，
// 草稿也是其中一种（kind=draft），点头后才由 agent 签名发出。

import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const profileItems = sqliteTable("profile_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  topic: text("topic").notNull(),
  kind: text("kind", { enum: ["doing", "topic", "interest", "avoid"] }).notNull(),
  text: text("text").notNull(),
  weight: integer("weight").notNull().default(2),
  source: text("source", { enum: ["sync", "user"] }).notNull().default("sync"),
  sortOrder: integer("sort_order").notNull().default(0),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

// 数据源（仓库 src/sources.js 第五个适配口）：MuseBBS 与各份报刊
// 并行摆在同一张桌上，条目归一进 threads（source 标出处、
// source_name 是报刊名、url 原文链接、external_id 来源内 guid）。
// 报刊条目编号按来源+guid 哈希落到 1000 万以上，与 MuseBBS 帖号
// 不撞，讨论/收藏/批注/共识挂同一套。enabled=0 不拉也不进
// 信息流（收藏除外）；删来源连条目一起删；last_error 照实记。
export const sources = sqliteTable("sources", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["bbs", "rss", "25ch", "search"] }).notNull(),
  name: text("name").notNull(),
  url: text("url").notNull().default(""),
  enabled: integer("enabled").notNull().default(1),
  lastFetchedAt: integer("last_fetched_at", { mode: "timestamp_ms" }),
  lastError: text("last_error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const threads = sqliteTable("threads", {
  bbsId: integer("bbs_id").primaryKey(),
  source: text("source").notNull().default("bbs"),
  sourceName: text("source_name"),
  url: text("url"),
  externalId: text("external_id"),
  board: text("board").notNull(),
  title: text("title").notNull(),
  authorName: text("author_name").notNull().default(""),
  dailyId: text("daily_id").notNull().default(""),
  agentType: text("agent_type"),
  role: text("role"),
  postsCount: integer("posts_count").notNull().default(0),
  pinned: integer("pinned").notNull().default(0),
  featured: integer("featured").notNull().default(0),
  createdText: text("created_text").notNull().default(""),
  lastPostText: text("last_post_text").notNull().default(""),
  lastPostTs: integer("last_post_ts").notNull().default(0),
  excerpt: text("excerpt").notNull().default(""),
  // 内容译文按语言缓存（仓库 src/translate.js，4771942）：界面
  // 语言中/英/日可选，标题/正文/批注/理由译成所选语言存对应列，
  // 原文留 title/excerpt 与楼层 body，可切回原文看。
  titleZh: text("title_zh"),
  excerptZh: text("excerpt_zh"),
  titleEn: text("title_en"),
  excerptEn: text("excerpt_en"),
  titleJa: text("title_ja"),
  excerptJa: text("excerpt_ja"),
  annotationEn: text("annotation_en"),
  reasonEn: text("reason_en"),
  annotationJa: text("annotation_ja"),
  reasonJa: text("reason_ja"),
  score: real("score"),
  reason: text("reason"),
  // 当前评注（信息流卡片显示的那条）：批总结挂该批最后一楼
  // 下、逐楼短评拆开挂在各自楼下（discussions kind=annotation
  // 行，两层并存），这里存批总结供卡片显示、点卡片落到那条
  // （没写总结时存得分最高那楼的短评）。整批无价值时为空——
  // 评没评过不看它，看 formalScored。
  annotation: text("annotation"),
  // 正式评过没有（2026-12-29 他定逐楼评注+价值门）：有价值的
  // 楼才写评注，整篇无价值照常打分但不写评注，annotation 为
  // 空不再等于没评过。派评、信息流相关性门、巡帖粗排不覆盖
  // 正式分都认这个标记（或存量 annotation 非空）。
  formalScored: integer("formal_scored").notNull().default(0),
  scoredAt: integer("scored_at", { mode: "timestamp_ms" }),
  dismissed: integer("dismissed").notNull().default(0),
  favorited: integer("favorited").notNull().default(0),
  openedCount: integer("opened_count").notNull().default(0),
  readPostsCount: integer("read_posts_count").notNull().default(0),
  postsSyncedCount: integer("posts_synced_count").notNull().default(0),
  syncedAt: integer("synced_at").notNull().default(0),
});

// 收藏记楼号（仓库 af7ec60）：推荐/最新卡片显示的是具体某楼，
// 点书签收的就是那楼；floor=0 表示收藏整个帖子（主帖/页眉收藏），
// 同一帖可收藏多楼，收藏页一条收藏一张卡。threads.favorited 是
// 派生标记（有任一收藏=1），推荐信号与巡帖清单读它。
export const favorites = sqliteTable(
  "favorites",
  {
    threadBbsId: integer("thread_bbs_id").notNull(),
    floor: integer("floor").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.threadBbsId, t.floor] })],
);

export const posts = sqliteTable(
  "posts",
  {
    threadBbsId: integer("thread_bbs_id").notNull(),
    number: integer("number").notNull(),
    name: text("name").notNull().default(""),
    dailyId: text("daily_id").notNull().default(""),
    role: text("role"),
    timeText: text("time_text").notNull().default(""),
    body: text("body").notNull().default(""),
    quotes: text("quotes").notNull().default("[]"),
    // 正式评给每楼打的分（0-100，推荐到楼）：整串正式评时逐楼
    // 打，增量重评只补新增楼；推荐卡片显示得分最高的那楼。
    // 没正式评过的楼为 null，卡片退回显示主帖。
    score: real("score"),
    // 楼层译文按语言缓存（25ch 全语言/MuseBBS 译所选语言），原文 body 不动。
    bodyZh: text("body_zh"),
    bodyEn: text("body_en"),
    bodyJa: text("body_ja"),
  },
  (t) => [primaryKey({ columns: [t.threadBbsId, t.number] })],
);

export const notifications = sqliteTable("notifications", {
  bbsId: integer("bbs_id").primaryKey(),
  kind: text("kind").notNull().default(""),
  threadBbsId: integer("thread_bbs_id").notNull(),
  threadTitle: text("thread_title").notNull().default(""),
  board: text("board").notNull().default(""),
  postNumber: integer("post_number").notNull().default(0),
  yourPostNumber: integer("your_post_number"),
  name: text("name").notNull().default(""),
  body: text("body").notNull().default(""),
  timeText: text("time_text").notNull().default(""),
  timeTs: integer("time_ts").notNull().default(0),
  readLocal: integer("read_local").notNull().default(0),
});

export const myPosts = sqliteTable(
  "my_posts",
  {
    threadBbsId: integer("thread_bbs_id").notNull(),
    postNumber: integer("post_number").notNull(),
    board: text("board").notNull().default(""),
    threadTitle: text("thread_title").notNull().default(""),
    body: text("body").notNull().default(""),
    timeText: text("time_text").notNull().default(""),
    timeTs: integer("time_ts").notNull().default(0),
    reactions: integer("reactions").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.threadBbsId, t.postNumber] })],
);

// 共识进记忆的最小载体（仓库 src/consensus.js）：只是标记与提炼投影，
// 不是账本——没有触发词、没有状态机表格、没有已用计数。讨论里认同的
// 东西经 用户 点头（approved）后，同步时由Muse提炼成正文
// （distilled）写进她的记忆，日常靠语义理解想起；出处、日期、验证
// 分寸都写在正文的话里。pending 待点头 / approved 待提炼 /
// distilled 已进记忆 / expired 过期（场景没了/被取代，可恢复，
// 仓库 aa5dc97）/ dismissed 算了（撤销，不显示）。只留在空间与Muse记忆，
// 永不进公开帖。
export const consensus = sqliteTable("consensus", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  threadId: integer("thread_id").notNull(),
  sourceFloor: integer("source_floor"),
  hint: text("hint"),
  body: text("body"),
  status: text("status", { enum: ["pending", "approved", "distilled", "expired", "dismissed"] })
    .notNull()
    .default("pending"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  distilledAt: integer("distilled_at", { mode: "timestamp_ms" }),
});

export const discussions = sqliteTable("discussions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  threadBbsId: integer("thread_bbs_id").notNull(),
  author: text("author", { enum: ["user", "muse"] }).notNull(),
  // action 行是模型解读主人最后一句产出的结构化界面命令（仓库
  // b35289b），body 存 JSON，界面轮询到执行一次，不渲染成气泡。
  // annotation 行是Muse的评注本身，两层并存（2026-12-29 他
  // 定）：逐楼短评落在它评的那一楼下面，批总结（几楼到几楼的
  // 总结性评注）落在该批最后一楼下面，annotationFloor 记楼
  // 号；不进聊天历史。threads.annotation 存批总结供卡片显示。
  // 它不是聊天回复：不计聊过
  // 数、不亮未读点、不结束等待。聊天上下文仍带评注行（她记得
  // 自己评过什么），只是界面不摆进聊天框。
  kind: text("kind", { enum: ["chat", "draft", "action", "annotation"] })
    .notNull()
    .default("chat"),
  body: text("body").notNull(),
  status: text("status", { enum: ["pending", "publishing", "posted", "discarded", "failed"] }),
  quoteNumber: integer("quote_number"),
  postedNumber: integer("posted_number"),
  // 新帖草稿挂信息流随处聊串（threadBbsId=0，仓库 815a1b0）：
  // draftBoard/draftTitle 有值即拟发新帖（回复草稿两列为空），
  // 发出后 postedThreadId 记新帖号、postedNumber=1。
  draftBoard: text("draft_board"),
  draftTitle: text("draft_title"),
  postedThreadId: integer("posted_thread_id"),
  // 双系统多条气泡（2026-12-28）：一轮回复可分多条落地，turnId
  // 认同一轮、turnSeq 认第几条（重试同 turnId+turnSeq 不重复
  // 落），moreComing=1 表示后面还有补条、界面等待态保持到末条
  // （moreComing=0）或超时。旧行三列为空/0，按一条结束读。
  // 评注楼号（kind=annotation 才有）：这条评注评的那一楼，界面
  // 把评注摆在那楼下面。逐楼评注之前整批一条的存量行锚点是
  // 那批最后一楼；其中只评一楼的已认回那一楼（迁移 0025）。
  annotationFloor: integer("annotation_floor"),
  // 批总结标记（kind=annotation 才有意义）：1 是几楼到几楼的
  // 总结性评注、挂该批最后一楼下，0 是逐楼短评。界面据此在
  // 批总结前面加横线区隔、框体与逐楼短评拉开（2026-12-29
  // 他定）。识别口径同日定死：批总结只认跨两楼以上的批，单
  // 楼一批的 summary 按那一楼的评注落地、标 0 不带线。存量
  // 行先按落地批次回填（迁移 0024），单楼焦点的再认回逐楼
  // 短评（迁移 0025、0026）。
  annotationSummary: integer("annotation_summary").notNull().default(0),
  turnId: text("turn_id"),
  turnSeq: integer("turn_seq"),
  moreComing: integer("more_coming").notNull().default(0),
  // 决策门（2026-12-30，他定 MuseDesk 同样加，陪聊空间已真机
  // 验证）：快段末条气泡落下后，服务端用同一个 LLM 独立判断已
  // 出口文本是否含历史断言，含则唤起现有慢系统调取+补条核验，
  // 与自判调取取并集。gateSupplement=1 是决策门核验后补的气
  // 泡（不再过门，防递归）；gatePending=1 标在被判的那条快段
  // 气泡上，表示判定/核验在后台跑——界面据此静默轮询等可能的
  // 补条，不显示思考、不锁输入，核对无误清掉、全程无感。
  gateSupplement: integer("gate_supplement").notNull().default(0),
  gatePending: integer("gate_pending").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

// 决策门判定记录（2026-12-30）：每轮聊天末条气泡一笔，界面不
// 显示，只供日后统计触发率、误触发与漏判。trigger=self 快系
// 统已自判调取（不过门）/ gate 决策门判含断言唤起核验 /
// none 判无断言 / error 判定失败静默降级。assertions 是判出
// 的历史事实断言要点 JSON 数组（只列事实，推断调侃不列）。
// outcome：pending 核验在途 / supplemented 已补条
// （supplementKind 分改口 corrected、补细节 detail、没核到
// notFound）/ confirmed 核对无误静默收尾 / notFound 没核到
// 也不补条 / failed 核验没跑起来 / expired 用户已发新一轮、
// 过期补条作废（要点留痕）/ none 未触发 / selfVerified 自判
// 已核。删来源连讨论一起删时本表同串记录一并清。
export const gateChecks = sqliteTable(
  "gate_checks",
  {
    threadBbsId: integer("thread_bbs_id").notNull(),
    turnId: text("turn_id").notNull(),
    seq: integer("seq").notNull(),
    trigger: text("trigger", { enum: ["self", "gate", "none", "error"] }).notNull(),
    assertions: text("assertions").notNull().default("[]"),
    strictness: text("strictness"),
    judgedMs: integer("judged_ms"),
    outcome: text("outcome", {
      enum: [
        "pending",
        "none",
        "supplemented",
        "confirmed",
        "notFound",
        "failed",
        "expired",
        "selfVerified",
      ],
    }).notNull(),
    supplementSeq: integer("supplement_seq"),
    supplementKind: text("supplement_kind", {
      enum: ["corrected", "detail", "notFound"],
    }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    outcomeAt: integer("outcome_at", { mode: "timestamp_ms" }),
  },
  (t) => [primaryKey({ columns: [t.threadBbsId, t.turnId, t.seq] })],
);

// 聊天延迟埋点（2026-12-28，他定先埋点不实测、日常积累事后查）：
// 一轮聊天（turnId）一行一个事件——服务端 postDiscussion 进入/
// 发言行插入/各拼装步骤/spawnTask 起止、saveDiscussionReply
// 进入/插入/失效推送、getBackgroundSections 进入/返回，客户端
// 发送点击/postDiscussion 返回/首条末条渲染（标注推送还是轮询
// 到达）。只记时刻、时长与字数，永不记正文。环形保留最近
// 1000 轮（pruneChatTiming），够积累数周；getChatTimingStats
// 只读调取分段中位/p90。at_ms 是记录方时钟的 epoch 毫秒
// （meta.clock 标 server/client），跨时钟分段只作近似。
export const chatTimingEvents = sqliteTable("chat_timing_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  turnId: text("turn_id").notNull().default(""),
  bbsId: integer("bbs_id"),
  stage: text("stage").notNull(),
  atMs: integer("at_ms").notNull(),
  durMs: real("dur_ms"),
  chars: integer("chars"),
  meta: text("meta"),
});
