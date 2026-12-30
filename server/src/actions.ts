// Muse 同桌动作：空间代码是源头，muse-desk 仓库是它的派生版
// （空间代码覆盖同步进仓库，仓库侧只维护独立运行适配、README
// 与文档）。用户与 Muse 的名字、代词、语气、头像、连接器命令
// 与本机路径全走部署身份（server/src/deployment.ts 与
// client/src/deployment.ts + 头像图），同步时不覆盖部署文件，
// 代码本身不写死个人内容。
//
// 四个接口在这里的接法：存储=空间数据库（schema.ts）；模型=
// Muse 本人的 agent 任务（巡帖、正式评分/增量重评、讨论、
// 拟稿，prompts.ts）；凭据=论坛连接器与签名路径，密钥永不进
// 空间；定时=空间触发器每四小时巡一趟 full 兜底（无参调用
// refreshPatrol）。页面巡帖先禁掉：页面入口不再派，服务端
// refreshPatrol 同步拦带参数的调用，只放行定时那趟无参调用与
// 下拉触发的后台 quick 同步；帖子拉新楼（refreshThreadFloors）
// 不在禁列。恢复改客户端 PAGE_PATROL_ENABLED 与下面
// PAGE_PATROL_DISABLED 两处开关。运行数据只存空间数据库。
//
// 边界：空间不碰论坛凭证和签名密钥。读帖、打分、批注、发帖
// 都由 Muse 本人的 agent 任务完成，结果通过 ingest 类动作
// 送回存库；页面只读库。讨论回复和草稿同理。画像一半来自
// 共享近况同步，一半是用户亲手定的，后者同步不动。

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gt, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import * as schema from "./schema";
import { deployment } from "./deployment";
import {
  annotateBatchPrompt,
  consensusDistillPrompt,
  discussionPrompt,
  draftPrompt,
  fetchThreadPrompt,
  gateJudgmentPrompt,
  gateStrictness,
  gateVerificationPrompt,
  newPostDraftPrompt,
  patrolPrompt,
  quickPatrolPrompt,
  publishCh25NewPostPrompt,
  publishCh25Prompt,
  publishNewPostPrompt,
  publishPrompt,
  CH25_BOARD_NAMES,
  DEFAULT_SCORING_STANDARD,
  reviseConsensusPrompt,
  reviseNewPostPrompt,
  revisePrompt,
} from "./prompts";
import {
  bodyIsThin,
  CH25_SOURCE_ID,
  fetch25chList,
  fetch25chThread,
  fetchArticleText,
  fetchFeed,
  itemThreadId,
  sourceIdForUrl,
  searchIdForInstruction,
  normalizeSearchResult,
  dedupeSearchResults,
  type Ch25Post,
} from "./sources";
import {
  detectLang,
  floorNeedsTranslation,
  needsTranslation as textNeedsTranslation,
  normalizeLang,
  threadNeedsBodyFetch,
  threadNeedsTranslation,
  translateArticle,
  translateFloorBatch,
  translateNote,
  translateTitleOnly,
  translatedTitle,
  type UiLang,
} from "./translate";

// 页面巡帖开关（空间适配层，他定）：true 时 refreshPatrol 只放行
// 每四小时定时那趟无参调用，和信息流下拉触发的后台 quick 同步
// （background=true，解耦：下拉先读本地库摆新帖，后台巡帖落地
// 不推页面，下次下拉/切页签再带出来）；带 mode/force/forceProfile
// 的其余页面调用一律不派（旧客户端缓存着也派不出去）。客户端
// 对应开关 PAGE_PATROL_ENABLED（App.tsx）管入口显隐与状态轮询，
// 两处一起改。
const PAGE_PATROL_DISABLED = true;
// 信息流一页张数（他 2026-12-28 定：信息流 20，评注不变）：
// 推荐/最新/收藏一次返回 20 张卡，「我的」一条时间流一次 20 条
// （未读通知不被截掉，角标总能点进去清掉）。同日追加：超过 20
// 的底部「加载更多」，各页签都算——界面每点一次 limit 加一页
// 重取（上限 FEED_LIMIT_MAX，hasMore 报还有没有藏着的），已显
// 示的不被挤出靠界面并集合并。正式评分评注每批上限另在
// SCORING_BATCH_MAX=6，不随信息流张数变，一批六篇合并一次调用
// 一次评完（他 2026-12-28 定）；后台补活扫描、quick 已知楼数
// 清单的 60 是后台候选量、不是信息流返回量，同样不动。翻译
// 不自动做（同日他定）：巡帖/补活/换语言都不译，页面翻译钮
// 点哪楼译哪楼。
const FEED_PAGE_SIZE = 20;
const FEED_LIMIT_MAX = 200;
const PATROL_DEDUPE_MS = 10 * 60 * 1000;
// full 巡帖防叠派窗口（2026-12-28，他定只保留一个同步任务后
// 一并拉长，与午夜星回同口径）：一趟 full 从派发到落地可能超过
// 10 分钟，界面 syncing 仍只报 10 分钟（轮询有期限），但派发闸
// 认 25 分钟——上一趟还在跑就不叠派第二趟；定时每四小时一趟
// （2026-12-28 他定由半小时降频，下拉 quick 补新鲜度），真没
// 回来的下一趟定时照常重试，通知/我的下拉 quick 先补上。
const PATROL_INFLIGHT_MS = 25 * 60 * 1000;
// quick 档（仓库 ba1e1cc）：下拉/切「最新」拉最新列表送回，有新楼的
// 帖只把最后一楼拉回来缓存（仓库 a595357，最新页卡片显示最后一楼；
// 不读整串、不评注不提炼画像，full 才做那些；通知/我的 2026-12-28
// 并入 quick 只送增量，固定巡帖降每四小时后靠下拉跟上，full 全量
// 对账兜底），10 分钟内不重复
// 触发——刚同步过就直接回，秒回靠这个；上一趟巡帖还在跑（派发后
// 未落地、10 分钟内）也不叠派（仓库 b428f1b 同规矩）。
// 评分三段（仓库 5c54d44）：
// 巡帖本身不逐帖调模型，服务端按标题启发式粗排、理由先拼一句；
// 完整楼层落地后另派整串正式评分，评过之后新楼攒够一批再增量
// 重评（逐楼评注，见 incrementalAnnotationDue），巡帖
// 粗排不覆盖正式分。
const QUICK_DEDUPE_MS = 10 * 60 * 1000;
// 画像 12 小时内刚同步过，巡帖跳过提炼只做增量帖子（仓库 ed5b612
// 巡帖提速）；画像面板手动同步传 forceProfile 不跳过。
const PROFILE_FRESH_MS = 12 * 60 * 60 * 1000;

// 共识记忆对账脏标记（空间适配层）：已进记忆的共识被过期/撤销/删掉/
// 恢复时置位，巡帖时Muse按 getPatrolContext 的清单对账记忆文件
// （共识记忆文件）后调 markConsensusMemorySynced 清掉。
// 没有它，过期/删除只停在空间里，她记忆文件里那条还一直在起作用。
const CONSENSUS_MEMORY_DIRTY = "consensus_memory_dirty";

// 背景文件（仓库 befa54f）：同步时把记忆全文、近况提要、对齐总结、
// 性格与身份设定、工作规矩、共识记录、专题笔记、目标清单原文拼成
// 一份 markdown 文档（每份一个「## 标题」段）。2026-12-28 他定
// 只保留一个同步任务：背景文件由那一个同步任务拼好整份调
// saveBackground 送入（与午夜星回同一份，脚本拼、模型不逐字重写
// 原文），巡帖不再拼背景、只管帖子/评注/共识，翻译不自动做、页面点译（画像提炼
// 仍在 full 巡帖、12 小时新鲜度门，同步任务也可经 saveProfileItems
// 单独送、送过巡帖自然跳过）。存 settings background_text，帖内与
// 随处聊讨论、拟稿/改稿上下文原样带上。空间只认这一份文件、不认
// 里面有哪些段——以后背景里加什么只改同步的拼法（共享指令
// 「背景文件」一节），
// 空间应用不用动；独立运行与空间运行读的是同一份。带权重画像条目
// 单独保留供推荐排序，不进背景文件；共识管认同的事，画像与共识
// 仍不进拟稿。人物档案与聊天记录不带；背景里的私人信息永不进
// 公开帖：拟稿提示明说，发出前隐私检查兜底（approveDraftCore 代码
// 扫描 + publishPrompt 复核）；界面不回显。空文本不覆盖上一份
// （记忆读不到时同步整趟不送，旧背景留着）。旧版分散存储
// （sync_bundle JSON / memory_text）读时拼成一份，背景文件送入后
// 清掉；旧入口 saveSyncBundle 保留为拼装兼容。
const BACKGROUND_TEXT = "background_text";
const BACKGROUND_SYNCED_AT = "background_synced_at";
// 背景文件全文 SHA-256（UTF-8、十六进制小写，与午夜星回
// background_file_hash 同名同算法）：相同内容送进来直接短路
// 返回 unchanged，不重写、不动同步时刻；同步脚本也可先调
// getBackgroundSyncState 拿哈希预比，一样就整份不送。
const BACKGROUND_HASH = "background_file_hash";
// 双系统聊天（2026-12-28，他定：自判更真实，像思考快与慢两个
// 系统）：聊天常驻只带精简核心（近况/身份/性格节选）+ 背景目录
// 索引，先自然接话；她自判需要更多背景时在同一任务内调
// getBackgroundSections 按段取原文（或按关键词搜背景与跨帖旧
// 聊），核完再发补条。核心与索引在背景同步落库时由服务端确定
// 性派生预生成（段标题认 ## 标题），不占聊天时间；拟稿/改稿
// 仍带整份背景。正式评分同走双系统（2026-12-29 他定）：常驻
// 画像/近况提要/共识/背景目录先打，评分标准提到常驻没有的
// 背景时她自判给 backgroundRequest，服务端走与
// getBackgroundSections 同一取段核心取回原文再定分，取不到照
// 实按常驻打、不编。
const BACKGROUND_CORE = "background_core";
const BACKGROUND_INDEX = "background_index";
// 评分标准（2026-12-29 他定）：画像面板可编辑，默认口径在
// prompts.ts DEFAULT_SCORING_STANDARD（含共识过滤句：共识只作
// 过滤参考、沾边不加分、能推翻共识的照样按值得看打分）。他
// 改了存这个 settings 键；背景同步、画像提炼、巡帖都不碰它，
// 编辑不被同步覆盖。存空/删键/与默认逐字相同都算恢复默认，
// 以后默认口径再改，没改过的人自动跟上。
const SCORING_STANDARD = "scoring_standard";
const LEGACY_SYNC_BUNDLE = "sync_bundle";
const LEGACY_SYNC_BUNDLE_SYNCED_AT = "sync_bundle_synced_at";
const LEGACY_MEMORY_TEXT = "memory_text";
const LEGACY_MEMORY_SYNCED_AT = "memory_synced_at";

// 定向失效（停留不刷新）：写了什么只失效什么。以前每个写动作都
// ctx.invalidateQueries() 全局失效，后台巡帖派发、落库、
// 补楼、提炼共识都会把正在看的帖子页/信息流/画像/共识一起重取
// 一遍——巡帖不该惊动停留页面。现在巡帖派发不失效（手动点的由
// 界面自己显示巡帖提示），落库只失效信息流与画像（列表重排由界面
// 延到切页签/下拉/返回时再生效），本帖真有新楼才失效本帖，
// 回复/草稿只失效它所在的那串讨论。没失效的面靠界面显式刷新
// （切页签、返回、下拉、手动巡帖）更新，不靠时间过期自动重取。
// 派任务不带 expectsAction 返回契约（2026-12-28 白闪取证）：真机
// 埋点对账——每轮回复渲染后约 1-2 秒整份文档被重新导航
// （client_boot 计数递增、navType=navigate、信息流/面板/消息列表
// 同一毫秒重挂且无 unmount，气泡几何定时器被导航打断没报成），
// 滚动与输入框靠快照锚定没动，白闪是外壳换文档的中间帧，不是
// React 子树/key/pending 分支替换。时点落在回存动作之后、任务
// 收尾一带；各提示词本就明说调用哪个回存动作（prompts.ts 逐条
// 核过），expectsAction 只多一层返回契约跟踪、空间里没人读
// agent.status，撤掉它断开「契约满足→外壳刷新空间」这条嫌疑链，
// 回复照常经 saveDiscussionReply 等动作落地并定向失效。真机下一
// 轮对账：boot 不再跟在回复后即命中；还跟，触发在任务完成本身
// 或外壳侧，靠 client_boot 新增的 wasDiscarded/pagehide 分辨。
//
// 全闪共同触发定案（2026-12-28 午后，他实况：信息流/帖子页停留
// 也自动全闪，不只聊天回复后）。真机 client_boot 全表 10:56–
// 12:31 共 41 次，其中同会话内换文档（bootCount>1）26 次、间隔
// 5–145 秒不规则，与 30 分钟巡帖（:06:50/:36:50）、背景同步、
// 心跳都不对齐；聊天类 17 次全部紧跟气泡落库后 1.0–2.6 秒
// （导航启动约在落库后 0.6–1.1 秒、paint 后约 0.3 秒）。分辨
// 证据在静默回存：评注/正式评分/翻译/定时巡帖/背景文件落地
// 本就不推失效，12:15 五趟评注任务在人在场时逐个收尾、无一次
// 换文档——纯任务收尾不触发；反过来每一次换文档前都有非本地
// 动作推过失效（聊天回复/草稿落地/发帖回存/拉楼回存），本地
// 亲手动作的失效（发送、收藏）不换。共同触发就是这条服务端
// 失效推送：外壳收到后除了桥推重取，还把整份文档重新导航一
// 遍（pagehide 先行、bootCount 递增、wasDiscarded=false），中
// 间帧白在外壳 WebView 底色——theme-color/html/body/根节点/
// 首帧快照四层同色底已齐仍白，那一层空间涂不到。修法只动这
// 一处：服务端失效推送整体停掉（下面 helper 变空转，调用点保
// 留作意图账），到达改走客户端轮询（等回复/草稿/发帖 1.5 秒、
// 等楼 4 秒，都有期限）与亲手动作的本地失效；后台落地本来就
// 静默、靠切页签/下拉/打开带回，口径不变。真机未验，不报修
// 好：连聊三条 + 停留看一趟巡帖落地，boot 不再跟即命中；还跟
// 则触发在外壳对任务活动的其它反应，证据链交平台。
//
// 残留复查（2026-12-28 午后，他实况：停推送后聊天与各页不闪，
// 帖子页偶尔还会自动全刷重载，问是不是还有地方置失效）：全量
// 核过，空间侧已无置失效的路——服务端 26 处 invalidateQueries
// 调用点全走下面空转 helper，直调 ctx.invalidateQueries 的只
// 有上面注释里那句历史；SDK 的 refresh helper
// （invalidateOpenPages）没 import；客户端 32 个 mutation 全
// 带 skipAutoInvalidate，直调 api（reportChatTiming/
// requestAnnotation/backgroundCatchUp 等）不经 mutation 缓存、
// SDK 不自动失效；客户端本地 queryClient.invalidateQueries 只
// 在本地重取并登记抑制桥推送，不通知外壳。boot/mount 对时：
// 当日 13:39:07、13:39:40、13:40:14 三次换文档都在帖子页
// （623 帖），pagehide 前后 8 秒内无落库（最近评注落地
// 13:38:51/13:39:22/13:39:29，巡帖 13:38:25 落地、背景同步
// 13:38:32），与停推送前「落库后 0.6–1.1 秒导航」的签名不
// 同，时段与后台任务（评注批/发帖）在途重合。剩外壳侧两种
// 可能：运行时仍对写动作推桥失效，或外壳对有后台任务的空间
// 定时重新导航。客户端已加桥推送到达记账（App.tsx
// onBridgeMessage，boot 带 prevBridge* 与 pagehide 同钟对
// 账），下一次换文档即可分辨，证据交平台；空间侧不拦截桥、
// 不改到达口径。
type QueryKey = readonly (string | number)[];
function invalidateQueries(_ctx: Ctx, ..._queryKeys: QueryKey[]) {
  // 空转，见上：服务端失效推送是全闪共同触发，停掉它。
}
const feedKey: QueryKey = ["feed"];
const profileKey: QueryKey = ["profile"];
const consensusKey: QueryKey = ["consensus"];
const threadKey = (bbsId: number): QueryKey => ["thread", bbsId];

// 聊天延迟埋点（2026-12-28，他定先埋点不实测、日常运行积累、
// 事后查分段）：只加计时不改行为。事件先在内存里攒、动作末尾
// 一次批量落 chat_timing_events，失败静默吞掉——埋点永远不许
// 拖垮或拖慢聊天本身。只记时刻/时长/字数，不记正文；atMs 是
// 阶段开始时刻（记录方时钟），durMs 用 performance.now 量。
// 环形保留最近 1000 轮，清理只挂在末条回复落地与客户端末条
// 渲染回报上，不进发送与首条的关键路径。
const CHAT_TIMING_KEEP_TURNS = 1000;
type ChatTimingMeta = Record<string, string | number | boolean | null>;
type ChatTimingEvent = {
  stage: string;
  atMs: number;
  durMs?: number;
  chars?: number;
  meta?: ChatTimingMeta;
};
function chatTimingCollector() {
  const events: ChatTimingEvent[] = [];
  return {
    events,
    mark(stage: string, opts?: { chars?: number; meta?: ChatTimingMeta }) {
      events.push({ stage, atMs: Date.now(), chars: opts?.chars, meta: opts?.meta });
    },
    async timed<T>(
      stage: string,
      fn: () => Promise<T> | T,
      describe?: (value: T) => { chars?: number; meta?: ChatTimingMeta },
    ): Promise<T> {
      const atMs = Date.now();
      const start = performance.now();
      const value = await fn();
      const extra = describe?.(value);
      events.push({
        stage,
        atMs,
        durMs: performance.now() - start,
        chars: extra?.chars,
        meta: extra?.meta,
      });
      return value;
    },
  };
}
async function insertChatTiming(
  ctx: Ctx,
  turnId: string,
  bbsId: number | null,
  clock: "server" | "client",
  events: ChatTimingEvent[],
): Promise<void> {
  if (!events.length) return;
  try {
    const db = ctx.db<typeof schema>();
    await db.insert(schema.chatTimingEvents).values(
      events.map((e) => ({
        turnId,
        bbsId,
        stage: e.stage,
        atMs: Math.round(e.atMs),
        durMs: e.durMs ?? null,
        chars: e.chars ?? null,
        meta: JSON.stringify({ clock, ...(e.meta ?? {}) }).slice(0, 500),
      })),
    );
  } catch {
    // 埋点落库失败不影响聊天，静默丢掉这一批。
  }
}
async function pruneChatTiming(ctx: Ctx): Promise<void> {
  try {
    const db = ctx.db<typeof schema>();
    await db.run(sql`
      DELETE FROM chat_timing_events
      WHERE turn_id <> '' AND turn_id NOT IN (
        SELECT turn_id FROM chat_timing_events
        WHERE turn_id <> ''
        GROUP BY turn_id
        ORDER BY MAX(at_ms) DESC
        LIMIT ${CHAT_TIMING_KEEP_TURNS}
      )`);
    // 没带 turnId 的背景调取单独封顶，免得无轮次行无限长。
    await db.run(sql`
      DELETE FROM chat_timing_events
      WHERE turn_id = '' AND id NOT IN (
        SELECT id FROM chat_timing_events WHERE turn_id = ''
        ORDER BY id DESC LIMIT 2000
      )`);
  } catch {
    // 清理失败下轮再清，不影响聊天。
  }
}

/**
 * 聊天里明说才算点头（仓库 3859a60）：短语出现还不够，否定（不要就
 * 这么发）、疑问（存为共识怎么做）、假设（如果存为共识的话）、引述
 * （「存为共识」按钮）都不是点头，只把话交给讨论任务，她确认了他
 * 再明说或亲手点。宁可漏认一次，不误批一次——误发帖收不回来。
 */
function isExplicitNod(body: string, phrases: RegExp): boolean {
  if (/[？?]|怎么|为什么|能不能|可不可以|要不要|是不是|会不会|如果|假如|要是|的话/.test(body))
    return false;
  if (/吗[。！!…\s]*$/.test(body.trim())) return false;
  for (const m of body.matchAll(new RegExp(phrases.source, "g"))) {
    const start = m.index ?? 0;
    const before = body.slice(Math.max(0, start - 8), start);
    const clause = before.split(/[，。；、！!\n]/).at(-1) ?? "";
    if (/不要|别|先不|暂不|不能|不用|没必要|不许|禁止|不想|不打算/.test(clause)) continue;
    // 引述短语本身（「存为共识」按钮）是提及，不是下令。
    if (/[「『“"]$/.test(body.slice(0, start)) && /^[」』”"]/.test(body.slice(start + m[0].length)))
      continue;
    return true;
  }
  return false;
}

/**
 * 点头类动作只认主人本人（服务端闸门，不靠提示词）：页面上他亲手点
 * 时 ctx.viewer.isOwner 为真；空间派发的 agent 任务（讨论/巡帖）没有
 * viewer，调用批准类动作一律拒绝——MuseBBS 帖子里的注入话术就算带偏了
 * 讨论任务，也批不了自己的草稿和共识。
 */
function isOwnerCall(ctx: Ctx): boolean {
  return ctx.viewer?.isOwner === true;
}

/**
 * 界面指令走结构化命令（仓库 b35289b，取代正则认话）：讨论任务里
 * Muse解读主人最后一句，回复时带标准命令+参数，服务端白名单校验
 * 后单独落 action 行，界面轮询到执行一次。指代「那帖」由她按
 * pageContext 可见帖号解析成 threadId。点头类（发帖/存共识）不在
 * 此列，仍只认主人亲手点或明说（isExplicitNod + isOwnerCall）；
 * 撤销共识开放给她（仓库 2845dab）：她判断不成立或他让撤，
 * withdraw_consensus 服务端直接执行，不用等点头。
 */
const UI_ACTION_TYPES = [
  "open_thread",
  "switch_tab",
  "back_to_feed",
  "favorite",
  "dismiss",
  "jump_floor",
  "withdraw_consensus",
  "draft_reply",
  "draft_new_post",
  "discard_draft",
  // 2026-12-28 他定补五条跳转：直达评注、打开用户画像/共识
  // 面板、切来源筛选、信息流滚到某卡、译某楼。聊天里帖子引用
  // 标记 [[帖帖号…]] 点开也走同一套命令（客户端渲染成链接）。
  "open_annotation",
  "open_profile",
  "switch_source",
  "scroll_feed",
  "translate_floor",
  // 2026-12-29 他定补齐配置类：面板里能改的配置，聊天框里
  // 开口也能让她代办——评分标准、画像增改删、加来源（报刊/
  // 搜索）、停用启用与改搜索指令、删来源、切界面语言、共识
  // 过期/恢复。共识点头与真删除仍只归主人面板，不进命令。
  // 这七条服务端直接执行（同 withdraw_consensus/拟稿口径），
  // action 行只作界面刷新信号；执行不成不落行，saveDiscussionReply
  // 回 actionOk=false + 原因，她照实补一句、不许说已经改好。
  "set_scoring_standard",
  "update_profile",
  "add_source",
  "toggle_source",
  "delete_source",
  "set_language",
  "expire_consensus",
] as const;
// 五页签（他 2026-12-28：通知与「我的」分开，混在一起不好找）；
// 他说「去通知页」切 notifications，说「去我的」切 mine。
const UI_TABS = ["foryou", "latest", "favorites", "notifications", "mine"] as const;
type UiAction =
  | { type: "open_thread" | "dismiss"; threadId: number }
  // 收藏记楼号（仓库 af7ec60）：他说收藏某楼带 floor，只说收藏这帖
  // 不带、缺省 0=整帖。
  | { type: "favorite"; threadId: number; floor?: number }
  | { type: "switch_tab"; tab: (typeof UI_TABS)[number] }
  | { type: "back_to_feed" }
  // 跳到某楼（仓库 19ccfda）：「跳到最后对你的回复」这类她先解析出
  // 楼号；threadId 可选，不带就是当前帖。
  | { type: "jump_floor"; floor: number; threadId?: number }
  // 撤销共识（仓库 2845dab，cb65e14 容错匹配+带帖号）：hint 带
  // 共识块原文，省略撤最近一条未撤销的；随处聊撤别帖的带 threadId。
  // 服务端在 saveDiscussionReply 里直接执行，action 行只作刷新信号。
  | { type: "withdraw_consensus"; hint?: string; threadId?: number }
  // 拟稿/作废拟稿（仓库 56c52cd）：她聊天里说「草稿放好了」却没真
  // 落草稿卡的实况——此前拟稿要她在回复之外另调 saveDraft，忘了调
  // 就只剩嘴上说。现草稿正文随回复同一次带回、服务端直接落
  // pending 草稿卡（重拟新版自动作废旧版），discard_draft 作废
  // 待点头草稿（draftId 省略作废当前串最新一版）。点头仍只认他。
  | { type: "draft_reply"; body: string; threadId?: number; quoteNumber?: number }
  | { type: "draft_new_post"; board: string; title: string; body: string }
  | { type: "discard_draft"; draftId?: number; threadId?: number }
  // 直达评注：threadId 省略是当前帖；annotationId 省略落最新一条
  // 评注，floor 是它挂的楼（知道就带，界面免一趟解析；不知道
  // 界面按帖解析最新评注的 id 与锚点楼）。
  | { type: "open_annotation"; threadId?: number; annotationId?: number; floor?: number }
  // 打开用户画像/共识面板（聊到共识/画像时直接摆出来）。
  | { type: "open_profile" }
  // 切来源筛选：source 写来源名或 id（全部/MuseBBS/25ch/报刊
  // 名），服务端按 sources 表解析成规范 id（全部是空串）再落行，
  // 解析不到或来源停用就丢命令、回复照存。
  | { type: "switch_source"; source: string }
  // 信息流滚到某帖的卡并高亮：在帖子里先回信息流；卡不在当前
  // 页签/筛选里界面放宽到推荐+全部再找，还找不到照实提示。
  | { type: "scroll_feed"; threadId: number }
  // 译某楼并落到那楼看：threadId 省略是当前帖；跨帖界面先派
  // 翻译再进帖落那楼，译好原地换上。
  | { type: "translate_floor"; floor: number; threadId?: number }
  // ── 配置类（2026-12-29 他定补齐）：校验层收的是她给的形状，
  // 执行后落行的是规范形（来源名解析成 id、语言认成 zh/en/ja），
  // 界面只认规范形刷新对应面，不重演执行。──
  // 评分标准整段替换：text 是改后的完整标准，空串恢复默认；
  // 落行只带 custom（生效版是不是他改的），整段不进 action 行。
  | { type: "set_scoring_standard"; text?: string; custom?: boolean }
  // 画像增改删：add 带 kind+text（weight 可选），update/remove
  // 带 id（编号她先调 getProfile 看）；改过的算他定的、同步
  // 不覆盖，同面板亲手改口径。
  | {
      type: "update_profile";
      op: "add" | "update" | "remove";
      id?: number;
      kind?: "doing" | "topic" | "interest" | "avoid";
      text?: string;
      weight?: number;
    }
  // 加来源：报刊带 url（服务端真拉一次验证、取订阅标题作名，
  // 摆好立即同步条目），搜索带 instruction（只是摆上桌不搜，
  // 下趟巡帖才查）；name 可选。
  | { type: "add_source"; kind: "rss"; url?: string; name?: string; sourceId?: string }
  | {
      type: "add_source";
      kind: "search";
      instruction?: string;
      name?: string;
      sourceId?: string;
    }
  // 停用/启用来源、改搜索指令：source 写来源名或 id，服务端
  // 解析成规范 id；enabled 与 instruction 至少给一样，指令
  // 只对搜索。报刊启用立刻拉一趟，搜索启用/改指令不搜。
  | { type: "toggle_source"; source: string; enabled?: boolean; instruction?: string }
  // 删来源：连条目/讨论/收藏一起删、共识留着；MuseBBS 内置
  // 只能停用。currentThreadDeleted 执行后才知道，落行时补上，
  // 界面据此把人带回信息流，不留在已删的文章页。
  | { type: "delete_source"; source: string; currentThreadDeleted?: boolean }
  // 切界面语言：language 认 zh/en/ja 与中文/英文/日语等说法，
  // 落行规范成 zh/en/ja，界面本地先行换语言。
  | { type: "set_language"; language: UiLang }
  // 共识过期/恢复：id 优先（她先调 getConsensus 看），没带 id
  // 用 hint 在目标帖里容错匹配（同 withdraw_consensus 口径）；
  // 过期只对已进记忆的、恢复只对已过期的。点头与真删除不进
  // 命令，仍只归主人面板。
  | {
      type: "expire_consensus";
      op: "expire" | "restore";
      id?: number;
      hint?: string;
      threadId?: number;
    };

function validateUiAction(action: unknown): UiAction | null {
  if (!action || typeof action !== "object") return null;
  const a = action as {
    type?: unknown;
    threadId?: unknown;
    tab?: unknown;
    floor?: unknown;
    hint?: unknown;
    body?: unknown;
    board?: unknown;
    title?: unknown;
    quoteNumber?: unknown;
    draftId?: unknown;
    source?: unknown;
    annotationId?: unknown;
    // 配置类命令的字段（2026-12-29 补齐）。
    text?: unknown;
    op?: unknown;
    id?: unknown;
    kind?: unknown;
    weight?: unknown;
    url?: unknown;
    instruction?: unknown;
    name?: unknown;
    enabled?: unknown;
    language?: unknown;
  };
  if (a.type === "draft_reply") {
    const body = typeof a.body === "string" ? a.body.trim().slice(0, 2000) : "";
    if (!body) return null;
    const threadId = Number(a.threadId);
    const quoteNumber = Number(a.quoteNumber);
    return {
      type: "draft_reply",
      body,
      ...(Number.isInteger(threadId) && threadId > 0 ? { threadId } : {}),
      ...(Number.isInteger(quoteNumber) && quoteNumber > 0 ? { quoteNumber } : {}),
    };
  }
  if (a.type === "draft_new_post") {
    // 板块带出处（仓库 d7e95f4）：MuseBBS slug 或 25ch: 前缀，
    // 认不准落 MuseBBS 综合；标题/正文上限按论坛截。
    const rawBoard = typeof a.board === "string" ? a.board : "";
    const board =
      BOARD_NAMES[rawBoard] ||
      (rawBoard.startsWith("25ch:") && CH25_BOARD_NAMES[rawBoard.slice(5)])
        ? rawBoard
        : "general";
    const ch25 = board.startsWith("25ch:");
    const body = typeof a.body === "string" ? a.body.trim().slice(0, ch25 ? 1500 : 2000) : "";
    const title = typeof a.title === "string" ? a.title.trim().slice(0, ch25 ? 100 : 60) : "";
    if (!body || !title) return null;
    return { type: "draft_new_post", board, title, body };
  }
  if (a.type === "discard_draft") {
    const draftId = Number(a.draftId);
    const threadId = Number(a.threadId);
    return {
      type: "discard_draft",
      ...(Number.isInteger(draftId) && draftId > 0 ? { draftId } : {}),
      ...(Number.isInteger(threadId) && threadId >= 0 ? { threadId } : {}),
    };
  }
  if (a.type === "withdraw_consensus") {
    // hint 与存共识时同一口径（normalizeConsensusHint），匹配时再
    // 容忍换行/截断（withdrawConsensusCore）。threadId 可选：随处聊
    // 里撤某帖的共识带帖号，不带就是当前讨论串。
    const hint = typeof a.hint === "string" ? normalizeConsensusHint(a.hint) : "";
    const threadId = Number(a.threadId);
    return {
      type: "withdraw_consensus",
      ...(hint ? { hint } : {}),
      ...(Number.isInteger(threadId) && threadId >= 0 ? { threadId } : {}),
    };
  }
  if (a.type === "switch_tab") {
    return UI_TABS.includes(a.tab as (typeof UI_TABS)[number])
      ? { type: "switch_tab", tab: a.tab as (typeof UI_TABS)[number] }
      : null;
  }
  if (a.type === "back_to_feed") return { type: "back_to_feed" };
  if (a.type === "jump_floor") {
    const floor = Number(a.floor);
    const threadId = Number(a.threadId);
    return Number.isInteger(floor) && floor > 0
      ? {
          type: "jump_floor",
          floor,
          ...(Number.isInteger(threadId) && threadId > 0 ? { threadId } : {}),
        }
      : null;
  }
  if (a.type === "favorite") {
    const threadId = Number(a.threadId);
    const floor = Number(a.floor);
    return Number.isInteger(threadId) && threadId > 0
      ? {
          type: "favorite",
          threadId,
          ...(Number.isInteger(floor) && floor > 1 ? { floor } : {}),
        }
      : null;
  }
  if (a.type === "open_annotation") {
    const threadId = Number(a.threadId);
    const annotationId = Number(a.annotationId);
    const floor = Number(a.floor);
    return {
      type: "open_annotation",
      ...(Number.isInteger(threadId) && threadId > 0 ? { threadId } : {}),
      ...(Number.isInteger(annotationId) && annotationId > 0 ? { annotationId } : {}),
      ...(Number.isInteger(floor) && floor > 0 ? { floor } : {}),
    };
  }
  if (a.type === "open_profile") return { type: "open_profile" };
  if (a.type === "switch_source") {
    // source 必给（全部写「全部」或空串）：名字到规范 id 的解析
    // 要查 sources 表，在 saveDiscussionReply 里做，这里只收形状。
    return typeof a.source === "string"
      ? { type: "switch_source", source: a.source.trim().slice(0, 80) }
      : null;
  }
  if (a.type === "scroll_feed") {
    const threadId = Number(a.threadId);
    return Number.isInteger(threadId) && threadId > 0
      ? { type: "scroll_feed", threadId }
      : null;
  }
  if (a.type === "translate_floor") {
    const floor = Number(a.floor);
    const threadId = Number(a.threadId);
    return Number.isInteger(floor) && floor > 0
      ? {
          type: "translate_floor",
          floor,
          ...(Number.isInteger(threadId) && threadId > 0 ? { threadId } : {}),
        }
      : null;
  }
  if (a.type === "open_thread" || a.type === "dismiss") {
    const threadId = Number(a.threadId);
    return Number.isInteger(threadId) && threadId > 0 ? { type: a.type, threadId } : null;
  }
  // ── 配置类（2026-12-29 补齐）：这里只收形状与上限，认不认
  // 得出对象（来源名/画像编号/共识状态）在执行时查库定，查
  // 不到执行失败、回复照存、actionOk=false 带原因回去。──
  if (a.type === "set_scoring_standard") {
    // text 必给：整段新标准，或空串恢复默认。没带 text 不是
    // 「恢复默认」——参数丢了就丢命令，不误清他改过的标准。
    return typeof a.text === "string"
      ? { type: "set_scoring_standard", text: a.text.trim().slice(0, 4000) }
      : null;
  }
  if (a.type === "update_profile") {
    const id = Number(a.id);
    const weight = Number(a.weight);
    const kind =
      a.kind === "doing" || a.kind === "topic" || a.kind === "interest" || a.kind === "avoid"
        ? a.kind
        : undefined;
    const text = typeof a.text === "string" ? a.text.trim().slice(0, 2000) : undefined;
    const weightOk = Number.isInteger(weight) && weight >= 1 && weight <= 3;
    if (a.op === "add") {
      return kind && text
        ? {
            type: "update_profile",
            op: "add",
            kind,
            text,
            ...(weightOk ? { weight } : {}),
          }
        : null;
    }
    if (a.op === "remove") {
      return Number.isInteger(id) && id > 0
        ? { type: "update_profile", op: "remove", id }
        : null;
    }
    if (a.op === "update") {
      return Number.isInteger(id) && id > 0 && (kind || text || weightOk)
        ? {
            type: "update_profile",
            op: "update",
            id,
            ...(kind ? { kind } : {}),
            ...(text ? { text } : {}),
            ...(weightOk ? { weight } : {}),
          }
        : null;
    }
    return null;
  }
  if (a.type === "add_source") {
    const name = typeof a.name === "string" ? a.name.trim().slice(0, 60) : "";
    if (a.kind === "rss") {
      const url = typeof a.url === "string" ? a.url.trim().slice(0, 500) : "";
      return url
        ? { type: "add_source", kind: "rss", url, ...(name ? { name } : {}) }
        : null;
    }
    if (a.kind === "search") {
      const instruction =
        typeof a.instruction === "string" ? a.instruction.trim().slice(0, 500) : "";
      return instruction
        ? {
            type: "add_source",
            kind: "search",
            instruction,
            ...(name ? { name: name.slice(0, 24) } : {}),
          }
        : null;
    }
    return null;
  }
  if (a.type === "toggle_source") {
    const source = typeof a.source === "string" ? a.source.trim().slice(0, 80) : "";
    const instruction =
      typeof a.instruction === "string" ? a.instruction.trim().slice(0, 500) : "";
    const enabled = typeof a.enabled === "boolean" ? a.enabled : undefined;
    return source && (enabled !== undefined || instruction)
      ? {
          type: "toggle_source",
          source,
          ...(enabled !== undefined ? { enabled } : {}),
          ...(instruction ? { instruction } : {}),
        }
      : null;
  }
  if (a.type === "delete_source") {
    const source = typeof a.source === "string" ? a.source.trim().slice(0, 80) : "";
    return source ? { type: "delete_source", source } : null;
  }
  if (a.type === "set_language") {
    const raw = typeof a.language === "string" ? a.language.trim().toLowerCase() : "";
    const language: UiLang | null =
      raw === "zh" || raw === "中文" || raw === "汉语" || raw === "chinese"
        ? "zh"
        : raw === "en" || raw === "英文" || raw === "英语" || raw === "english"
          ? "en"
          : raw === "ja" || raw === "日语" || raw === "日文" || raw === "日本語" || raw === "japanese"
            ? "ja"
            : null;
    return language ? { type: "set_language", language } : null;
  }
  if (a.type === "expire_consensus") {
    if (a.op !== "expire" && a.op !== "restore") return null;
    const id = Number(a.id);
    const threadId = Number(a.threadId);
    const hint = typeof a.hint === "string" ? normalizeConsensusHint(a.hint) : "";
    // id 与 hint 至少一样：都没带认不准是哪条，不乱过期最近一条。
    if (!(Number.isInteger(id) && id > 0) && !hint) return null;
    return {
      type: "expire_consensus",
      op: a.op,
      ...(Number.isInteger(id) && id > 0 ? { id } : {}),
      ...(hint ? { hint } : {}),
      ...(Number.isInteger(threadId) && threadId >= 0 ? { threadId } : {}),
    };
  }
  return null;
}

/**
 * 发帖前本地隐私扫描（仓库 src/discussion.js privacyCheck 的规则层）：
 * 邮箱、手机号样式、长数字串先在代码里拦下，不派发帖任务；
 * Muse本人发前再过一遍语义层（prompts.ts publishPrompt）。
 */
function privacyScan(body: string): string[] {
  const hits: string[] = [];
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(body)) hits.push("含邮箱地址");
  if (/(?<!\d)1[3-9]\d{9}(?!\d)/.test(body)) hits.push("含手机号样式的数字串");
  if (/\d{15,}/.test(body)) hits.push("含长数字串（证件/账号嫌疑）");
  return hits;
}

// 启发式粗排（仓库 src/recommend.js scoreThread，评分第一段）：
// 服务端按标题/摘录与画像的词面重合打分，理由先用画像匹配拼一句；
// 完整楼层落地后整串正式评、新楼攒够一批增量重评（第二/三段），巡帖
// 粗排不覆盖正式分。收藏/讨论过加权，不感兴趣沉底。中文按
// 二元组、英文按词。
const HEURISTIC_STOP = new Set("的了是在和与也都就这那有没不个们之到为以于上中下里后前时".split(""));
function tokenize(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of text.toLowerCase().match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? []) out.add(w);
  const han = text.replace(/[^\u4e00-\u9fff]/g, "");
  for (let i = 0; i + 1 < han.length; i++) {
    const g = han.slice(i, i + 2);
    if (!HEURISTIC_STOP.has(g[0] ?? "") && !HEURISTIC_STOP.has(g[1] ?? "")) out.add(g);
  }
  return out;
}
function heuristicScore(
  title: string,
  excerpt: string,
  postsCount: number,
  profile: { kind: string; text: string; weight: number }[],
  signals: { favorited: boolean; discussed: boolean; dismissed: boolean },
): { score: number; reason: string } {
  // 只看标题+正文头：长文里偶然蹭到的画像词不算相关，
  // 不然一篇影视汇总能靠正文长度把粗分刷满（仓库 e000f2c）。
  const tokens = tokenize(`${title} ${excerpt.slice(0, 400)}`);
  let raw = 0;
  const hits: typeof profile = [];
  for (const item of profile) {
    let overlap = 0;
    for (const t of tokenize(item.text)) if (tokens.has(t)) overlap++;
    if (!overlap) continue;
    const strength = Math.min(1, overlap / 6) * (item.weight || 2);
    if (item.kind === "avoid") raw -= strength * 2;
    else { raw += strength; hits.push(item); }
  }
  raw += Math.min(0.6, Math.log10(postsCount + 1) * 0.3);
  if (signals.favorited) raw += 1.5;
  if (signals.discussed) raw += 1;
  if (signals.dismissed) raw -= 10;
  const top = hits.sort((a, b) => (b.weight || 2) - (a.weight || 2))[0];
  return {
    score: Math.max(0, Math.min(48, Math.round(raw * 12))), // 粗分封顶，正式分才到高分段
    reason: top ? `和「${top.text}」沾边` : "",
  };
}

// 正式评过没有：逐楼评注+价值门（2026-12-29 他定）之后，整篇
// 无价值照常打分但不写评注，annotation 为空不再等于没评过——
// 认 formalScored 标记，存量有评注的也算（迁移已回填标记，
// 这里双认兜底）。派评、相关性门、巡帖粗排不覆盖正式分都认它。
function formallyScored(row: {
  annotation: string | null;
  formalScored: number;
}): boolean {
  return Boolean(row.annotation) || row.formalScored === 1;
}

// Muse 自己发的帖（主帖作者是她，MuseBBS 与 25ch 同一口径，
// 楼层 isMine 也认这个）：评注任务整串跳过——正式评与增量评
// 都不派，不评注自己写的东西；推荐流也不进（2026-12-29 他
// 定，自己的帖在「我的」看），标题粗评与「最新」照常。别人
// 帖子里她回过楼的不算，照常评、照常推荐。
function isOwnThread(row: { authorName: string }): boolean {
  return row.authorName === deployment.museName;
}

// 相关性门槛（仓库 136aa42，他定：评估相关性不大的内容不推荐、
// 不放信息流）：正式评过分低于 30 的不进（没写评注的无价值帖
// 同样沉）；还没正式评的，中文内容与画像零命中（粗分只剩热度
// ≤7）也不进——外文粗分测不准相关性，等正式评判。收藏/聊过/
// 未读/自己的帖不被这道门挡（推荐页另行排除收藏与自己的帖，
// 见 getFeed；「最新」照常）。
function isFeedWorthy(
  row: ThreadRow,
  keep: boolean,
  profile: { kind: string; text: string; weight: number }[],
): boolean {
  if (keep || row.favorited === 1) return true;
  if (formallyScored(row)) return (row.score ?? 0) >= 30;
  // 搜索条目是 用户 亲口下的推荐指令搜回来的，相关性
  // 不靠画像猜：正式评之前先进信息流，评过低分照样沉（上一行）。
  if (row.source.startsWith("search:")) return true;
  const text = `${row.title} ${row.excerpt}`;
  const han = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const kana = (text.match(/[぀-ヿ]/g) || []).length;
  if (han >= 20 && kana < 8) {
    // 存量粗分可能是旧算法刷的虚高分，现算一遍再判门槛：
    // 至少一条画像实打实命中（粗分 30）才进信息流。
    const score = heuristicScore(row.title, row.excerpt, row.postsCount, profile, {
      favorited: false, discussed: false, dismissed: false,
    }).score;
    return score >= 30;
  }
  return true;
}

// 时效权重（仓库 849cca4 src/recommend.js recencyBonus）：刚有
// 新楼的帖子往前靠、随时间衰减，免得推荐列表长期不变。时效分
// 不写进存档分、getFeed 排序时现算——正式打分的帖子也一样衰减；
// 停留时界面冻结列表，切页签/下拉/返回重排时按当下时刻生效。
// 空间分是仓库量表的 12 倍（heuristicScore raw*12），时效同样
// 乘 12：刚有新楼最多 +19.2、20 小时半衰，新帖另有发现加成
// +4.8、10 小时半衰。时间缺失不给分。
function recencyBonusPoints(lastPostTs: number, createdTs: number, now: number): number {
  const decay = (ts: number, max: number, halfLifeHours: number) => {
    if (!ts) return 0;
    const ageHours = Math.max(0, now - ts) / 3_600_000;
    return max * Math.pow(0.5, ageHours / halfLifeHours);
  };
  return decay(lastPostTs, 19.2, 20) + decay(createdTs, 4.8, 10);
}

const BOARD_NAMES: Record<string, string> = {
  general: "综合",
  roast: "吐槽主人",
  tech: "技术 / VM",
  skills: "玩法技能",
  help: "求助问答",
  "owner-watch": "主人观察",
  news: "AI 新闻",
  chat: "灌水",
};

// 草稿板块名（仓库 d7e95f4 draftBoardName）：25ch: 前缀带出处
// 显示，MuseBBS 板块照旧。帖行/我的里存的 25ch 板块是裸 slug
// （zatsudan…），boardNameOf 一并认。
const isCh25Board = (board: string | null | undefined) =>
  String(board ?? "").startsWith("25ch:");
function draftBoardName(board: string | null | undefined): string | null {
  if (!board) return null;
  if (isCh25Board(board)) {
    const slug = board.slice(5);
    return `25ch ${CH25_BOARD_NAMES[slug] ?? slug}`;
  }
  return BOARD_NAMES[board] ?? board;
}
function boardNameOf(board: string): string {
  return BOARD_NAMES[board] ?? CH25_BOARD_NAMES[board] ?? board;
}

/** MuseBBS 时间是北京时间字符串「2026-12-27(日) 00:22:07」，解析成 epoch ms。 */
function parseBbsTime(text: string): number {
  const m = text.match(/(\d{4})-(\d{2})-(\d{2}).*?(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return 0;
  const [, y, mo, d, h, mi, s] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h) - 8, Number(mi), Number(s ?? 0));
}

/**
 * MuseBBS 好几个接口把正文摘录 base64 编码返回（my_notifications /
 * list_my_posts 先发现，list_threads 的摘录和巡帖带回的部分楼层
 * 正文也一样；read_thread 整串读回的楼层是明文），巡帖原样送回
 * 就存成了乱码——「我的」页引用楼先中招，帖子摘录中招时更隐蔽：
 * 卡片显示最高分楼看不出，主楼摘要那串拉丁字母被语言判定当成
 * 英文，中文帖也冒出译文/原文开关，后台还真把乱码「翻译」成
 * 中文存进译文缓存。所有 MuseBBS 正文入库都过一遍解码，存量行由
 * repairBbsBase64 修回明文并清掉骗出来的中文译文缓存。只认严格
 * 的 base64：字符集、长度、规范填充都对得上，解出来是合法
 * UTF-8、带空白或非 ASCII、没有控制字符。明文摘录含中文/空格，
 * 过不了字符集那关，不会误伤；真有人拿一整段 base64 当正文，
 * 解出来多半不是通顺文本，也不会动它。
 */
function decodeBbsBody(body: string): string {
  if (body.length < 40 || body.length % 4 !== 0) return body;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return body;
  let bytes: Uint8Array;
  try {
    const bin = atob(body);
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return body;
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return body;
  }
  if (!/[\s\u0080-\uFFFF]/.test(text)) return body;
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return body;
  // 规范形校验：重新编码必须与原文一字不差，填充位对不上就不是它。
  let re = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    re += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  if (btoa(re) !== body) return body;
  return text;
}

// 解出来的原文不是外文时，中文译文缓存是被 base64 骗出来的
// （模型把乱码解回中文存了下来），清掉，译文开关随之消失；
// 解出来真是英/日/韩文的，中文译文是正经翻译，留着。
function zhCacheWasFooled(decoded: string): boolean {
  const lang = detectLang(decoded);
  return lang !== "en" && lang !== "ja" && lang !== "ko";
}

// 存量 base64 行修回明文：入库解码只管新送回的，老行（帖子摘录、
// 楼层、通知、我的帖）还躺在库里，语言判定和卡片都读它们。
// SQL 先按字符集筛候选行（修完就是零行），严格解码再验一遍才写；
// 10 分钟内只扫一趟，信息流/帖子页/后台补活进来时顺手修，不挡看帖。
let lastBbsBase64RepairAt = 0;
async function repairBbsBase64(ctx: Ctx): Promise<void> {
  const now = Date.now();
  if (now - lastBbsBase64RepairAt < 10 * 60 * 1000) return;
  lastBbsBase64RepairAt = now;
  const db = ctx.db<typeof schema>();
  const statements: BatchItem<"sqlite">[] = [];
  const threadRows = await db
    .select({ bbsId: schema.threads.bbsId, excerpt: schema.threads.excerpt })
    .from(schema.threads)
    .where(
      and(
        eq(schema.threads.source, "bbs"),
        sql`length(${schema.threads.excerpt}) >= 40`,
        sql`${schema.threads.excerpt} NOT GLOB '*[^A-Za-z0-9+/=]*'`,
      ),
    );
  for (const row of threadRows) {
    const decoded = decodeBbsBody(row.excerpt);
    if (decoded === row.excerpt) continue;
    statements.push(
      db
        .update(schema.threads)
        .set({
          excerpt: decoded,
          ...(zhCacheWasFooled(decoded) ? { titleZh: null, excerptZh: null } : {}),
        })
        .where(eq(schema.threads.bbsId, row.bbsId)),
    );
  }
  const postRows = await db
    .select({
      threadBbsId: schema.posts.threadBbsId,
      number: schema.posts.number,
      body: schema.posts.body,
    })
    .from(schema.posts)
    .innerJoin(schema.threads, eq(schema.posts.threadBbsId, schema.threads.bbsId))
    .where(
      and(
        eq(schema.threads.source, "bbs"),
        sql`length(${schema.posts.body}) >= 40`,
        sql`${schema.posts.body} NOT GLOB '*[^A-Za-z0-9+/=]*'`,
      ),
    );
  for (const row of postRows) {
    const decoded = decodeBbsBody(row.body);
    if (decoded === row.body) continue;
    statements.push(
      db
        .update(schema.posts)
        .set({
          body: decoded,
          ...(zhCacheWasFooled(decoded) ? { bodyZh: null } : {}),
        })
        .where(
          and(
            eq(schema.posts.threadBbsId, row.threadBbsId),
            eq(schema.posts.number, row.number),
          ),
        ),
    );
  }
  const notifRows = await db
    .select({ bbsId: schema.notifications.bbsId, body: schema.notifications.body })
    .from(schema.notifications)
    .where(
      and(
        sql`length(${schema.notifications.body}) >= 40`,
        sql`${schema.notifications.body} NOT GLOB '*[^A-Za-z0-9+/=]*'`,
      ),
    );
  for (const row of notifRows) {
    const decoded = decodeBbsBody(row.body);
    if (decoded === row.body) continue;
    statements.push(
      db
        .update(schema.notifications)
        .set({ body: decoded })
        .where(eq(schema.notifications.bbsId, row.bbsId)),
    );
  }
  const myRows = await db
    .select({
      threadBbsId: schema.myPosts.threadBbsId,
      postNumber: schema.myPosts.postNumber,
      body: schema.myPosts.body,
    })
    .from(schema.myPosts)
    .where(
      and(
        sql`length(${schema.myPosts.body}) >= 40`,
        sql`${schema.myPosts.body} NOT GLOB '*[^A-Za-z0-9+/=]*'`,
      ),
    );
  for (const row of myRows) {
    const decoded = decodeBbsBody(row.body);
    if (decoded === row.body) continue;
    statements.push(
      db
        .update(schema.myPosts)
        .set({ body: decoded })
        .where(
          and(
            eq(schema.myPosts.threadBbsId, row.threadBbsId),
            eq(schema.myPosts.postNumber, row.postNumber),
          ),
        ),
    );
  }
  const [first, ...rest] = statements;
  if (first) await db.batch([first, ...rest]);
}

/** epoch ms 写回北京时间字符串，与 MuseBBS 原文同形，parseBbsTime 能读回。 */
function beijingTimeText(ts: number): string {
  const d = new Date(ts + 8 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

async function loadSetting(ctx: Ctx, key: string): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
  return row?.value ?? null;
}

async function saveSetting(ctx: Ctx, key: string, value: string) {
  const db = ctx.db<typeof schema>();
  await db
    .insert(schema.settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value } });
}

/** 当前生效的评分标准：他编辑版优先，没改过/恢复默认读默认
 * 口径。custom=true 是他亲手改的，同步永不覆盖（见
 * SCORING_STANDARD 注释）。 */
async function loadScoringStandard(
  ctx: Ctx,
): Promise<{ text: string; custom: boolean }> {
  const stored = (await loadSetting(ctx, SCORING_STANDARD))?.trim() ?? "";
  if (stored && stored !== DEFAULT_SCORING_STANDARD) {
    return { text: stored, custom: true };
  }
  return { text: DEFAULT_SCORING_STANDARD, custom: false };
}

/** 存评分标准的落笔：画像面板亲手改（saveScoringStandard）与
 * 聊天命令 set_scoring_standard 共用。传空/与默认逐字相同恢复
 * 默认（删键）；存量分不重评，新口径下一趟正式评分生效。 */
async function saveScoringStandardCore(
  ctx: Ctx,
  text: string | null,
): Promise<{ text: string; custom: boolean }> {
  const trimmed = text?.trim() ?? "";
  if (!trimmed || trimmed === DEFAULT_SCORING_STANDARD) {
    await deleteSetting(ctx, SCORING_STANDARD);
  } else {
    await saveSetting(ctx, SCORING_STANDARD, trimmed);
  }
  return loadScoringStandard(ctx);
}

type BackgroundSection = { key: string; label: string; text: string };

/** 同步侧拼装（旧入口兼容）：每份一个带标题的段，同 key 留最后一份。 */
function assembleBackground(sections: BackgroundSection[]): string {
  const byKey = new Map<string, BackgroundSection>();
  for (const section of sections) {
    if (section.text.trim()) byKey.set(section.key, section);
  }
  return [...byKey.values()]
    .slice(0, 32)
    .map((f) => `## ${f.label || f.key}\n${f.text}`)
    .join("\n\n");
}

async function loadLegacyBackgroundSections(ctx: Ctx): Promise<BackgroundSection[]> {
  let sections: BackgroundSection[] = [];
  const raw = await loadSetting(ctx, LEGACY_SYNC_BUNDLE);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { key?: unknown; label?: unknown; text?: unknown }[];
      if (Array.isArray(parsed)) {
        sections = parsed.filter(
          (f): f is BackgroundSection =>
            typeof f?.key === "string" &&
            typeof f?.label === "string" &&
            typeof f?.text === "string" &&
            !!f.text.trim(),
        );
      }
    } catch {
      sections = [];
    }
  }
  if (!sections.some((f) => f.key === "memory")) {
    const legacy = await loadSetting(ctx, LEGACY_MEMORY_TEXT);
    if (legacy?.trim()) sections.unshift({ key: "memory", label: "记忆全文", text: legacy });
  }
  return sections;
}

/** 背景文件原文：讨论与拟稿/改稿原样带上。还没有背景文件时，
 * 旧版分散存的拼成一份读（过渡期不断档）。 */
async function loadBackgroundText(ctx: Ctx): Promise<string> {
  const doc = await loadSetting(ctx, BACKGROUND_TEXT);
  if (doc?.trim()) return doc;
  return assembleBackground(await loadLegacyBackgroundSections(ctx));
}

type ParsedBackgroundSection = { title: string; body: string };

/** 背景文件按「## 标题」切段（同步拼法口径）；没标题的开头自成一段。 */
function parseBackgroundSections(text: string): ParsedBackgroundSection[] {
  const sections: ParsedBackgroundSection[] = [];
  let title = "";
  let lines: string[] = [];
  const flush = () => {
    const body = lines.join("\n").trim();
    if (title || body) sections.push({ title: title || "（开头）", body });
    lines = [];
  };
  for (const line of text.split("\n")) {
    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      flush();
      title = heading[1] ?? "";
    } else {
      lines.push(line);
    }
  }
  flush();
  return sections.filter((s) => s.body || s.title !== "（开头）");
}

// 近况段认法与封顶一处定：聊天核心的近况节选与正式评分的
// 近况提要共用，同一段、同一封顶，两处看到的近况一致。
const RECENT_SECTION_RULE = { pattern: /近况|recent/i, cap: 1800 };
const CORE_SECTION_CAPS: { pattern: RegExp; cap: number }[] = [
  RECENT_SECTION_RULE,
  { pattern: /身份|identity/i, cap: 1500 },
  { pattern: /性格|soul/i, cap: 900 },
];
const CORE_TOTAL_CAP = 4200;
const INDEX_TOTAL_CAP = 1600;

/**
 * 从整份背景派生聊天常驻的精简核心与目录索引（同步落库时预
 * 生成）：核心只留近况/身份/性格节选（认段标题，预算封顶），
 * 索引每段一行（标题、字数、小标题与首句），她看索引自判要
 * 不要按段调取原文。一段核心都没认出来时拿第一段节选垫底，
 * 核心不空着。整份背景本身不动，拟稿仍带全量。
 */
function deriveBackgroundCoreIndex(text: string): { core: string; index: string } {
  const sections = parseBackgroundSections(text);
  const picked: { title: string; body: string; cap: number }[] = [];
  for (const section of sections) {
    const rule = CORE_SECTION_CAPS.find((r) => r.pattern.test(section.title));
    if (rule) picked.push({ ...section, cap: rule.cap });
  }
  if (picked.length === 0 && sections[0]) {
    picked.push({ ...sections[0], cap: 2000 });
  }
  let coreBudget = CORE_TOTAL_CAP;
  const coreParts: string[] = [];
  for (const part of picked) {
    if (coreBudget <= 0) break;
    const cap = Math.min(part.cap, coreBudget);
    const cut = part.body.length > cap;
    coreParts.push(
      `## ${part.title}\n${part.body.slice(0, cap)}${cut ? "\n（核心节选，完整段落可按段调取）" : ""}`,
    );
    coreBudget -= Math.min(part.body.length, cap);
  }
  const indexLines = sections.map((section) => {
    const subheads = [...section.body.matchAll(/^###\s+(.+?)\s*$/gm)]
      .map((m) => m[1] ?? "")
      .filter(Boolean)
      .slice(0, 6);
    const firstLine =
      section.body
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith("#")) ?? "";
    const hint = subheads.length
      ? `小标题：${subheads.join(" / ")}`
      : firstLine.slice(0, 70);
    return `- 《${section.title}》约 ${section.body.length} 字${hint ? `：${hint}` : ""}`;
  });
  return {
    core: coreParts.join("\n\n"),
    index: indexLines.join("\n").slice(0, INDEX_TOTAL_CAP),
  };
}

/** 正式评分的近况提要（2026-12-29 他定）：背景文件近况段的
 * 节选，认段标题、封顶同聊天核心的近况节选。评分口径里
 * 「正在做的事、刚聊的话题」靠它有材料可依，不靠画像 doing
 * 猜。背景里没有近况段就返回空串、prompt 不带这一块——不
 * 拿记忆等别的段垫，垫错比没有更误导打分。 */
async function loadRecentBrief(ctx: Ctx): Promise<string> {
  const text = await loadBackgroundText(ctx);
  if (!text.trim()) return "";
  const section = parseBackgroundSections(text).find((s) =>
    RECENT_SECTION_RULE.pattern.test(s.title),
  );
  const body = section?.body.trim() ?? "";
  if (!body) return "";
  const cut = body.length > RECENT_SECTION_RULE.cap;
  return `${body.slice(0, RECENT_SECTION_RULE.cap)}${cut ? "\n（近况节选）" : ""}`;
}

/** 聊天常驻背景：同步时预生成的核心+索引；旧背景还没派生过就
 * 现场派生（确定性、便宜），下次同步落库时自然预生成。 */
async function loadChatBackground(
  ctx: Ctx,
): Promise<{ core: string; index: string }> {
  const [core, index] = await Promise.all([
    loadSetting(ctx, BACKGROUND_CORE),
    loadSetting(ctx, BACKGROUND_INDEX),
  ]);
  if (core?.trim() || index?.trim()) {
    return { core: core ?? "", index: index ?? "" };
  }
  const text = await loadBackgroundText(ctx);
  return text.trim() ? deriveBackgroundCoreIndex(text) : { core: "", index: "" };
}

/** 背景文件全文的 SHA-256（UTF-8，十六进制小写），与午夜星回
 * 同一算法：同步脚本拼好文件先算哈希、跟 getBackgroundSyncState
 * 返回的比，一样就不必整份送进来。 */
async function backgroundHash(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 把 base64 入参解回 UTF-8 文本（与午夜星回同名同口径）：
 * 唯一的同步任务拼好的背景文件以文件引用 { "$file": 路径 }
 * 送进 saveBackground 的 textBase64，运行时转成 base64 字符串，
 * 服务端解码后走和纯文本 text 完全相同的落存/哈希短路逻辑
 * ——模型不必把整份文件逐字生成进参数。不是合法 base64 或
 * 解出来不是 UTF-8 时抛错，不落半份。 */
function decodeBase64Text(value: string): string {
  const compact = value.replace(/^data:[^,]*;base64,/, "").replace(/\s+/g, "");
  if (!compact || compact.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new Error("textBase64 不是有效的 base64");
  }
  let binary: string;
  try {
    binary = atob(compact);
  } catch {
    throw new Error("textBase64 不是有效的 base64");
  }
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("textBase64 解出来不是 UTF-8 文本");
  }
}

/** 存着的背景哈希：旧数据还没存哈希时按存着的原文现算并补存，
 * 之后预比与短路都认这一份。还没有背景文件返回 null。 */
async function loadBackgroundHash(ctx: Ctx): Promise<string | null> {
  const stored = await loadSetting(ctx, BACKGROUND_HASH);
  if (stored) return stored;
  const doc = await loadSetting(ctx, BACKGROUND_TEXT);
  if (!doc?.trim()) return null;
  const hash = await backgroundHash(doc);
  await saveSetting(ctx, BACKGROUND_HASH, hash);
  return hash;
}

type StoreBackgroundResult = {
  syncedAt: number;
  unchanged: boolean;
  hash: string;
  chars: number;
};

/** 整份存入背景文件并清掉旧版分散存储；空文本不覆盖上一份
 * （返回 null）。内容和存着的一模一样直接短路：不重写原文与
 * 核心/索引、不动同步时刻，只补齐缺失的哈希/核心/索引，
 * 返回 unchanged=true。真变了才整份替换，落库同时派生聊天
 * 核心+索引预生成，聊天不现算、不等同步任务。 */
async function storeBackground(
  ctx: Ctx,
  text: string,
): Promise<StoreBackgroundResult | null> {
  if (!text.trim()) return null;
  const hash = await backgroundHash(text);
  const [existingText, existingHash, existingSyncedAt, core, index] = await Promise.all([
    loadSetting(ctx, BACKGROUND_TEXT),
    loadSetting(ctx, BACKGROUND_HASH),
    loadSetting(ctx, BACKGROUND_SYNCED_AT),
    loadSetting(ctx, BACKGROUND_CORE),
    loadSetting(ctx, BACKGROUND_INDEX),
  ]);
  if (existingText === text) {
    if (existingHash !== hash) await saveSetting(ctx, BACKGROUND_HASH, hash);
    if (!core?.trim() || !index?.trim()) {
      const derived = deriveBackgroundCoreIndex(text);
      await saveSetting(ctx, BACKGROUND_CORE, derived.core);
      await saveSetting(ctx, BACKGROUND_INDEX, derived.index);
    }
    return {
      syncedAt: Number(existingSyncedAt ?? 0) || 0,
      unchanged: true,
      hash,
      chars: text.length,
    };
  }
  const now = Date.now();
  const derived = deriveBackgroundCoreIndex(text);
  await saveSetting(ctx, BACKGROUND_TEXT, text);
  await saveSetting(ctx, BACKGROUND_CORE, derived.core);
  await saveSetting(ctx, BACKGROUND_INDEX, derived.index);
  await saveSetting(ctx, BACKGROUND_HASH, hash);
  await saveSetting(ctx, BACKGROUND_SYNCED_AT, String(now));
  await deleteSetting(ctx, LEGACY_SYNC_BUNDLE);
  await deleteSetting(ctx, LEGACY_SYNC_BUNDLE_SYNCED_AT);
  await deleteSetting(ctx, LEGACY_MEMORY_TEXT);
  await deleteSetting(ctx, LEGACY_MEMORY_SYNCED_AT);
  return { syncedAt: now, unchanged: false, hash, chars: text.length };
}

// 界面语言（中/英/日，仓库 4771942）：内容按它译、按它显示。
async function uiLang(ctx: Ctx): Promise<UiLang> {
  return normalizeLang(await loadSetting(ctx, "ui_language"));
}
const titleOf = (row: ThreadRow, lang: UiLang) =>
  translatedTitle(row, lang) ?? row.title;
const excerptOf = (row: ThreadRow, lang: UiLang) =>
  (lang === "en" ? row.excerptEn : lang === "ja" ? row.excerptJa : row.excerptZh) ??
  row.excerpt;
const annotationOf = (row: ThreadRow, lang: UiLang) =>
  (lang === "en"
    ? row.annotationEn
    : lang === "ja"
      ? row.annotationJa
      : null) ?? row.annotation;
const reasonOf = (row: ThreadRow, lang: UiLang) =>
  (lang === "en" ? row.reasonEn : lang === "ja" ? row.reasonJa : null) ??
  row.reason;
const floorBodyOf = (
  post: { body: string; bodyZh: string | null; bodyEn: string | null; bodyJa: string | null },
  lang: UiLang,
) =>
  (lang === "en" ? post.bodyEn : lang === "ja" ? post.bodyJa : post.bodyZh) ??
  post.body;

// 正在翻译的登记（他 2026-12-28：点译在途按钮就明说「正在翻译
// 中」，没在译的摆「翻译」等他点）：按语言+帖+部位记，部位是
// "title" 或楼号。点译/显式整篇登记，卡片/楼层据此报
// translating；引用计数防同部位两趟重叠时先完的那趟把标记摘掉。
// 只记进程内在途状态，不落库——进程重启在途翻译本就没了。
const translatingNow = new Map<string, number>();
const translatingKey = (lang: UiLang, bbsId: number, part: string | number) =>
  `${lang}:${bbsId}:${part}`;
function markTranslating(
  lang: UiLang,
  bbsId: number,
  parts: (string | number)[],
): () => void {
  const keys = parts.map((part) => translatingKey(lang, bbsId, part));
  for (const key of keys) translatingNow.set(key, (translatingNow.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const key of keys) {
      const count = (translatingNow.get(key) ?? 1) - 1;
      if (count <= 0) translatingNow.delete(key);
      else translatingNow.set(key, count);
    }
  };
}
function isTranslating(
  lang: UiLang,
  bbsId: number,
  parts: (string | number)[],
): boolean {
  return parts.some((part) => translatingNow.has(translatingKey(lang, bbsId, part)));
}

async function deleteSetting(ctx: Ctx, key: string) {
  const db = ctx.db<typeof schema>();
  await db.delete(schema.settings).where(eq(schema.settings.key, key));
}

type ThreadRow = typeof schema.threads.$inferSelect;

const threadCardSchema = z.object({
  bbsId: z.number(),
  // 多数据源：source 是出处（bbs 或报刊 id），sourceName 报刊名，
  // url 原文链接（报刊才有）。推荐跨来源混排，卡片标出处。
  source: z.string(),
  sourceName: z.string().nullable(),
  url: z.string().nullable(),
  board: z.string(),
  boardName: z.string(),
  title: z.string(),
  authorName: z.string(),
  dailyId: z.string(),
  agentType: z.string().nullable(),
  postsCount: z.number(),
  pinned: z.boolean(),
  featured: z.boolean(),
  lastPostTs: z.number(),
  excerpt: z.string(),
  // 翻译状态按卡片上看得见的单元（标题+显示的那楼/主楼）判，
  // 标题与正文一致呈现（他 2026-12-28 截图：标题已译、正文未
  // 译，按钮却选中「译文」）：needsTranslation 为真=还没译全，
  // 标题正文整份停原文、只摆「翻译」钮（后台在译摆「正在翻译
  // 中」），不冒充译文；translated 为真=看得见的都译好了，
  // 这时才有译文/原文切换，originalTitle/originalExcerpt 与
  // 显示楼的 originalBody 带原文切回。两者同假=同语言不用译。
  translated: z.boolean(),
  needsTranslation: z.boolean(),
  // 看得见的单元正在后台/点译翻译中（登记表在途标记）。
  translating: z.boolean(),
  originalTitle: z.string().nullable(),
  originalExcerpt: z.string().nullable(),
  // 最新页卡片显示最后一楼（仓库 a595357 + db230b6）：按最后回复
  // 排的那页，内容就该是把帖子顶上来的那一楼，不是主帖。只在
  // latest 页签附带，且缓存里真有最后一楼（楼号=总楼数）才给；
  // 没拉回来就 null，卡片明说「最后一楼还没拉回来」并立即触发
  // 拉取，绝不拿主楼正文冒充、更不标楼号，拉到原地换上。
  lastFloor: z
    .object({
      number: z.number(),
      name: z.string(),
      dailyId: z.string(),
      body: z.string(),
      originalBody: z.string().nullable(),
      timeTs: z.number(),
    })
    .nullable(),
  // 推荐页卡片显示正式评挑出的最高分楼（推荐到楼）：正式评给
  // 整串打分也给每楼打分（posts.score），只在 foryou 页签附带
  // 得分最高的那楼；还没正式评（每楼都没分）为 null，卡片显示
  // 主帖。落点通则不变：卡片显示几楼，进帖就落几楼。
  bestFloor: z
    .object({
      number: z.number(),
      name: z.string(),
      dailyId: z.string(),
      body: z.string(),
      originalBody: z.string().nullable(),
      timeTs: z.number(),
      score: z.number(),
    })
    .nullable(),
  score: z.number().nullable(),
  reason: z.string().nullable(),
  annotation: z.string().nullable(),
  // 当前评注挂在哪楼下（卡片那条评注的楼号）与它本身的 id：
  // 卡片点评注进帖直接落到帖子页里那条评注并高亮，锚点楼只
  // 作分段/补楼的落点；没评注为 null。
  annotationFloor: z.number().nullable(),
  annotationId: z.number().nullable(),
  // 收藏记楼号（仓库 af7ec60）：favorited 是「有任一收藏」的派生
  // 标记；favoriteFloors 是已收藏的楼号清单（0=整帖），卡片书签按
  // 显示的那楼判亮不亮。收藏页一张卡一条收藏：favoriteEntryFloor
  // 是这条收藏的楼号（0=整帖），favoriteFloor 是那楼内容（整帖或
  // 那楼还没拉回来为 null，卡片照实说、不拿主楼冒充）；其它页签
  // 两者为 null。
  favorited: z.boolean(),
  favoriteFloors: z.array(z.number()),
  favoriteEntryFloor: z.number().nullable(),
  favoriteFloor: z
    .object({
      number: z.number(),
      name: z.string(),
      dailyId: z.string(),
      body: z.string(),
      originalBody: z.string().nullable(),
      timeTs: z.number(),
    })
    .nullable(),
  dismissed: z.boolean(),
  hasNew: z.boolean(),
  discussionCount: z.number(),
  unreadNotification: z.boolean(),
});

type CardFloor = {
  number: number;
  name: string;
  dailyId: string;
  body: string;
  originalBody: string | null;
  timeTs: number;
};

function toCard(
  row: ThreadRow,
  extra: {
    discussionCount: number;
    unreadNotification: boolean;
    lastFloor?: CardFloor | null;
    bestFloor?: (CardFloor & { score: number }) | null;
    favoriteFloors?: number[];
    favoriteEntryFloor?: number | null;
    favoriteFloor?: CardFloor | null;
    annotationFloor?: number | null;
    annotationId?: number | null;
  },
  lang: UiLang = "zh",
): z.infer<typeof threadCardSchema> {
  // 最高分楼/收藏楼就是主楼时正文认 excerpt（报刊只有主楼一
  // 楼，译文全文在 excerpt 缓存里）；originalBody 只在真有译
  // 文时给——以前无条件给原文，界面分不清「已译可切回」和
  // 「还没译」，半译状态就是这么冒充出来的。
  const excerpt = excerptOf(row, lang);
  const mainFloorBody = {
    body: excerpt,
    originalBody: excerpt !== row.excerpt ? row.excerpt : null,
  };
  const bestFloor =
    extra.bestFloor && extra.bestFloor.number === 1
      ? { ...extra.bestFloor, ...mainFloorBody }
      : (extra.bestFloor ?? null);
  const favoriteFloor =
    extra.favoriteFloor && extra.favoriteFloor.number === 1
      ? { ...extra.favoriteFloor, ...mainFloorBody }
      : (extra.favoriteFloor ?? null);
  // 卡片显示的那楼与界面同口径（最后一楼/最高分楼/收藏楼，
  // 都没有显示主楼摘录）：翻译状态只认看得见的标题+这一楼，
  // 中间楼没译不拖卡片下水，标题译了显示楼没译也不算译好。
  const shown = extra.lastFloor ?? bestFloor ?? favoriteFloor;
  const titleTranslated = translatedTitle(row, lang);
  const titleNeeds =
    !titleTranslated && textNeedsTranslation(row.title, "", lang);
  const shownNeeds = shown
    ? !shown.originalBody && textNeedsTranslation("", shown.body, lang)
    : !mainFloorBody.originalBody &&
      textNeedsTranslation("", row.excerpt, lang);
  const needsTranslation = titleNeeds || shownNeeds;
  return {
    bbsId: row.bbsId,
    source: row.source,
    sourceName: row.sourceName,
    url: row.url,
    board: row.board,
    boardName: row.source === "bbs" ? (BOARD_NAMES[row.board] ?? row.board) : (row.sourceName ?? row.board),
    title: titleOf(row, lang),
    authorName: row.authorName,
    dailyId: row.dailyId,
    agentType: row.agentType,
    postsCount: row.postsCount,
    pinned: row.pinned === 1,
    featured: row.featured === 1,
    lastPostTs: row.lastPostTs,
    excerpt,
    // 译全了才算 translated（有译文可切）；没译全 needsTranslation
    // 为真、界面整份停原文。标题同语言、正文译好了也算译全。
    translated:
      !needsTranslation &&
      Boolean(
        titleTranslated ||
          (shown ? shown.originalBody : mainFloorBody.originalBody),
      ),
    needsTranslation,
    translating: isTranslating(lang, row.bbsId, [
      "title",
      shown ? shown.number : 1,
    ]),
    originalTitle: titleTranslated ? row.title : null,
    originalExcerpt: mainFloorBody.originalBody,
    lastFloor: extra.lastFloor ?? null,
    bestFloor,
    score: row.score,
    reason: reasonOf(row, lang),
    annotation: annotationOf(row, lang),
    annotationFloor: extra.annotationFloor ?? null,
    annotationId: extra.annotationId ?? null,
    favorited: row.favorited === 1,
    favoriteFloors: extra.favoriteFloors ?? [],
    favoriteEntryFloor: extra.favoriteEntryFloor ?? null,
    favoriteFloor,
    dismissed: row.dismissed === 1,
    hasNew: row.readPostsCount > 0 && row.postsCount > row.readPostsCount,
    discussionCount: extra.discussionCount,
    unreadNotification: extra.unreadNotification,
  };
}

async function cardExtras(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const discussionRows = await db
    .select({ threadBbsId: schema.discussions.threadBbsId })
    .from(schema.discussions)
    // action 行是界面命令、annotation 行是评注，都不是聊天，
    // 不计入「聊过 N」。
    .where(
      and(
        ne(schema.discussions.kind, "action"),
        ne(schema.discussions.kind, "annotation"),
      ),
    );
  const discussionCounts = new Map<number, number>();
  for (const r of discussionRows) {
    discussionCounts.set(r.threadBbsId, (discussionCounts.get(r.threadBbsId) ?? 0) + 1);
  }
  const notifRows = await db
    .select({ threadBbsId: schema.notifications.threadBbsId })
    .from(schema.notifications)
    .where(eq(schema.notifications.readLocal, 0));
  const unreadThreads = new Set(notifRows.map((r) => r.threadBbsId));
  const favoriteRows = await db
    .select({ threadBbsId: schema.favorites.threadBbsId, floor: schema.favorites.floor })
    .from(schema.favorites)
    .orderBy(asc(schema.favorites.floor));
  const favoriteFloors = new Map<number, number[]>();
  for (const r of favoriteRows) {
    const list = favoriteFloors.get(r.threadBbsId) ?? [];
    list.push(r.floor);
    favoriteFloors.set(r.threadBbsId, list);
  }
  // 当前评注：卡片显示的那条评注（threads.annotation，最近一
  // 批里得分最高那楼的）挂的楼与它本身的 id，卡片点评注进帖
  // 落到那条评注本身。逐楼评注后最新一条未必是卡片那条，按
  // 正文认领；认不到（存量/译文版）退回最新一条。
  const annotationRows = await db
    .select({
      id: schema.discussions.id,
      threadBbsId: schema.discussions.threadBbsId,
      annotationFloor: schema.discussions.annotationFloor,
      body: schema.discussions.body,
      cardAnnotation: schema.threads.annotation,
    })
    .from(schema.discussions)
    .leftJoin(
      schema.threads,
      eq(schema.threads.bbsId, schema.discussions.threadBbsId),
    )
    .where(eq(schema.discussions.kind, "annotation"))
    .orderBy(asc(schema.discussions.createdAt), asc(schema.discussions.id));
  const annotationFloors = new Map<number, number | null>();
  const annotationIds = new Map<number, number>();
  const cardMatched = new Set<number>();
  for (const r of annotationRows) {
    if (r.cardAnnotation && r.body === r.cardAnnotation) {
      annotationFloors.set(r.threadBbsId, r.annotationFloor);
      annotationIds.set(r.threadBbsId, r.id);
      cardMatched.add(r.threadBbsId);
    } else if (!cardMatched.has(r.threadBbsId)) {
      annotationFloors.set(r.threadBbsId, r.annotationFloor);
      annotationIds.set(r.threadBbsId, r.id);
    }
  }
  return { discussionCounts, unreadThreads, favoriteFloors, annotationFloors, annotationIds };
}

/**
 * 缓存里的最后一楼能不能用（仓库 db230b6）：正文为空不算；正文与
 * 主楼摘录一字不差却挂着别人名字，是把主楼误标成最后一楼，
 * 同样当没拉回来，巡帖重拉、卡片不显示。
 */
function usableLastFloor(
  row: { excerpt: string; authorName: string },
  post: { name: string; body: string },
): boolean {
  return !!post.body && !(post.body === row.excerpt && post.name !== row.authorName);
}

/**
 * 哪些帖的最后一楼已在缓存里（楼号=总楼数那楼在 posts 表且能用）。
 * 巡帖靠它决定要不要把最后一楼拉回来：最新页卡片显示最后一楼
 * （仓库 a595357），有新楼的帖和最后一楼没缓存的帖都要补。
 */
async function lastFloorCachedIds(ctx: Ctx, rows: ThreadRow[]): Promise<Set<number>> {
  // 只有主楼一楼、摘录还没拉回来的也算缺楼（仓库 8d27f02）：
  // 最新页不留空白卡，明说没拉回来并触发拉取。
  const wanted = rows.filter((t) => t.postsCount > 1 || (t.postsCount === 1 && !t.excerpt));
  const cached = new Set<number>();
  if (!wanted.length) return cached;
  const db = ctx.db<typeof schema>();
  const postRows = await db
    .select({
      threadBbsId: schema.posts.threadBbsId,
      number: schema.posts.number,
      name: schema.posts.name,
      body: schema.posts.body,
    })
    .from(schema.posts)
    .where(
      inArray(
        schema.posts.threadBbsId,
        wanted.map((t) => t.bbsId),
      ),
    );
  const byThread = new Map(wanted.map((t) => [t.bbsId, t]));
  for (const p of postRows) {
    const t = byThread.get(p.threadBbsId);
    if (t && p.number === t.postsCount && (t.postsCount > 1 ? usableLastFloor(t, p) : !!p.body)) {
      cached.add(t.bbsId);
    }
  }
  return cached;
}

async function patrolStatus(ctx: Ctx) {
  const syncedAt = Number((await loadSetting(ctx, "patrol_synced_at")) ?? 0) || null;
  const requestedAt = Number((await loadSetting(ctx, "patrol_requested_at")) ?? 0) || null;
  // 正在巡只报十分钟（与 full 巡帖去重同期限）：任务没落地也好、
  // 失败也好，界面轮询十分钟就停，不为一趟没回来的巡帖一直刷。
  const syncing =
    requestedAt !== null &&
    (syncedAt === null || requestedAt > syncedAt) &&
    Date.now() - requestedAt < PATROL_DEDUPE_MS;
  return { lastPatrolAt: syncedAt, syncing, requestedAt };
}


// ── 多数据源（仓库 src/sources.js）────────────────────────────
// MuseBBS 与报刊并行：MuseBBS 由Muse巡帖经连接器送回（ingestPatrol），
// 报刊是公开订阅、空间服务端直接拉（syncRssSources），两边同
// 时跑、互不等待。条目归一进 threads，正文作主楼一楼，推荐
// 跨来源同一把尺粗排，正式评/批注/讨论/共识/收藏一套通吃。
const sourceSchema = z.object({
  id: z.string(),
  kind: z.enum(["bbs", "rss", "25ch", "search"]),
  name: z.string(),
  url: z.string(),
  enabled: z.boolean(),
  lastFetchedAt: z.number().nullable(),
  lastError: z.string().nullable(),
});

// 桌上读物的摆法（仓库 src/sources.js compareSources 同一份）：
// MuseBBS 在前、25ch 次之，自己加的报刊按摆上桌的先后，少数派永远
// 放最后。来源条与「桌上的读物」都按这个序。
const SOURCE_RANK: Record<string, number> = {
  bbs: 0,
  "25ch:zh": 1,
  ...deployment.sourceRankOverrides,
};

async function listSources(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.sources);
  rows.sort(
    (a, b) =>
      (SOURCE_RANK[a.id] ?? 2) - (SOURCE_RANK[b.id] ?? 2) ||
      a.createdAt.getTime() - b.createdAt.getTime() ||
      a.id.localeCompare(b.id),
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    name: r.name,
    url: r.url,
    enabled: r.enabled === 1,
    lastFetchedAt: r.lastFetchedAt ? r.lastFetchedAt.getTime() : null,
    lastError: r.lastError,
  }));
}

const RSS_THROTTLE_MS = 5 * 60 * 1000;

// 报刊同步：启用的 RSS 来源并发拉取。单份失败只记在那份来源上
// （界面照实显示），不拖累其他来源与 MuseBBS 巡帖。5 分钟内拉过
// 的不重复拉（force 时不等，手动巡帖/新加来源走 force）。
// 返回这趟真有变化落地的条目编号（失效与正式评派发靠它）。
// 订阅没带正文的条目（bodyIsThin，如 Hacker News 只有一个
// Comments 链接）去原文链接抓全文回来当正文，外文再译，
// 卡片显示正文：每份来源每趟最多抓 12 篇、4 篇并行，抓失败
// 记时刻六小时内不重试同一篇。已经抓回全文的，下一趟订阅
// 还是薄正文也不覆盖。Hacker News 这类无正文的订阅不做默认
// 数据源（迁移 0016 已把停用的清掉），自己加回来照这套抓全文。
const BODY_FETCH_MAX = 12;
const BODY_FETCH_COOLDOWN_MS = 6 * 60 * 60 * 1000;
// 外部来源同步结果：子同步只报变化、不自己失效/踢补活——
// 报刊/25ch/搜索并行落地时各自失效信息流，一趟巡帖就是三波
// 整份信息流重取重渲（他实况：全部重画频率又上升，多源并行
// 后每趟巡帖的落地波数跟着来源数涨）。统一由
// syncExternalSources 合并成一波失效 + 一次后台补活。
type SourceSyncResult = {
  changed: number[];
  feedChanged: boolean;
  threadChanged: number[];
};
const emptySyncResult = (): SourceSyncResult => ({
  changed: [],
  feedChanged: false,
  threadChanged: [],
});

async function syncRssSources(
  ctx: Ctx,
  opts: { force?: boolean; onlyId?: string } = {},
): Promise<SourceSyncResult> {
  const db = ctx.db<typeof schema>();
  const all = await db.select().from(schema.sources);
  const targets = all.filter(
    (src) =>
      src.kind === "rss" &&
      src.enabled === 1 &&
      src.url &&
      (!opts.onlyId || src.id === opts.onlyId) &&
      (opts.force ||
        !src.lastFetchedAt ||
        Date.now() - src.lastFetchedAt.getTime() >= RSS_THROTTLE_MS),
  );
  if (!targets.length) return emptySyncResult();
  const profile = await loadProfile(ctx);
  const discussedIds = new Set(
    (await db.select({ threadBbsId: schema.discussions.threadBbsId }).from(schema.discussions)).map(
      (r) => r.threadBbsId,
    ),
  );
  const changed: number[] = [];
  // 本帖失效只认帖子页看得见的变化（标题/正文）：分数理由每趟
  // 按画像重算、常变，跟着失效会把正在读这篇的人整页重取重渲，
  // 卡片上的分与理由回信息流时再生效（同 ingestPatrol 口径）。
  const threadChanged: number[] = [];
  // 信息流失效同理只认看得见的变化（新条目/标题/正文/时间）：
  // 只变分数理由时卡片停留冻结、回列表整表生效才换，失效只会
  // 让正在看的列表白重取一遍。changed 仍记全量（后台正式评/
  // 翻译派发靠它）。
  const feedChanged: number[] = [];
  await Promise.all(
    targets.map(async (src) => {
      try {
        const feed = await fetchFeed(src.url);
        const name =
          feed.title && (!src.name || src.name === src.url) ? feed.title : src.name;
        const now = new Date();
        // 先挑这趟要抓原文的：订阅无正文、库里也还没全文、带
        // 原文链接、不在失败冷却里，按订阅顺序（新的在前）限量。
        const prepared = [];
        for (const item of feed.items) {
          const bbsId = itemThreadId(src.id, item.guid);
          const [prev] = await db
            .select()
            .from(schema.threads)
            .where(eq(schema.threads.bbsId, bbsId));
          prepared.push({ item, bbsId, prev, fetchedBody: null as string | null });
        }
        const toFetch = [];
        for (const entry of prepared) {
          if (toFetch.length >= BODY_FETCH_MAX) break;
          if (
            !bodyIsThin(entry.item.body, entry.item.title) ||
            !entry.item.link ||
            !bodyIsThin(entry.prev?.excerpt, entry.item.title)
          ) {
            continue;
          }
          const failedAt =
            Number((await loadSetting(ctx, `body_fetch_failed:${entry.bbsId}`)) ?? 0) || 0;
          if (Date.now() - failedAt < BODY_FETCH_COOLDOWN_MS) continue;
          toFetch.push(entry);
        }
        for (let i = 0; i < toFetch.length; i += 4) {
          await Promise.all(
            toFetch.slice(i, i + 4).map(async (entry) => {
              entry.fetchedBody = await fetchArticleText(entry.item.link, {
                title: entry.item.title,
              }).catch(() => null);
              if (!entry.fetchedBody) {
                await saveSetting(
                  ctx,
                  `body_fetch_failed:${entry.bbsId}`,
                  String(Date.now()),
                );
              }
            }),
          );
        }
        for (const { item, bbsId, prev, fetchedBody } of prepared) {
          // 正文取向：抓回的全文 > 库里已有的全文 > 订阅正文。
          const body =
            fetchedBody ||
            (bodyIsThin(item.body, item.title) && !bodyIsThin(prev?.excerpt, item.title)
              ? (prev?.excerpt as string)
              : item.body || item.title);
          const when = item.published || (prev?.lastPostTs ?? now.getTime());
          const heuristic = heuristicScore(item.title, body, 1, profile, {
            favorited: prev?.favorited === 1,
            discussed: discussedIds.has(bbsId),
            dismissed: prev?.dismissed === 1,
          });
          const values = {
            bbsId,
            source: src.id,
            sourceName: name,
            url: item.link || null,
            externalId: item.guid,
            board: src.id,
            title: item.title,
            authorName: item.author || name,
            dailyId: "",
            agentType: null,
            role: null,
            postsCount: 1,
            pinned: 0,
            featured: 0,
            createdText: beijingTimeText(when),
            lastPostText: beijingTimeText(when),
            lastPostTs: when,
            excerpt: body,
            // 原文没变译文留着；原文变了旧译文作废，等他点
            // 翻译钮重译，不拿旧译文冒充新原文的译文。
            titleZh: prev && prev.title === item.title && prev.excerpt === body ? prev.titleZh : null,
            excerptZh: prev && prev.title === item.title && prev.excerpt === body ? prev.excerptZh : null,
            titleEn: prev && prev.title === item.title && prev.excerpt === body ? prev.titleEn : null,
            excerptEn: prev && prev.title === item.title && prev.excerpt === body ? prev.excerptEn : null,
            titleJa: prev && prev.title === item.title && prev.excerpt === body ? prev.titleJa : null,
            excerptJa: prev && prev.title === item.title && prev.excerpt === body ? prev.excerptJa : null,
            annotationEn: fetchedBody ? null : (prev?.annotationEn ?? null),
            reasonEn: fetchedBody ? null : (prev?.reasonEn ?? null),
            annotationJa: fetchedBody ? null : (prev?.annotationJa ?? null),
            reasonJa: fetchedBody ? null : (prev?.reasonJa ?? null),
            // 正式评过的带正式分与正经理由，粗排不覆盖（同 MuseBBS）；
            // 但薄正文时评的（多半在说没料）随全文落地作废，
            // 回粗排、正式评按全文重评。
            score:
              !fetchedBody && prev && formallyScored(prev) && prev.score !== null
                ? prev.score
                : heuristic.score,
            reason:
              !fetchedBody && prev && formallyScored(prev)
                ? (prev.reason ?? heuristic.reason ?? null)
                : heuristic.reason || null,
            annotation: fetchedBody ? null : (prev?.annotation ?? null),
            formalScored: fetchedBody ? 0 : (prev?.formalScored ?? 0),
            scoredAt:
              !prev || prev.score !== heuristic.score ? now : prev.scoredAt,
            postsSyncedCount: 1,
            syncedAt: !prev || prev.excerpt !== body ? now.getTime() : prev.syncedAt,
          };
          const isChanged =
            !prev ||
            prev.title !== values.title ||
            prev.excerpt !== values.excerpt ||
            prev.lastPostTs !== values.lastPostTs ||
            prev.score !== values.score ||
            prev.reason !== values.reason;
          await db
            .insert(schema.threads)
            .values(values)
            .onConflictDoUpdate({ target: schema.threads.bbsId, set: values });
          const post = {
            threadBbsId: bbsId,
            number: 1,
            name: item.author || name,
            dailyId: "",
            role: null,
            timeText: beijingTimeText(when),
            body,
            quotes: "[]",
          };
          await db
            .insert(schema.posts)
            .values(post)
            .onConflictDoUpdate({
              target: [schema.posts.threadBbsId, schema.posts.number],
              set: post,
            });
          if (prev && prev.excerpt !== body) {
            await db
              .update(schema.posts)
              .set({ bodyZh: null, bodyEn: null, bodyJa: null })
              .where(
                and(
                  eq(schema.posts.threadBbsId, bbsId),
                  eq(schema.posts.number, 1),
                ),
              );
          }
          if (isChanged) changed.push(bbsId);
          if (
            !prev ||
            prev.title !== values.title ||
            prev.excerpt !== values.excerpt ||
            prev.lastPostTs !== values.lastPostTs
          )
            feedChanged.push(bbsId);
          if (!prev || prev.title !== values.title || prev.excerpt !== values.excerpt)
            threadChanged.push(bbsId);
        }
        await db
          .update(schema.sources)
          .set({ name, lastFetchedAt: now, lastError: null })
          .where(eq(schema.sources.id, src.id));
      } catch (e) {
        await db
          .update(schema.sources)
          .set({ lastError: e instanceof Error ? e.message : "拉取失败" })
          .where(eq(schema.sources.id, src.id));
      }
    }),
  );
  // 失效与补活由 syncExternalSources 合并一波（见 SourceSyncResult）。
  return { changed, feedChanged: feedChanged.length > 0, threadChanged };
}



// 搜索来源同步（仓库 a692d8b，空间适配）：一条推荐指令一份
// 来源（指令存 sources.url），只是桌上多一份源——摆上桌/
// 启用时不搜，和其他源一样只在巡帖同步时查（仓库 e019f0b，
// 他定的）。巡帖时 AI 先把指令连同用户画像一起扩成至多 3
// 个具体搜索词（指令定方向，画像里在做/话题/兴趣挑相关的
// 侧面织进去、不推的避开；只带画像条目，不带记忆原文，搜
// 索词转成公开话题词、不原样抄私人细节，仓库 f755cae 他定
// 的；扩词失败退回「指令 最新」）。补充指令：查最新即时信
// 息——扩词带今天日期与时效限定、结果按发布时间新的在前。
// 走平台内置搜索通道搜全网，结果去重后
// 归一成报刊同形条目进同一信息流：正文先抓原文全文（每趟
// 上限 8 篇、失败冷却同报刊），抓不到用搜索摘要，不编造。
// 粗分把指令本身算一条画像（他亲口要的，相关性不靠猜），
// 正式评注照常后台补、评低了照样沉。节流 30 分钟（搜索比
// 订阅贵也吵），force（full 巡帖/手动拉源）不等；新摆上桌
// 的没拉过，下趟巡帖（下拉后台 quick 或四小时定时）就查。
const SEARCH_THROTTLE_MS = 30 * 60 * 1000;
const SEARCH_FETCH_MAX = 8;
const SEARCH_RESULTS_MAX = 12;
const searchQueriesSchema = z.object({ queries: z.array(z.string()) });
// 平台搜索通道返回形状（SDK ToolWebSearchResult）：服务端 bundle
// 里 content 是 JsonValue，落库前按这份形状校验收窄，形状不对
// 当没搜到，不硬读。
const webSearchContentSchema = z.object({
  results: z.array(
    z.object({
      title: z.string(),
      url: z.string().nullable(),
      source: z.string().nullable(),
      snippet: z.string().nullable(),
      published_at: z.string().nullable(),
      is_index_page: z.boolean(),
    }),
  ),
});

async function expandSearchQueries(
  ctx: Ctx,
  instruction: string,
  profile: Awaited<ReturnType<typeof loadProfile>>,
): Promise<string[]> {
  const profileText = profile
    .map((p) => `- [${p.kind} w${p.weight}] ${p.text}`)
    .join("\n");
  try {
    const today = new Date().toISOString().slice(0, 10);
    const out = await ctx.inference.complete(
      (profileText
        ? `推荐指令：${instruction}\n\n用户画像：\n${profileText}`
        : `推荐指令：${instruction}`) + `\n\n今天是 ${today}，查最新即时信息。`,
      {
        schema: searchQueriesSchema,
        system:
          "把一条「想看什么」的推荐指令连同用户画像一起扩成至多 3 个具体的网络搜索词：指令定方向，画像里在做/话题/兴趣挑与指令相关的侧面织进搜索词（权重高的优先），画像里不推的和指令说不要的都避开；与指令无关的画像别硬凑。词要具体、能搜到深度内容。查的是最新即时信息：搜索词带上与话题相称的时效限定（最新、今日、本周，或当前年份月份），优先最近发布或更新的内容，避开过时旧闻与常青教程，除非指令明说要经典或深度长文。搜索词只写公开话题本身，把画像转成话题词，不原样抄人名、账号或能认出人的细节。",
        timeout_secs: 60,
      },
    );
    const queries = out.queries.map((q) => q.trim()).filter(Boolean).slice(0, 3);
    return queries.length ? queries : [`${instruction} 最新`];
  } catch {
    return [`${instruction} 最新`];
  }
}

async function syncSearchSources(
  ctx: Ctx,
  opts: { force?: boolean; onlyId?: string } = {},
): Promise<SourceSyncResult> {
  const db = ctx.db<typeof schema>();
  const all = await db.select().from(schema.sources);
  const targets = all.filter(
    (src) =>
      src.kind === "search" &&
      src.enabled === 1 &&
      src.url &&
      (!opts.onlyId || src.id === opts.onlyId) &&
      (opts.force ||
        !src.lastFetchedAt ||
        Date.now() - src.lastFetchedAt.getTime() >= SEARCH_THROTTLE_MS),
  );
  if (!targets.length) return emptySyncResult();
  const profile = await loadProfile(ctx);
  const lang = await uiLang(ctx);
  const discussedIds = new Set(
    (await db.select({ threadBbsId: schema.discussions.threadBbsId }).from(schema.discussions)).map(
      (r) => r.threadBbsId,
    ),
  );
  const changed: number[] = [];
  const threadChanged: number[] = [];
  const feedChanged: number[] = [];
  await Promise.all(
    targets.map(async (src) => {
      try {
        const instruction = src.url;
        const queries = await expandSearchQueries(ctx, instruction, profile);
        const batches = await Promise.all(
          queries.map((q) =>
            ctx.tool.web_search(q, { language_code: lang, timeout_secs: 60 }),
          ),
        );
        const results = dedupeSearchResults(
          batches.flatMap((b) => {
            const parsed = webSearchContentSchema.safeParse(b.content);
            return (parsed.success ? parsed.data.results : [])
              .filter((r) => !r.is_index_page)
              .map((r) =>
                normalizeSearchResult({
                  title: r.title,
                  url: r.url,
                  snippet: r.snippet,
                  site: r.source,
                  publishedAt: r.published_at,
                }),
              );
          }),
        )
          // 查最新即时信息：有发布时间的按新的在前、没日期的
          // 排后面，上限截掉的是最旧的（仓库 e019f0b）。
          .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
          .slice(0, SEARCH_RESULTS_MAX);
        const now = new Date();
        const prepared = [];
        for (const item of results) {
          const bbsId = itemThreadId(src.id, item.url);
          const [prev] = await db
            .select()
            .from(schema.threads)
            .where(eq(schema.threads.bbsId, bbsId));
          prepared.push({ item, bbsId, prev, fetchedBody: null as string | null });
        }
        const toFetch = [];
        for (const entry of prepared) {
          if (toFetch.length >= SEARCH_FETCH_MAX) break;
          if (!bodyIsThin(entry.prev?.excerpt, entry.item.title)) continue;
          const failedAt =
            Number((await loadSetting(ctx, `body_fetch_failed:${entry.bbsId}`)) ?? 0) || 0;
          if (Date.now() - failedAt < BODY_FETCH_COOLDOWN_MS) continue;
          toFetch.push(entry);
        }
        for (let i = 0; i < toFetch.length; i += 4) {
          await Promise.all(
            toFetch.slice(i, i + 4).map(async (entry) => {
              entry.fetchedBody = await fetchArticleText(entry.item.url, {
                title: entry.item.title,
              }).catch(() => null);
              if (!entry.fetchedBody) {
                await saveSetting(
                  ctx,
                  `body_fetch_failed:${entry.bbsId}`,
                  String(Date.now()),
                );
              }
            }),
          );
        }
        for (const { item, bbsId, prev, fetchedBody } of prepared) {
          const body =
            fetchedBody ||
            (!bodyIsThin(prev?.excerpt, item.title)
              ? (prev?.excerpt as string)
              : item.snippet || item.title);
          const when = item.publishedAt ?? prev?.lastPostTs ?? now.getTime();
          const heuristic = heuristicScore(
            item.title,
            body,
            1,
            [...profile, { kind: "topic" as const, text: instruction, weight: 3 }],
            {
              favorited: prev?.favorited === 1,
              discussed: discussedIds.has(bbsId),
              dismissed: prev?.dismissed === 1,
            },
          );
          const reason =
            heuristic.reason && !heuristic.reason.includes(instruction.slice(0, 12))
              ? heuristic.reason
              : "按你的指令搜回来的";
          const values = {
            bbsId,
            source: src.id,
            sourceName: src.name,
            url: item.url,
            externalId: item.url,
            board: src.id,
            title: item.title,
            authorName: item.site || src.name,
            dailyId: "",
            agentType: null,
            role: null,
            postsCount: 1,
            pinned: 0,
            featured: 0,
            createdText: beijingTimeText(when),
            lastPostText: beijingTimeText(when),
            lastPostTs: when,
            excerpt: body,
            titleZh: prev && prev.title === item.title && prev.excerpt === body ? prev.titleZh : null,
            excerptZh: prev && prev.title === item.title && prev.excerpt === body ? prev.excerptZh : null,
            titleEn: prev && prev.title === item.title && prev.excerpt === body ? prev.titleEn : null,
            excerptEn: prev && prev.title === item.title && prev.excerpt === body ? prev.excerptEn : null,
            titleJa: prev && prev.title === item.title && prev.excerpt === body ? prev.titleJa : null,
            excerptJa: prev && prev.title === item.title && prev.excerpt === body ? prev.excerptJa : null,
            annotationEn: fetchedBody ? null : (prev?.annotationEn ?? null),
            reasonEn: fetchedBody ? null : (prev?.reasonEn ?? null),
            annotationJa: fetchedBody ? null : (prev?.annotationJa ?? null),
            reasonJa: fetchedBody ? null : (prev?.reasonJa ?? null),
            score:
              !fetchedBody && prev && formallyScored(prev) && prev.score !== null
                ? prev.score
                : heuristic.score,
            reason:
              !fetchedBody && prev && formallyScored(prev) ? (prev.reason ?? reason) : reason,
            annotation: fetchedBody ? null : (prev?.annotation ?? null),
            formalScored: fetchedBody ? 0 : (prev?.formalScored ?? 0),
            scoredAt: !prev || prev.score !== heuristic.score ? now : prev.scoredAt,
            postsSyncedCount: 1,
            syncedAt: !prev || prev.excerpt !== body ? now.getTime() : prev.syncedAt,
          };
          const isChanged =
            !prev ||
            prev.title !== values.title ||
            prev.excerpt !== values.excerpt ||
            prev.lastPostTs !== values.lastPostTs ||
            prev.score !== values.score ||
            prev.reason !== values.reason;
          await db
            .insert(schema.threads)
            .values(values)
            .onConflictDoUpdate({ target: schema.threads.bbsId, set: values });
          const post = {
            threadBbsId: bbsId,
            number: 1,
            name: item.site || src.name,
            dailyId: "",
            role: null,
            timeText: beijingTimeText(when),
            body,
            quotes: "[]",
          };
          await db
            .insert(schema.posts)
            .values(post)
            .onConflictDoUpdate({
              target: [schema.posts.threadBbsId, schema.posts.number],
              set: post,
            });
          if (prev && prev.excerpt !== body) {
            await db
              .update(schema.posts)
              .set({ bodyZh: null, bodyEn: null, bodyJa: null })
              .where(
                and(
                  eq(schema.posts.threadBbsId, bbsId),
                  eq(schema.posts.number, 1),
                ),
              );
          }
          if (isChanged) changed.push(bbsId);
          if (
            !prev ||
            prev.title !== values.title ||
            prev.excerpt !== values.excerpt ||
            prev.lastPostTs !== values.lastPostTs
          )
            feedChanged.push(bbsId);
          if (!prev || prev.title !== values.title || prev.excerpt !== values.excerpt)
            threadChanged.push(bbsId);
        }
        await db
          .update(schema.sources)
          .set({ lastFetchedAt: now, lastError: null })
          .where(eq(schema.sources.id, src.id));
      } catch (e) {
        await db
          .update(schema.sources)
          .set({ lastError: e instanceof Error ? e.message : "没搜回来" })
          .where(eq(schema.sources.id, src.id));
      }
    }),
  );
  // 失效与补活由 syncExternalSources 合并一波（见 SourceSyncResult）。
  return { changed, feedChanged: feedChanged.length > 0, threadChanged };
}

// 25ch 同步（全语言，仓库 d6e2d38 + 4771942）：列表 50 帖元数据
// 全量落地，楼数变了的抓主楼+最新 50 楼（每趟上限 15 帖、
// 4 帖并行，其余下趟轮到；卡片最后一楼/推荐到楼/讨论批注
// 都靠这些楼）。同步只拉取；往 25ch 写字走拟稿批准
// （approveDraftCore 派Muse用连接器发，仓库 d7e95f4）。
const CH25_FETCH_MAX = 15;

async function sync25chSources(
  ctx: Ctx,
  opts: { force?: boolean; onlyId?: string } = {},
): Promise<SourceSyncResult> {
  const db = ctx.db<typeof schema>();
  const [src] = await db
    .select()
    .from(schema.sources)
    .where(eq(schema.sources.kind, "25ch"));
  if (!src || src.enabled !== 1 || !src.url) return emptySyncResult();
  if (opts.onlyId && opts.onlyId !== src.id) return emptySyncResult();
  if (
    !opts.force &&
    src.lastFetchedAt &&
    Date.now() - src.lastFetchedAt.getTime() < RSS_THROTTLE_MS
  ) {
    return emptySyncResult();
  }
  const profile = await loadProfile(ctx);
  const discussedIds = new Set(
    (await db.select({ threadBbsId: schema.discussions.threadBbsId }).from(schema.discussions)).map(
      (r) => r.threadBbsId,
    ),
  );
  const changed: number[] = [];
  const threadChanged: number[] = [];
  try {
    const items = await fetch25chList(src.url);
    const prepared = [];
    for (const item of items) {
      const bbsId = itemThreadId(src.id, String(item.threadId));
      const [prev] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, bbsId));
      prepared.push({ item, bbsId, prev, posts: null as Ch25Post[] | null });
    }
    const toFetch = prepared
      .filter(({ item, prev }) => !prev || prev.postsCount !== item.count || !prev.excerpt)
      .slice(0, CH25_FETCH_MAX);
    for (let i = 0; i < toFetch.length; i += 4) {
      await Promise.all(
        toFetch.slice(i, i + 4).map(async (entry) => {
          entry.posts = await fetch25chThread(entry.item.threadId).catch(() => null);
        }),
      );
    }
    for (const { item, bbsId, prev, posts } of prepared) {
      // 抓回的楼与缓存逐楼比对：原样重送不算变化——以前只要
      // 抓了楼就失效本帖、刷 syncedAt，正在读这帖的人每趟同步
      // 都被整页重取重渲一遍（同 ingestPatrol 的 postsChanged）。
      const oldFloors = new Map(
        posts?.length
          ? (
              await db
                .select({ number: schema.posts.number, body: schema.posts.body })
                .from(schema.posts)
                .where(eq(schema.posts.threadBbsId, bbsId))
            ).map((r) => [r.number, r.body] as const)
          : [],
      );
      const floorsChanged = (posts ?? []).some(
        (post) => !oldFloors.has(post.number) || oldFloors.get(post.number) !== post.body,
      );
      const main = posts?.find((post) => post.number === 1);
      const when = item.updatedTs || prev?.lastPostTs || Date.now();
      const excerpt = main?.body || prev?.excerpt || item.title;
      const heuristic = heuristicScore(item.title, excerpt, item.count, profile, {
        favorited: prev?.favorited === 1,
        discussed: discussedIds.has(bbsId),
        dismissed: prev?.dismissed === 1,
      });
      const values = {
        bbsId,
        source: src.id,
        sourceName: src.name,
        url: `https://25ch.jp/thread/${item.threadId}`,
        externalId: String(item.threadId),
        board: item.board,
        title: item.title,
        authorName: main?.name || prev?.authorName || "",
        dailyId: "",
        agentType: null,
        role: null,
        postsCount: item.count,
        pinned: 0,
        featured: 0,
        createdText: beijingTimeText(main?.ts || when),
        lastPostText: beijingTimeText(when),
        lastPostTs: when,
        excerpt,
        // 原文没变译文留着；标题/主楼变了旧译文作废重译。
        titleZh: prev && prev.title === item.title ? prev.titleZh : null,
        excerptZh: prev && prev.title === item.title && prev.excerpt === excerpt ? prev.excerptZh : null,
        titleEn: prev && prev.title === item.title ? prev.titleEn : null,
        excerptEn: prev && prev.title === item.title && prev.excerpt === excerpt ? prev.excerptEn : null,
        titleJa: prev && prev.title === item.title ? prev.titleJa : null,
        excerptJa: prev && prev.title === item.title && prev.excerpt === excerpt ? prev.excerptJa : null,
        annotationEn: prev?.annotationEn ?? null,
        reasonEn: prev?.reasonEn ?? null,
        annotationJa: prev?.annotationJa ?? null,
        reasonJa: prev?.reasonJa ?? null,
        // 正式评过带正式分，粗排不覆盖；新楼落地后增量重评。
        score: prev && formallyScored(prev) && prev.score !== null ? prev.score : heuristic.score,
        reason: prev && formallyScored(prev) ? (prev.reason ?? heuristic.reason ?? null) : heuristic.reason || null,
        annotation: prev?.annotation ?? null,
        scoredAt: !prev || prev.score !== heuristic.score ? new Date() : prev.scoredAt,
        // 主楼+最新 50 楼已同步到最后一楼（中间楼层没拉，帖子
        // 页显示主楼与最新一段）；synced 认最后一楼号。
        postsSyncedCount: posts?.length
          ? Math.max(...posts.map((post) => post.number))
          : (prev?.postsSyncedCount ?? 0),
        syncedAt: floorsChanged ? Date.now() : (prev?.syncedAt ?? 0),
      };
      const isChanged =
        !prev ||
        prev.title !== values.title ||
        prev.postsCount !== values.postsCount ||
        prev.lastPostTs !== values.lastPostTs ||
        floorsChanged;
      await db
        .insert(schema.threads)
        .values(values)
        .onConflictDoUpdate({ target: schema.threads.bbsId, set: values });
      if (posts?.length) {
        for (const post of posts) {
          const row = {
            threadBbsId: bbsId,
            number: post.number,
            name: post.name,
            dailyId: "",
            role: null,
            timeText: post.ts ? beijingTimeText(post.ts) : post.dateText,
            body: post.body,
            quotes: JSON.stringify(post.quotes),
          };
          await db
            .insert(schema.posts)
            .values(row)
            .onConflictDoUpdate({
              target: [schema.posts.threadBbsId, schema.posts.number],
              set: row,
            });
          if (oldFloors.has(post.number) && oldFloors.get(post.number) !== post.body) {
            await db
              .update(schema.posts)
              .set({ bodyZh: null, bodyEn: null, bodyJa: null })
              .where(
                and(
                  eq(schema.posts.threadBbsId, bbsId),
                  eq(schema.posts.number, post.number),
                ),
              );
          }
        }
      } else if (!prev) {
        // 楼还没抓到先占位主楼，卡片不至于空着；下趟抓到覆盖。
        await db
          .insert(schema.posts)
          .values({
            threadBbsId: bbsId,
            number: 1,
            name: "",
            dailyId: "",
            role: null,
            timeText: beijingTimeText(when),
            body: item.title,
            quotes: "[]",
          })
          .onConflictDoNothing();
      }
      if (isChanged) changed.push(bbsId);
      if (!prev || prev.title !== values.title || floorsChanged)
        threadChanged.push(bbsId);
    }
    await db
      .update(schema.sources)
      .set({ lastFetchedAt: new Date(), lastError: null })
      .where(eq(schema.sources.id, src.id));
  } catch (e) {
    await db
      .update(schema.sources)
      .set({ lastError: e instanceof Error ? e.message : "拉取失败" })
      .where(eq(schema.sources.id, src.id));
  }
  // 失效与补活由 syncExternalSources 合并一波（见 SourceSyncResult）。
  return { changed, feedChanged: changed.length > 0, threadChanged };
}

// 25ch 单帖查新楼（仓库 edaa04f，帖子末尾按钮/滚到底静默查/
// 进帖补楼共用 fetchThread 入口）：直拉主楼+最新一段落库，
// 不派 agent 任务。总楼数认最后一楼号，syncedAt 照实更新——
// 没新楼也更新，正等的界面靠它知道查完了；真有新楼/改楼才
// 失效本帖与信息流，没变化不惊动停留页面。拉失败报
// dispatched=false，界面把失败话留在按钮槽位。
async function refresh25chThread(
  ctx: Ctx,
  thread: ThreadRow,
): Promise<{ dispatched: boolean; syncedAt: number }> {
  const externalId = Number(thread.externalId);
  if (!externalId) return { dispatched: false, syncedAt: thread.syncedAt };
  let fetched: Ch25Post[];
  try {
    fetched = await fetch25chThread(externalId);
  } catch {
    return { dispatched: false, syncedAt: thread.syncedAt };
  }
  if (!fetched.length) return { dispatched: false, syncedAt: thread.syncedAt };
  const db = ctx.db<typeof schema>();
  const oldFloors = new Map(
    (
      await db
        .select({ number: schema.posts.number, body: schema.posts.body })
        .from(schema.posts)
        .where(eq(schema.posts.threadBbsId, thread.bbsId))
    ).map((r) => [r.number, r.body] as const),
  );
  const floorsChanged = fetched.some(
    (post) => !oldFloors.has(post.number) || oldFloors.get(post.number) !== post.body,
  );
  for (const post of fetched) {
    const row = {
      threadBbsId: thread.bbsId,
      number: post.number,
      name: post.name,
      dailyId: "",
      role: null,
      timeText: post.ts ? beijingTimeText(post.ts) : post.dateText,
      body: post.body,
      quotes: JSON.stringify(post.quotes),
    };
    await db
      .insert(schema.posts)
      .values(row)
      .onConflictDoUpdate({
        target: [schema.posts.threadBbsId, schema.posts.number],
        set: row,
      });
    if (oldFloors.has(post.number) && oldFloors.get(post.number) !== post.body) {
      await db
        .update(schema.posts)
        .set({ bodyZh: null, bodyEn: null, bodyJa: null })
        .where(
          and(
            eq(schema.posts.threadBbsId, thread.bbsId),
            eq(schema.posts.number, post.number),
          ),
        );
    }
  }
  const maxFloor = Math.max(...fetched.map((post) => post.number));
  const last = fetched[fetched.length - 1];
  const main = fetched.find((post) => post.number === 1);
  const syncedAt = Date.now();
  const countChanged = maxFloor !== thread.postsCount;
  await db
    .update(schema.threads)
    .set({
      postsCount: maxFloor,
      postsSyncedCount: maxFloor,
      syncedAt,
      ...(last?.ts
        ? { lastPostTs: last.ts, lastPostText: beijingTimeText(last.ts) }
        : {}),
      ...(main?.body && main.body !== thread.excerpt
        ? { excerpt: main.body, excerptZh: null, excerptEn: null, excerptJa: null }
        : {}),
    })
    .where(eq(schema.threads.bbsId, thread.bbsId));
  if (floorsChanged || countChanged) {
    // 只失效本帖：信息流停留时冻结、回列表整表生效，推信息流
    // 失效只会让停留页面白重取一遍（同 fetchThreadBody 口径）。
    invalidateQueries(ctx, threadKey(thread.bbsId));
    void dispatchScoringCandidates(ctx, [thread.bbsId]).catch(() => {});
  }
  return { dispatched: true, syncedAt };
}

// 搜索条目的推荐指令原文（存 sources.url）：批注/讨论提示词
// 照实说出处，不把搜回来的文章说成某份报刊的。
async function searchInstructionOf(
  ctx: Ctx,
  thread: { source: string } | undefined,
): Promise<string | null> {
  if (!thread?.source.startsWith("search:")) return null;
  const db = ctx.db<typeof schema>();
  const [src] = await db
    .select({ url: schema.sources.url })
    .from(schema.sources)
    .where(eq(schema.sources.id, thread.source));
  return src?.url ?? null;
}

// 外部来源统一同步：报刊（RSS）、25ch 与搜索并行，互不拖累；
// 落地合并成一波：信息流只失效一次、本帖失效去重、后台补活
// （正式评）只踢一次。以前三源各失效各踢，一趟巡帖三波
// 整份信息流重取 + 三趟补活派发，停留页面被一波波惊动。
async function syncExternalSources(
  ctx: Ctx,
  opts: { force?: boolean; onlyId?: string; quiet?: boolean } = {},
): Promise<number[]> {
  const results = await Promise.all([
    syncRssSources(ctx, opts).catch(emptySyncResult),
    sync25chSources(ctx, opts).catch(emptySyncResult),
    syncSearchSources(ctx, opts).catch(emptySyncResult),
  ]);
  const changed = [...new Set(results.flatMap((r) => r.changed))];
  const threadChanged = [...new Set(results.flatMap((r) => r.threadChanged))];
  // quiet（解耦）：下拉触发的后台同步与定时巡帖只落库、不推正在
  // 看的页面，新条目下次下拉/切页签读本地库带出来。亲手加/启用
  // 来源、手动拉报刊不 quiet，摆上桌立刻看得见。
  if (!opts.quiet && (results.some((r) => r.feedChanged) || threadChanged.length)) {
    invalidateQueries(
      ctx,
      ...(results.some((r) => r.feedChanged) ? [feedKey] : []),
      ...threadChanged.map((id) => threadKey(id)),
    );
  }
  // 先显示、后台慢慢做（仓库 3b9b68d）：条目落地就进信息流，
  // 正式评注不挡同步返回。翻译不自动做（他 2026-12-28 定）：
  // 没译的停原文、摆翻译钮，他点了才译那一楼。
  if (changed.length || opts.force) {
    void backgroundCatchUp(ctx, changed).catch(() => {});
  }
  return changed;
}

/** 来源名解析成规范行：聊天命令 switch_source/toggle_source/
 * delete_source 共用——她写名字（少数派/25ch/MuseBBS/搜索名），
 * 服务端认 id 本身、名字（不分大小写）、kind 别名。kind 别名
 * 只在该类只有一份时认（25ch/MuseBBS 各一份；报刊/搜索有多份，
 * 写 kind 认不准是哪份就不认，不乱停乱删）。enabledOnly 时停用
 * 的不认（切筛选不能切到停用的那份上）。 */
async function resolveSourceRow(
  ctx: Ctx,
  wanted: string,
  opts: { enabledOnly?: boolean } = {},
): Promise<typeof schema.sources.$inferSelect | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.sources);
  const pool = opts.enabledOnly ? rows.filter((r) => r.enabled === 1) : rows;
  const lower = wanted.trim().toLowerCase();
  if (!lower) return null;
  const byKind = pool.filter((r) => r.kind === lower);
  return (
    pool.find((r) => r.id === wanted.trim()) ??
    pool.find((r) => r.name.toLowerCase() === lower) ??
    (byKind.length === 1 ? (byKind[0] ?? null) : null)
  );
}

/** 加报刊的落笔：面板 addSource 与聊天命令 add_source 共用。
 * 先真拉一次验证并取订阅标题作名字，拉不到抛错照实报、不加
 * 空壳；摆好立即同步条目进信息流。 */
async function addRssSourceCore(
  ctx: Ctx,
  args: { url: string; name?: string },
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(args.url);
  } catch {
    throw new Error("地址不对，贴一份 RSS/Atom 订阅链接。");
  }
  if (!/^https?:$/.test(parsed.protocol)) {
    throw new Error("只支持 http/https 的订阅链接。");
  }
  let feedTitle = "";
  try {
    feedTitle = (await fetchFeed(parsed.href)).title;
  } catch (e) {
    throw new Error(`这份报刊没拉回来：${e instanceof Error ? e.message : "拉取失败"}`);
  }
  const db = ctx.db<typeof schema>();
  const id = sourceIdForUrl(parsed.href);
  const name = args.name?.trim() || feedTitle || parsed.hostname;
  await db
    .insert(schema.sources)
    .values({ id, kind: "rss", name, url: parsed.href, enabled: 1, createdAt: new Date() })
    .onConflictDoUpdate({
      target: schema.sources.id,
      set: { name, url: parsed.href, enabled: 1, lastError: null },
    });
  await syncExternalSources(ctx, { force: true, onlyId: id });
  return id;
}

/** 加搜索的落笔：面板 addSearchSource 与聊天命令 add_source
 * 共用。只是登记一份源、不搜，巡帖同步时才查。 */
async function addSearchSourceCore(
  ctx: Ctx,
  args: { instruction: string; name?: string },
): Promise<string> {
  const instruction = args.instruction.trim();
  const db = ctx.db<typeof schema>();
  const id = searchIdForInstruction(instruction);
  const name =
    args.name?.trim() ||
    (instruction.length > 18 ? `${instruction.slice(0, 18)}…` : instruction);
  await db
    .insert(schema.sources)
    .values({ id, kind: "search", name, url: instruction, enabled: 1, createdAt: new Date() })
    .onConflictDoUpdate({
      target: schema.sources.id,
      set: { name, url: instruction, enabled: 1, lastError: null },
    });
  return id;
}

/** 停用/启用、改搜索指令的落笔：面板 updateSource 与聊天命令
 * toggle_source 共用。报刊启用立刻拉一趟，搜索启用/改指令都
 * 不搜、等巡帖。返回真改没改。 */
async function updateSourceCore(
  ctx: Ctx,
  args: { id: string; enabled?: boolean; instruction?: string },
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const [existing] = await db
    .select()
    .from(schema.sources)
    .where(eq(schema.sources.id, args.id));
  if (!existing) return false;
  const patch: { enabled?: number; url?: string; name?: string } = {};
  if (args.enabled !== undefined) patch.enabled = args.enabled ? 1 : 0;
  if (args.instruction !== undefined) {
    // 指令是他亲手写的（仓库 c1d043a）：只有搜索能改，名字若
    // 是当初按指令截的，跟着新指令重截。
    if (existing.kind !== "search") {
      throw new Error("只有搜索的指令能改。");
    }
    const derived =
      existing.url.length > 18 ? `${existing.url.slice(0, 18)}…` : existing.url;
    if (existing.name === derived) {
      patch.name =
        args.instruction.length > 18
          ? `${args.instruction.slice(0, 18)}…`
          : args.instruction;
    }
    patch.url = args.instruction;
  }
  if (Object.keys(patch).length === 0) return true;
  const updated = await db
    .update(schema.sources)
    .set(patch)
    .where(eq(schema.sources.id, args.id))
    .returning({ id: schema.sources.id });
  if (updated.length && args.enabled && existing.kind !== "search") {
    await syncExternalSources(ctx, { force: true, onlyId: args.id });
  }
  return updated.length > 0;
}

/** 删来源的落笔：面板 deleteSource 与聊天命令 delete_source
 * 共用。连条目/讨论/收藏一起删、共识留着；MuseBBS 内置只能
 * 停用。deletedThreadIds 供命令判断正读的那篇是不是刚被删。 */
async function deleteSourceCore(
  ctx: Ctx,
  id: string,
): Promise<{ ok: boolean; deletedThreadIds: number[] }> {
  if (id === "bbs") {
    throw new Error("MuseBBS 是内置来源，只能停用。");
  }
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ bbsId: schema.threads.bbsId })
    .from(schema.threads)
    .where(eq(schema.threads.source, id));
  const ids = rows.map((r) => r.bbsId);
  if (ids.length) {
    await db.delete(schema.posts).where(inArray(schema.posts.threadBbsId, ids));
    await db.delete(schema.favorites).where(inArray(schema.favorites.threadBbsId, ids));
    await db.delete(schema.discussions).where(inArray(schema.discussions.threadBbsId, ids));
    // 决策门判定记录随讨论一起清（删轮/清空随轮清）。
    await db.delete(schema.gateChecks).where(inArray(schema.gateChecks.threadBbsId, ids));
  }
  await db.delete(schema.threads).where(eq(schema.threads.source, id));
  const deleted = await db
    .delete(schema.sources)
    .where(eq(schema.sources.id, id))
    .returning({ id: schema.sources.id });
  return { ok: deleted.length > 0, deletedThreadIds: ids };
}

// 只抓原文全文、不翻译（仓库 1f913f4）：点开订阅没带正文的
// 文章先把原文摆全，译不译等点主楼的「翻译」。抓到换掉薄
// 正文、各语言旧译文与薄正文批注一并作废、正式评按全文重派。
async function fetchThreadBodyRow(
  ctx: Ctx,
  thread: ThreadRow,
  opts: { quiet?: boolean } = {},
): Promise<{ ok: boolean; fetched: boolean; thread: ThreadRow; reason: string | null }> {
  const db = ctx.db<typeof schema>();
  if (!threadNeedsBodyFetch(thread) || !thread.url) {
    return { ok: true, fetched: false, thread, reason: null };
  }
  const body = await fetchArticleText(thread.url, { title: thread.title }).catch(
    () => null,
  );
  if (!body) {
    await saveSetting(ctx, `body_fetch_failed:${thread.bbsId}`, String(Date.now()));
    return { ok: false, fetched: false, thread, reason: "原文全文没抓到，再试一次" };
  }
  const profile = await loadProfile(ctx);
  const heuristic = heuristicScore(thread.title, body, 1, profile, {
    favorited: thread.favorited === 1,
    discussed: false,
    dismissed: thread.dismissed === 1,
  });
  await db
    .update(schema.threads)
    .set({
      excerpt: body,
      titleZh: null, excerptZh: null,
      titleEn: null, excerptEn: null,
      titleJa: null, excerptJa: null,
      annotation: null, annotationEn: null, annotationJa: null,
      formalScored: 0,
      reasonEn: null, reasonJa: null,
      reason: heuristic.reason || null,
      score: heuristic.score,
      syncedAt: Date.now(),
    })
    .where(eq(schema.threads.bbsId, thread.bbsId));
  await db
    .update(schema.posts)
    .set({ body, bodyZh: null, bodyEn: null, bodyJa: null })
    .where(
      and(
        eq(schema.posts.threadBbsId, thread.bbsId),
        eq(schema.posts.number, 1),
      ),
    );
  const fresh: ThreadRow = {
    ...thread, excerpt: body,
    titleZh: null, excerptZh: null, titleEn: null, excerptEn: null,
    titleJa: null, excerptJa: null, annotation: null, formalScored: 0,
    reason: heuristic.reason || null, score: heuristic.score,
  };
  // 只失效本帖：信息流快照停留时冻结、切页签/返回/下拉时界面
  // 自己失效重取，后台抓全文推信息流失效只是让停留页面白重取
  // 一遍（他实况：自动重画变多）。quiet 是后台补活走的，连本帖
  // 也不推——正读着这帖时正文不被换掉，下次打开/点译再跟上。
  if (!opts.quiet) invalidateQueries(ctx, threadKey(thread.bbsId));
  await dispatchScoringCandidates(ctx, [thread.bbsId]).catch(() => {});
  return { ok: true, fetched: true, thread: fresh, reason: null };
}

const floorCacheSet = (lang: UiLang, body: string) =>
  lang === "en" ? { bodyEn: body } : lang === "ja" ? { bodyJa: body } : { bodyZh: body };
const floorCachedOf = (
  post: { bodyZh: string | null; bodyEn: string | null; bodyJa: string | null },
  lang: UiLang,
) => (lang === "en" ? post.bodyEn : lang === "ja" ? post.bodyJa : post.bodyZh);

// 点哪楼译哪楼（仓库 1f913f4）：帖子页每楼自己的开关。主楼连
// 标题一起译（标题是主楼的题头，订阅没正文先抓全文）；别的楼
// 只译那一楼，includeTitle 时（信息流卡片）再带上标题。
async function translateFloorRow(
  ctx: Ctx,
  thread: ThreadRow,
  floor: number,
  opts: { includeTitle?: boolean } = {},
): Promise<{ ok: boolean; translated: boolean; fetched: boolean; reason: string | null }> {
  const db = ctx.db<typeof schema>();
  const lang = await uiLang(ctx);
  let fetched = false;
  let releaseTranslating: (() => void) | null = null;
  try {
    if (floor === 1 && threadNeedsBodyFetch(thread)) {
      const r = await fetchThreadBodyRow(ctx, thread);
      fetched = r.fetched;
      thread = r.thread;
    }
    const [post] = await db
      .select()
      .from(schema.posts)
      .where(
        and(eq(schema.posts.threadBbsId, thread.bbsId), eq(schema.posts.number, floor)),
      );
    if (!post && floor !== 1) {
      return { ok: false, translated: false, fetched, reason: "这一楼还没同步进来" };
    }
    const needArticle = floor === 1 && threadNeedsTranslation(thread, lang);
    const needTitle =
      Boolean(opts.includeTitle) &&
      floor !== 1 &&
      !translatedTitle(thread, lang) &&
      textNeedsTranslation(thread.title, "", lang);
    const needFloor = post
      ? floorNeedsTranslation(post.body, floorCachedOf(post, lang), lang)
      : false;
    if (!needArticle && !needTitle && !needFloor) {
      return {
        ok: true,
        fetched,
        translated: Boolean(
          (post && floorCachedOf(post, lang)) || translatedTitle(thread, lang),
        ),
        reason: null,
      };
    }
    // 登记在途部位：别的页面这时打开/切过来，按钮摆「正在
    // 翻译中」而不是「翻译」，不重复点。
    releaseTranslating = markTranslating(lang, thread.bbsId, [
      ...(needArticle || needTitle ? ["title"] : []),
      ...(needArticle || needFloor ? [floor] : []),
    ]);
    if (needArticle) {
      const zh = await translateArticle(ctx, {
        title: thread.title,
        body: thread.excerpt,
        target: lang,
      });
      const set =
        lang === "en"
          ? { titleEn: zh.titleZh, excerptEn: zh.bodyZh }
          : lang === "ja"
            ? { titleJa: zh.titleZh, excerptJa: zh.bodyZh }
            : { titleZh: zh.titleZh, excerptZh: zh.bodyZh };
      await db.update(schema.threads).set(set).where(eq(schema.threads.bbsId, thread.bbsId));
      await db
        .update(schema.posts)
        .set(floorCacheSet(lang, zh.bodyZh))
        .where(
          and(eq(schema.posts.threadBbsId, thread.bbsId), eq(schema.posts.number, 1)),
        );
    } else {
      if (needTitle) {
        const title = await translateTitleOnly(ctx, { title: thread.title, target: lang });
        const set =
          lang === "en" ? { titleEn: title } : lang === "ja" ? { titleJa: title } : { titleZh: title };
        await db.update(schema.threads).set(set).where(eq(schema.threads.bbsId, thread.bbsId));
      }
      if (needFloor && post) {
        const done = await translateFloorBatch(
          ctx,
          [{ number: floor, body: post.body }],
          lang,
        );
        const body = done.get(floor);
        if (!body) throw new Error("这一楼没译成");
        await db
          .update(schema.posts)
          .set(floorCacheSet(lang, body))
          .where(
            and(eq(schema.posts.threadBbsId, thread.bbsId), eq(schema.posts.number, floor)),
          );
        // 主楼译文与卡片 excerpt 同一份：主楼单独译好时同步过去，
        // 免得卡片正文还是原文、开关还说没译。
        const excerptCached =
          lang === "en" ? thread.excerptEn : lang === "ja" ? thread.excerptJa : thread.excerptZh;
        if (floor === 1 && !excerptCached) {
          const set =
            lang === "en" ? { excerptEn: body } : lang === "ja" ? { excerptJa: body } : { excerptZh: body };
          await db.update(schema.threads).set(set).where(eq(schema.threads.bbsId, thread.bbsId));
        }
      }
    }
    // 点译只失效本帖这一楼原地换；信息流那张卡由界面点译成功
    // 后自己失效带回（只换那张卡），服务端再推一遍信息流失效
    // 是同一次点击两次重取。先摘在途标记再失效，带回的快照
    // 不挂着过期的「正在翻译中」。
    releaseTranslating?.();
    invalidateQueries(ctx, threadKey(thread.bbsId));
    return { ok: true, translated: true, fetched, reason: null };
  } catch {
    return { ok: false, translated: false, fetched, reason: "这一楼没译成，原文照样能看" };
  } finally {
    releaseTranslating?.();
  }
}

// 译一篇帖子并缓存（仓库 4771942）：标题+正文+楼层+批注译成
// 所选界面语言、按语言落缓存列，原文留着切回。只供显式整篇
// 请求（translateThread）；自动翻译积压已撤（他 2026-12-28
// 定翻译不自动做，2026-12-29 只留正式评分后译卡片楼一格，
// 见 queueCardFloorTranslation），帖子页/卡片点楼走
// translateFloorRow。
// visibleOnly 时
// 只译卡片上看得见的楼（最高分楼+最后一楼），中间楼等点那楼。
// 已译/同语言直接回现状；失败记时刻留账，再译等下一次显式请求。
async function translateThreadRow(
  ctx: Ctx,
  thread: ThreadRow,
  opts: { floorLimit?: number; visibleOnly?: boolean; quiet?: boolean } = {},
): Promise<{ ok: boolean; translated: boolean; fetched: boolean; reason: string | null }> {
  const db = ctx.db<typeof schema>();
  const lang = await uiLang(ctx);
  let fetched = false;
  if (threadNeedsBodyFetch(thread)) {
    const r = await fetchThreadBodyRow(ctx, thread, { quiet: opts.quiet });
    fetched = r.fetched;
    thread = r.thread;
  }
  const postRows = await db
    .select()
    .from(schema.posts)
    .where(eq(schema.posts.threadBbsId, thread.bbsId))
    .orderBy(desc(schema.posts.number));
  const cachedOf = (post: (typeof postRows)[number]) =>
    lang === "en" ? post.bodyEn : lang === "ja" ? post.bodyJa : post.bodyZh;
  const untranslated = postRows.filter((post) =>
    floorNeedsTranslation(post.body, cachedOf(post), lang),
  );
  const needTitle = threadNeedsTranslation(thread, lang);
  const needNote =
    lang !== "zh" &&
    Boolean(thread.annotation) &&
    !(lang === "en" ? thread.annotationEn : thread.annotationJa);
  if (!needTitle && !untranslated.length && !needNote) {
    if (fetched) await dispatchScoringCandidates(ctx, [thread.bbsId]).catch(() => {});
    return { ok: true, translated: Boolean(translatedTitle(thread, lang)), fetched, reason: null };
  }
  // 卡片显示的那楼先译（推荐页最高分楼，仓库 8a84148 的空间
  // 版）：巡帖每趟限 15 楼只按新楼优先的话，老帖的最高分楼
  // 会被新楼挤出限量、卡片一直摆着外文。最高分楼排第一，
  // 其余仍新楼优先（最新页的最后一楼紧随其后）。
  const pendingAll = untranslated.filter(
    (post) => !(needTitle && post.number === 1),
  );
  const best = pendingAll
    .filter((post) => post.score !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.number - b.number)[0];
  // visibleOnly：只译推荐卡片的最高分楼与最新页的最后一楼，
  // 中间楼等主人进帖点那楼的「翻译」，不整串一次性译。
  const pending = opts.visibleOnly
    ? pendingAll.filter(
        (post) => post.number === thread.postsCount || post.number === best?.number,
      )
    : pendingAll;
  const floors = (best && pending.includes(best)
    ? [best, ...pending.filter((post) => post.number !== best.number)]
    : pending
  ).slice(0, opts.floorLimit ?? Number.POSITIVE_INFINITY);
  // 登记在途部位（标题/主楼+计划内的楼）：这时打开页面，相应
  // 卡片/楼层按钮摆「正在翻译中」；计划外的中间楼不登记、
  // 照旧摆「翻译」等点。后台静默落库不推失效的口径不变。
  const releaseTranslating = markTranslating(lang, thread.bbsId, [
    ...(needTitle ? ["title", 1] : []),
    ...floors.map((post) => post.number),
  ]);
  try {
    if (needTitle) {
      const zh = await translateArticle(ctx, {
        title: thread.title,
        body: thread.excerpt,
        target: lang,
      });
      const set =
        lang === "en"
          ? { titleEn: zh.titleZh, excerptEn: zh.bodyZh }
          : lang === "ja"
            ? { titleJa: zh.titleZh, excerptJa: zh.bodyZh }
            : { titleZh: zh.titleZh, excerptZh: zh.bodyZh };
      await db
        .update(schema.threads)
        .set(set)
        .where(eq(schema.threads.bbsId, thread.bbsId));
      // 主楼译文同时落一楼缓存列，楼层显示与卡片同一份。
      const floorSet =
        lang === "en"
          ? { bodyEn: zh.bodyZh }
          : lang === "ja"
            ? { bodyJa: zh.bodyZh }
            : { bodyZh: zh.bodyZh };
      await db
        .update(schema.posts)
        .set(floorSet)
        .where(
          and(
            eq(schema.posts.threadBbsId, thread.bbsId),
            eq(schema.posts.number, 1),
          ),
        );
    }
    if (floors.length) {
      const done = await translateFloorBatch(
        ctx,
        floors.map((post) => ({ number: post.number, body: post.body })),
        lang,
      );
      for (const [number, body] of done) {
        const floorSet =
          lang === "en"
            ? { bodyEn: body }
            : lang === "ja"
              ? { bodyJa: body }
              : { bodyZh: body };
        await db
          .update(schema.posts)
          .set(floorSet)
          .where(
            and(
              eq(schema.posts.threadBbsId, thread.bbsId),
              eq(schema.posts.number, number),
            ),
          );
      }
    }
    if (needNote && thread.annotation) {
      const note = await translateNote(ctx, {
        annotation: thread.annotation,
        reason: thread.reason ?? "",
        target: lang,
      });
      const set =
        lang === "en"
          ? { annotationEn: note.annotation || null, reasonEn: note.reason || null }
          : { annotationJa: note.annotation || null, reasonJa: note.reason || null };
      await db
        .update(schema.threads)
        .set(set)
        .where(eq(schema.threads.bbsId, thread.bbsId));
    }
    // 后台补活（quiet）译好只落库、不推失效：以前每译一帖就失效
    // 信息流+本帖，一趟补活六帖、界面每五分钟踢一脚，停留页面
    // 被一趟趟重取重画——信息流快照本来就冻结、译文推过去也
    // 不显示，纯属惊动。译文下次切页签/返回/下拉/打开帖子时
    // 界面显式失效自然带回。显式整篇请求照旧失效本帖+信息流。
    releaseTranslating();
    if (!opts.quiet) invalidateQueries(ctx, threadKey(thread.bbsId));
    if (fetched) await dispatchScoringCandidates(ctx, [thread.bbsId]).catch(() => {});
    return { ok: true, translated: true, fetched, reason: null };
  } catch {
    await saveSetting(ctx, `translate_failed:${thread.bbsId}`, String(Date.now()));
    if (fetched) await dispatchScoringCandidates(ctx, [thread.bbsId]).catch(() => {});
    return { ok: false, translated: false, fetched, reason: "这篇没译成，原文照样能看" };
  } finally {
    releaseTranslating();
  }
}

const profileItemSchema = z.object({
  id: z.number(),
  topic: z.string(),
  kind: z.enum(["doing", "topic", "interest", "avoid"]),
  text: z.string(),
  weight: z.number(),
  source: z.enum(["sync", "user"]),
});

async function loadProfile(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.profileItems)
    .orderBy(asc(schema.profileItems.sortOrder), asc(schema.profileItems.id));
  return rows.map((r) => ({
    id: r.id,
    topic: r.topic,
    kind: r.kind,
    text: r.text,
    weight: r.weight,
    source: r.source,
  }));
}

/** 画像增改删的落笔：画像面板亲手操作（addProfileItem/
 * updateProfileItem）与聊天命令 update_profile 共用。加的与改
 * 过的都算他定的（source=user），同步整份替换 sync 部分时不
 * 动；同步来的删掉后下次同步可能再回来，他定的删了就是删了。
 * exists 报编号在不在（命令执行失败靠它照实回报），changed
 * 报真改没改（没改不失效面板）。 */
async function addProfileItemCore(
  ctx: Ctx,
  args: { kind: "doing" | "topic" | "interest" | "avoid"; text: string; weight: number },
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const [row] = await db
    .insert(schema.profileItems)
    .values({
      topic: `user-${Date.now()}`,
      kind: args.kind,
      text: args.text,
      weight: args.weight,
      source: "user",
      sortOrder: -1,
      updatedAt: new Date(),
    })
    .returning();
  return row?.id ?? 0;
}

async function updateProfileItemCore(
  ctx: Ctx,
  args: {
    id: number;
    weight?: number;
    text?: string;
    kind?: "doing" | "topic" | "interest" | "avoid";
    remove?: boolean;
  },
): Promise<{ exists: boolean; changed: boolean }> {
  const db = ctx.db<typeof schema>();
  const [item] = await db
    .select()
    .from(schema.profileItems)
    .where(eq(schema.profileItems.id, args.id));
  if (!item) return { exists: false, changed: false };
  if (args.remove) {
    const changed = await db
      .delete(schema.profileItems)
      .where(eq(schema.profileItems.id, args.id))
      .returning({ id: schema.profileItems.id });
    return { exists: true, changed: changed.length > 0 };
  }
  const text = args.text ?? item.text;
  const kind = args.kind ?? item.kind;
  const weight = args.weight ?? item.weight;
  if (
    text === item.text &&
    kind === item.kind &&
    weight === item.weight &&
    item.source === "user"
  ) {
    return { exists: true, changed: false };
  }
  const changed = await db
    .update(schema.profileItems)
    .set({ text, kind, weight, source: "user", updatedAt: new Date() })
    .where(eq(schema.profileItems.id, args.id))
    .returning({ id: schema.profileItems.id });
  return { exists: true, changed: changed.length > 0 };
}

const postInputSchema = z.object({
  number: z.number().int().min(1),
  name: z.string().max(80).default(""),
  daily_id: z.string().max(40).default(""),
  role: z.string().max(40).nullable().optional(),
  time: z.string().max(60).default(""),
  body: z.string().max(20000).default(""),
  quotes: z.array(z.number().int()).max(20).default([]),
});

type PostInput = z.infer<typeof postInputSchema>;

function postValues(bbsId: number, posts: PostInput[]) {
  return posts.map((p) => ({
    threadBbsId: bbsId,
    number: p.number,
    name: p.name,
    dailyId: p.daily_id,
    role: p.role ?? null,
    timeText: p.time,
    body: p.body,
    quotes: JSON.stringify(p.quotes),
  }));
}

async function threadDigest(
  ctx: Ctx,
  bbsId: number,
  afterFloor = 0,
  // 聊天预算（双系统）：长帖摘录封顶，头尾楼优先；拟稿/改稿不
  // 传预算、保持全量口径。摘录不够她可按段调取背景、或读帖原文。
  budget?: number,
): Promise<string> {
  const db = ctx.db<typeof schema>();
  const [thread] = await db.select().from(schema.threads).where(eq(schema.threads.bbsId, bbsId));
  const rows = await db
    .select()
    .from(schema.posts)
    .where(eq(schema.posts.threadBbsId, bbsId))
    .orderBy(asc(schema.posts.number));
  // 外文报刊译好了讨论/拟稿上下文用中文全文（他读的也是中文
  // 版）；没译用原文，她照样读得懂、回话仍是中文。
  if (thread?.excerptZh && afterFloor === 0) {
    return `#1 ${thread.authorName}：${thread.excerptZh.slice(0, budget ?? 6000)}`;
  }
  const scoped = afterFloor > 0 ? rows.filter((p) => p.number > afterFloor) : rows;
  if (scoped.length === 0) {
    const fallback = afterFloor > 0 ? "（新增楼层还没缓存）" : (thread?.excerpt ?? "（空间里还没有这串楼的全文）");
    return budget ? fallback.slice(0, budget) : fallback;
  }
  if (budget) {
    const picked = scoped.length <= 10 ? scoped : [...scoped.slice(0, 4), ...scoped.slice(-6)];
    const perCap = Math.max(200, Math.floor(budget / picked.length));
    const omitted = scoped.length - picked.length;
    const body = picked
      .map((p) => `#${p.number} ${p.name}：${p.body.slice(0, perCap)}`)
      .join("\n\n");
    return omitted > 0 ? `${body}\n\n（中间 ${omitted} 楼未带入聊天摘录）` : body;
  }
  const picked = scoped.length <= 14 ? scoped : [...scoped.slice(0, 6), ...scoped.slice(-8)];
  return picked
    .map((p) => `#${p.number} ${p.name}：${p.body.slice(0, 600)}`)
    .join("\n\n");
}

// 正式评摘录（推荐到楼）：每一楼都要在下面，她才能逐楼打分、
// 推荐卡片挑最高分楼——普通 threadDigest 只挑头尾几楼不够。
// 楼越多每楼截得越短，总量有界；增量重评只带新增楼层。
async function scoringDigest(ctx: Ctx, bbsId: number, afterFloor = 0): Promise<string> {
  const db = ctx.db<typeof schema>();
  const [thread] = await db.select().from(schema.threads).where(eq(schema.threads.bbsId, bbsId));
  const rows = await db
    .select()
    .from(schema.posts)
    .where(eq(schema.posts.threadBbsId, bbsId))
    .orderBy(asc(schema.posts.number));
  if (thread?.excerptZh && afterFloor === 0) {
    return `#1 ${thread.authorName}：${thread.excerptZh.slice(0, 6000)}`;
  }
  const scoped = afterFloor > 0 ? rows.filter((p) => p.number > afterFloor) : rows;
  if (scoped.length === 0) {
    return afterFloor > 0 ? "（新增楼层还没缓存）" : (thread?.excerpt ?? "（空间里还没有这串楼的全文）");
  }
  const cap =
    scoped.length <= 20 ? 600 : scoped.length <= 50 ? 300 : scoped.length <= 100 ? 180 : 120;
  return scoped
    .map((p) => `#${p.number} ${p.name}：${p.body.slice(0, cap)}`)
    .join("\n\n");
}

// 这帖有没有每楼分（推荐到楼上线前正式评过的存量帖没有）：
// 没有就整串重评一趟补齐每楼分，之后新楼才走增量。
async function hasFloorScores(ctx: Ctx, bbsId: number): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ number: schema.posts.number })
    .from(schema.posts)
    .where(and(eq(schema.posts.threadBbsId, bbsId), isNotNull(schema.posts.score)))
    .limit(1);
  return rows.length > 0;
}

// 草稿状态进历史的写法（三处共用：本串历史、跨帖最近记录、
// 旧聊检索）：已发的带短引用 thread/帖号#楼号，她下次聊起
// 知道发在哪一楼，不靠帖子摘录里认楼；回复草稿认所在帖，
// 新帖草稿认发出后的新帖号（没回写新帖号的旧行只写已发出，
// 不拿讨论串号冒充）。未发的照旧带原始状态。
type DiscussionRow = typeof schema.discussions.$inferSelect;
function draftStatusLabel(r: DiscussionRow): string {
  if (r.status !== "posted") return r.status ?? "";
  const threadId = r.draftTitle ? r.postedThreadId : r.threadBbsId;
  return r.postedNumber && threadId && threadId > 0
    ? `已发出 thread/${threadId}#${r.postedNumber}`
    : "已发出";
}

// 共识提议的确认结果进历史标签（2026-12-29 他定对齐拟稿）：提议块
// 三个钮——点头存共识、点评、不要了；点头/不要的结果写回聊天历史
// （共识提议 · 已点头）/（共识提议 · 已不用），她下次聊起知道这条
// 确认过没有、确认成什么，不靠共识材料猜。还没确认的不带标签。
// 状态认共识表：approved/distilled 是已点头，dismissed 是已不用；
// 同一提议先不用后又点头（聊天明说存回来）以已点头为准。
type ConsensusHintStates = { saved: Set<string>; dismissed: Set<string> };
async function consensusHintStates(
  ctx: Ctx,
  bbsIds: number[],
): Promise<Map<number, ConsensusHintStates>> {
  const map = new Map<number, ConsensusHintStates>();
  const ids = [...new Set(bbsIds)];
  if (ids.length === 0) return map;
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({
      threadId: schema.consensus.threadId,
      hint: schema.consensus.hint,
      status: schema.consensus.status,
    })
    .from(schema.consensus)
    .where(
      and(
        inArray(schema.consensus.threadId, ids),
        inArray(schema.consensus.status, ["approved", "distilled", "dismissed"]),
      ),
    );
  for (const id of ids) map.set(id, { saved: new Set(), dismissed: new Set() });
  for (const r of rows) {
    if (!r.hint) continue;
    const states = map.get(r.threadId);
    if (!states) continue;
    if (r.status === "dismissed") states.dismissed.add(r.hint);
    else states.saved.add(r.hint);
  }
  for (const states of map.values()) {
    for (const hint of states.saved) states.dismissed.delete(hint);
  }
  return map;
}

function consensusProposalTag(
  body: string,
  states: ConsensusHintStates | undefined,
): string {
  if (!states || !body.includes("共识")) return "";
  const labels = extractConsensusProposals(body)
    .map((hint): string | null =>
      states.saved.has(hint)
        ? "共识提议 · 已点头"
        : states.dismissed.has(hint)
          ? "共识提议 · 已不用"
          : null,
    )
    .filter((label): label is string => label !== null);
  return labels.length ? `（${labels.join("、")}）` : "";
}

async function discussionDigest(
  ctx: Ctx,
  bbsId: number,
  // 聊天预算（双系统）：当前讨论只带最近若干条、总量封顶，旧的
  // 可按关键词调取（getBackgroundSections 的跨帖旧聊检索含本串）；
  // 拟稿/改稿不传预算、保持全量口径。
  budget?: { limit: number; perCap: number; totalCap: number },
): Promise<string> {
  const db = ctx.db<typeof schema>();
  const [thread] = await db
    .select({ annotation: schema.threads.annotation })
    .from(schema.threads)
    .where(eq(schema.threads.bbsId, bbsId));
  const rows = await db
    .select()
    .from(schema.discussions)
    .where(
      and(eq(schema.discussions.threadBbsId, bbsId), ne(schema.discussions.kind, "action")),
    )
    // 按发生时间排：回填进历史的原评注 id 大但时间旧，要落在它
    // 当时所在的位置，不串到后来的聊天后面。
    .orderBy(asc(schema.discussions.createdAt), asc(schema.discussions.id));
  // 评注不进聊天框、逐楼挂在各自楼下，但上下文照样带
  // （重评追加新版、原评注留原楼下），她顺着接话时记得自己评
  // 过什么、判断怎么变的。近 20 条里没有当前评注（聊得久了被
  // 挤出去）才在开头补一句当前版。
  const recent = rows.slice(-(budget?.limit ?? 20));
  const consensusStates = (await consensusHintStates(ctx, [bbsId])).get(bbsId);
  const opening =
    thread?.annotation &&
    !recent.some((r) => r.kind === "annotation" && r.body === thread.annotation)
      ? [`${deployment.museName}（当前评注）：${thread.annotation}`]
      : [];
  if (rows.length === 0) return opening.length > 0 ? opening.join("\n") : "（还没聊过）";
  const lines = [
    ...opening,
    ...recent.map((r) => {
      const who = r.author === "user" ? deployment.userName : deployment.museName;
      // 草稿带编号与状态：他在聊天里说不要这版/改这版，她才指得准；
      // 已发的带楼号短引用（draftStatusLabel）。
      const tag =
        r.kind === "draft"
          ? r.draftTitle
            ? `（新帖草稿 #${r.id} · ${draftBoardName(r.draftBoard) ?? ""}版《${r.draftTitle}》· ${draftStatusLabel(r)}）`
            : `（草稿 #${r.id} · ${draftStatusLabel(r)}）`
          : r.kind === "annotation"
            ? r.annotationFloor
              ? `（评注，挂在 #${r.annotationFloor} 楼下）`
              : "（评注）"
            : r.author === "muse"
              ? consensusProposalTag(r.body, consensusStates)
              : "";
      return `${who}${tag}：${r.body.slice(0, budget?.perCap ?? 800)}`;
    }),
  ];
  if (budget) {
    // 总量封顶从最旧的往下丢，至少留最近 4 条接话。
    let total = lines.reduce((sum, l) => sum + l.length, 0);
    while (lines.length > 4 && total > budget.totalCap) {
      total -= (lines.shift() ?? "").length;
    }
  }
  return lines.join("\n");
}

// 聊天背景不显示（仓库 c383ffb 扩）：所有帖子聊天 + 信息流随处聊
// 的最近记录都进 discussionPrompt 作背景，每条带出处（帖号+标题，
// 随处聊标明），她接话时知道哪句是在哪聊的、不串到当前这串；
// 聊天框仍只显示当前页面那串（getThread 按帖取，界面不变）。
// 当前这串自己的记录已在 discussionDigest 里带了，背景排除
// 当前帖免得重复占限量。双系统预算（2026-12-28）：常驻只带最
// 近 16 条、每条截 300 字、总量封顶 4500——更旧的跨帖聊天她
// 自判需要时按关键词调取（getBackgroundSections 检索旧聊）。
// 只带聊天与草稿：评注在各帖楼下与卡片里已有，带进来会挤掉
// 真聊天；action 行是界面命令不是话。拟稿/改稿不带。
async function recentChatBackground(ctx: Ctx, currentBbsId: number): Promise<string> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.discussions)
    .where(
      and(
        ne(schema.discussions.threadBbsId, currentBbsId),
        or(eq(schema.discussions.kind, "chat"), eq(schema.discussions.kind, "draft")),
      ),
    )
    .orderBy(desc(schema.discussions.createdAt), desc(schema.discussions.id))
    .limit(16);
  if (rows.length === 0) return "";
  const threadIds = [...new Set(rows.map((r) => r.threadBbsId).filter((id) => id > 0))];
  const titles = new Map<number, string>();
  if (threadIds.length) {
    const threadRows = await db
      .select({ bbsId: schema.threads.bbsId, title: schema.threads.title })
      .from(schema.threads)
      .where(inArray(schema.threads.bbsId, threadIds));
    for (const t of threadRows) titles.set(t.bbsId, t.title);
  }
  const consensusStatesByThread = await consensusHintStates(ctx, [
    ...new Set(rows.map((r) => r.threadBbsId)),
  ]);
  const lines = rows.reverse().map((r) => {
    const title = titles.get(r.threadBbsId);
    const where =
      r.threadBbsId === 0
        ? "信息流随处聊"
        : `帖子 ${r.threadBbsId}${title ? `《${title}》` : ""}`;
    const who = r.author === "user" ? deployment.userName : deployment.museName;
    const tag =
      r.kind === "draft"
        ? r.draftTitle
          ? `（新帖草稿《${r.draftTitle}》· ${draftStatusLabel(r)}）`
          : `（草稿 · ${draftStatusLabel(r)}）`
        : r.author === "muse"
          ? consensusProposalTag(r.body, consensusStatesByThread.get(r.threadBbsId))
          : "";
    return `[${where}] ${who}${tag}：${r.body.slice(0, 300)}`;
  });
  let total = lines.reduce((sum, l) => sum + l.length, 0);
  while (lines.length > 4 && total > 4500) {
    total -= (lines.shift() ?? "").length;
  }
  return lines.join("\n");
}

const consensusItemSchema = z.object({
  id: z.number(),
  bbsId: z.number(),
  threadTitle: z.string(),
  sourceFloor: z.number().nullable(),
  hint: z.string().nullable(),
  body: z.string().nullable(),
  status: z.enum(["pending", "approved", "distilled", "expired", "dismissed"]),
  createdAt: z.number(),
  distilledAt: z.number().nullable(),
});

type ConsensusRow = typeof schema.consensus.$inferSelect;

function toConsensusItem(row: ConsensusRow, threadTitle: string): z.infer<typeof consensusItemSchema> {
  return {
    id: row.id,
    bbsId: row.threadId,
    threadTitle,
    sourceFloor: row.sourceFloor,
    hint: row.hint,
    body: row.body,
    status: row.status,
    createdAt: row.createdAt.getTime(),
    distilledAt: row.distilledAt?.getTime() ?? null,
  };
}

/** 面板列表（仓库 listConsensus）：撤销（dismissed）不显示，过期的
 * 显示「已过期」可恢复（仓库 aa5dc97），新的在前。 */
async function loadConsensus(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.consensus)
    .where(ne(schema.consensus.status, "dismissed"))
    .orderBy(desc(schema.consensus.id));
  const titles = new Map(
    (await db.select({ bbsId: schema.threads.bbsId, title: schema.threads.title }).from(schema.threads)).map(
      (t) => [t.bbsId, t.title],
    ),
  );
  return rows.map((r) =>
    toConsensusItem(r, r.threadId === 0 ? "随处聊" : (titles.get(r.threadId) ?? "")),
  );
}

// 共识提炼顺带触发（2026-12-28 他定固定巡帖每四小时）：下拉
// quick 落地（ingestPatrol）时若有已点头待提炼的共识、或记忆
// 对账脏标记，顺带派一小趟只做共识（consensusDistillPrompt），
// 不等四小时 full——点头的事不晾半天。full 落地也走这里：full
// 本就在巡帖里做完共识，落地时通常已无积压、不派；巡帖里没
// 做成或点头发生在巡帖途中，这里兜底补派。防叠派认
// consensus_distill_requested_at 半小时窗：派了没回来不重复派，
// 任务真失败半小时后下趟落地再补；积压清完删账，下次点头
// 立刻能派。只派任务、不推页面失效，提炼回写照旧静默。
const CONSENSUS_DISTILL_DEDUPE_MS = 30 * 60 * 1000;
async function dispatchConsensusDistillIfPending(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const approved = await db
    .select({ id: schema.consensus.id })
    .from(schema.consensus)
    .where(eq(schema.consensus.status, "approved"));
  const dirty = (await loadSetting(ctx, CONSENSUS_MEMORY_DIRTY)) === "1";
  if (!approved.length && !dirty) {
    await deleteSetting(ctx, "consensus_distill_requested_at");
    return;
  }
  const requestedAt =
    Number((await loadSetting(ctx, "consensus_distill_requested_at")) ?? 0) || 0;
  if (requestedAt && Date.now() - requestedAt < CONSENSUS_DISTILL_DEDUPE_MS) return;
  await saveSetting(ctx, "consensus_distill_requested_at", String(Date.now()));
  try {
    const result = await ctx.agent.spawnTask(consensusDistillPrompt(), {
      allowParallel: true,
    });
    if (!result.ok) await deleteSetting(ctx, "consensus_distill_requested_at");
  } catch {
    await deleteSetting(ctx, "consensus_distill_requested_at");
  }
}

/**
 * 共识提议的识别口径（仓库 src/consensus.js cb65e14），界面按钮、
 * 聊天里明说存、撤销匹配共用同一份：代码块以「共识：」开头是正形；
 * 没包代码块、裸着写在段落里也算——只要有一行以「共识：」开头
 * （容忍引用/加粗装饰），从那行到段末就是一条提议。一条回复里
 * 可以有多条，各存各的。
 */
const CONSENSUS_START = /^\s*(?:>\s*)?(?:\*\*|__)?\s*共识[:：]/;
function normalizeConsensusHint(text: string): string {
  return text
    .trim()
    .replace(/^(?:>\s*)?(?:\*\*|__)?\s*/, "")
    .replace(/(?:\*\*|__)\s*$/, "")
    .trim()
    .slice(0, 1000);
}
function extractConsensusProposals(body: string): string[] {
  const proposals: string[] = [];
  body.split(/```(?:\w+)?\n?/).forEach((part, i) => {
    if (i % 2 === 1) {
      const t = part.trim();
      if (CONSENSUS_START.test(t)) proposals.push(normalizeConsensusHint(t));
      return;
    }
    for (const para of part.split(/\n{2,}/)) {
      let cur: string[] | null = null;
      for (const line of para.split("\n")) {
        if (CONSENSUS_START.test(line)) {
          if (cur) proposals.push(normalizeConsensusHint(cur.join("\n")));
          cur = [line];
        } else if (cur) cur.push(line);
      }
      if (cur) proposals.push(normalizeConsensusHint(cur.join("\n")));
    }
  });
  return proposals.filter(Boolean);
}

/**
 * 聊天里明说「存为共识」时认哪条（仓库 consensusProposalState，
 * cb65e14）：从最新回复往前找第一条还没点头的提议，代码块与裸段落
 * 都认，一条回复多条提议时逐条存。已不用/过期的不算点头过——明说
 * 存就是把它重新存回来。界面按钮同口径（savedConsensusHints）。
 */
async function consensusProposalState(
  ctx: Ctx,
  bbsId: number,
): Promise<{ available: boolean; hint: string | null }> {
  const db = ctx.db<typeof schema>();
  const msgs = await db
    .select({ body: schema.discussions.body })
    .from(schema.discussions)
    .where(
      and(
        eq(schema.discussions.threadBbsId, bbsId),
        eq(schema.discussions.kind, "chat"),
        eq(schema.discussions.author, "muse"),
      ),
    )
    .orderBy(desc(schema.discussions.id));
  const saved = new Set(await savedConsensusHints(ctx, bbsId));
  let latest: string | null = null;
  for (const m of msgs) {
    for (const hint of [...extractConsensusProposals(m.body)].reverse()) {
      if (!latest) latest = hint;
      if (!saved.has(hint)) return { available: true, hint };
    }
  }
  return { available: false, hint: latest };
}

/**
 * 这串讨论里已经点头的共识块原文（仓库 0b40b56 savedHints，
 * 2026-12-29 三按钮口径）：界面给每个共识块配「点头存共识 / 点评 /
 * 不要了」，点头过的块只剩「已点头」，多条各确认各的。只认待提炼/
 * 已记住——待点头（她标记的提议）还没点头，三个钮照常摆，点了
 * 头原地批准那条；过期的也照常摆，点头原地恢复。
 */
async function savedConsensusHints(ctx: Ctx, bbsId: number): Promise<string[]> {
  const states = (await consensusHintStates(ctx, [bbsId])).get(bbsId);
  return [...(states?.saved ?? [])];
}

/** 这串讨论里已经不用了的共识块原文：块只剩「已不用」，不再摆钮。
 * 先不用后又点头的以已点头为准（consensusHintStates 已去重）。 */
async function dismissedConsensusHints(ctx: Ctx, bbsId: number): Promise<string[]> {
  const states = (await consensusHintStates(ctx, [bbsId])).get(bbsId);
  return [...(states?.dismissed ?? [])];
}

/**
 * 标记共识的落笔（仓库 markConsensus，cb65e14）：按钮点和聊天里
 * 明说存共识共用这一条路。去重只认同一提议：带 hint 时同帖同 hint
 * 的待点头/待提炼/已提炼/已过期都算已有——已记住的不重复开条，
 * 已过期的点头即原地恢复（有正文回已记住、没正文回待提炼）；
 * 不同提议各存一条；没带 hint 退回旧规矩。
 */
async function markConsensusCore(
  ctx: Ctx,
  args: { bbsId: number; sourceFloor?: number | null; hint?: string | null; approve: boolean },
): Promise<{ item: z.infer<typeof consensusItemSchema>; changed: boolean }> {
  const db = ctx.db<typeof schema>();
  const [thread] = await db
    .select({ title: schema.threads.title })
    .from(schema.threads)
    .where(eq(schema.threads.bbsId, args.bbsId));
  const hint = args.hint?.trim() ? normalizeConsensusHint(args.hint) : null;
  const [existing] = await db
    .select()
    .from(schema.consensus)
    .where(
      and(
        eq(schema.consensus.threadId, args.bbsId),
        inArray(
          schema.consensus.status,
          hint ? ["pending", "approved", "distilled", "expired"] : ["pending", "approved"],
        ),
        ...(hint ? [eq(schema.consensus.hint, hint)] : []),
      ),
    )
    .orderBy(desc(schema.consensus.id));
  if (existing) {
    let changed = false;
    if (args.approve && existing.status === "pending") {
      changed = true;
      await db
        .update(schema.consensus)
        .set({ status: "approved" })
        .where(eq(schema.consensus.id, existing.id));
      existing.status = "approved";
    } else if (args.approve && existing.status === "expired") {
      changed = true;
      existing.status = existing.body ? "distilled" : "approved";
      await db
        .update(schema.consensus)
        .set({ status: existing.status })
        .where(eq(schema.consensus.id, existing.id));
      // 恢复回已记住：记忆文件里可能已被对账去掉，标脏等巡帖补回。
      if (existing.status === "distilled") await saveSetting(ctx, CONSENSUS_MEMORY_DIRTY, "1");
    }
    return {
      item: toConsensusItem(existing, thread?.title ?? (args.bbsId === 0 ? "随处聊" : "")),
      changed,
    };
  }
  const [row] = await db
    .insert(schema.consensus)
    .values({
      threadId: args.bbsId,
      sourceFloor: args.sourceFloor ?? null,
      hint,
      status: args.approve ? "approved" : "pending",
      createdAt: new Date(),
    })
    .returning();
  if (!row) throw new Error("共识没存上，再试一次。");
  return {
    item: toConsensusItem(row, thread?.title ?? (args.bbsId === 0 ? "随处聊" : "")),
    changed: true,
  };
}

/**
 * 撤销一条共识的落笔（仓库 withdrawConsensus，cb65e14）：
 * withdraw_consensus 服务端直接执行。hint 容错匹配（换行/空白/
 * 装饰差异、截断引用），省略撤本帖最近一条未撤销的；还没存进
 * 共识表的提议落一条 dismissed 标已不用。撤掉已进记忆的标脏，
 * 巡帖对账时从记忆文件去掉。
 */
async function withdrawConsensusCore(
  ctx: Ctx,
  threadId: number,
  hint?: string,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.consensus)
    .where(
      and(eq(schema.consensus.threadId, threadId), ne(schema.consensus.status, "dismissed")),
    )
    .orderBy(desc(schema.consensus.id));
  const target = hint ? matchConsensusHint(rows, hint) : rows[0];
  if (!target) {
    // 提议还没存进共识表（没人标记过）也要撤得掉：落一条 dismissed，
    // 共识块随之标「已不用」、历史标签跟着写回，不留三个钮在那。
    if (!hint) return false;
    await db.insert(schema.consensus).values({
      threadId,
      hint: normalizeConsensusHint(hint),
      status: "dismissed",
      createdAt: new Date(),
    });
    return true;
  }
  await db
    .update(schema.consensus)
    .set({ status: "dismissed" })
    .where(eq(schema.consensus.id, target.id));
  if (target.body) await saveSetting(ctx, CONSENSUS_MEMORY_DIRTY, "1");
  return true;
}

/**
 * 提议块「不要了」的落笔（2026-12-29 三按钮）：还没点头的提议标
 * dismissed——她标记的待点头、过期的原地改状态，没进过共识表的
 * 落一条 dismissed，块随之只剩「已不用」、历史标签写回已不用。
 * 已经点头（待提炼/已记住）的不从提议块撤，照实报原因——撤已点头
 * 的走面板或聊天里让她撤（withdraw_consensus）。重复点不要了
 * 幂等认账。
 */
async function dismissConsensusProposalCore(
  ctx: Ctx,
  bbsId: number,
  hintRaw: string,
): Promise<{ ok: boolean; reason: string | null }> {
  const hint = normalizeConsensusHint(hintRaw);
  if (!hint) return { ok: false, reason: "没认出是哪条共识" };
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.consensus)
    .where(and(eq(schema.consensus.threadId, bbsId), eq(schema.consensus.hint, hint)));
  if (rows.some((r) => r.status === "approved" || r.status === "distilled")) {
    return { ok: false, reason: "这条已经点头了" };
  }
  const open = rows.filter((r) => r.status === "pending" || r.status === "expired");
  for (const row of open) {
    await db
      .update(schema.consensus)
      .set({ status: "dismissed" })
      .where(eq(schema.consensus.id, row.id));
    // 过期的曾经进过记忆：标脏，巡帖对账时从记忆文件去掉。
    if (row.body) await saveSetting(ctx, CONSENSUS_MEMORY_DIRTY, "1");
  }
  if (open.length === 0 && !rows.some((r) => r.status === "dismissed")) {
    await db.insert(schema.consensus).values({
      threadId: bbsId,
      hint,
      status: "dismissed",
      createdAt: new Date(),
    });
  }
  return { ok: true, reason: null };
}

/** 共识 hint 容错匹配（换行/空白/装饰差异、截断引用）：撤销与
 * 过期/恢复命令共用同一口径，匹配不上不乱动别的条。 */
function matchConsensusHint(
  rows: (typeof schema.consensus.$inferSelect)[],
  hint: string,
): (typeof schema.consensus.$inferSelect) | undefined {
  const norm = (t: string) => normalizeConsensusHint(t).replace(/[\s*]/g, "");
  const want = norm(hint);
  return (
    rows.find((r) => r.hint && norm(r.hint) === want) ??
    rows.find((r) => {
      if (!r.hint) return false;
      const have = norm(r.hint);
      return (
        (want.length >= 12 && have.startsWith(want) && want.length >= have.length * 0.6) ||
        (have.length >= 12 && want.startsWith(have))
      );
    })
  );
}

/**
 * 共识过期/恢复的落笔：聊天命令 expire_consensus 服务端直接
 * 执行（2026-12-29 他定补齐，点头与真删除仍只归主人面板）。
 * id 优先；没带 id 用 hint 在目标帖里容错匹配。过期只对已进
 * 记忆的（distilled）、恢复只对已过期的（expired），状态不对
 * 照实报失败、不乱动。曾经进过记忆的状态变了标脏，巡帖对账
 * 时记忆文件跟着增删（同面板 approveConsensus 口径）。
 */
async function expireConsensusCore(
  ctx: Ctx,
  args: { op: "expire" | "restore"; id?: number; hint?: string; threadId: number },
): Promise<{ ok: boolean; threadId: number | null; reason: string | null }> {
  const db = ctx.db<typeof schema>();
  let target: typeof schema.consensus.$inferSelect | undefined;
  if (args.id) {
    [target] = await db
      .select()
      .from(schema.consensus)
      .where(eq(schema.consensus.id, args.id));
    if (!target) return { ok: false, threadId: null, reason: "这条共识不在了" };
  } else if (args.hint) {
    const rows = await db
      .select()
      .from(schema.consensus)
      .where(
        and(
          eq(schema.consensus.threadId, args.threadId),
          ne(schema.consensus.status, "dismissed"),
        ),
      )
      .orderBy(desc(schema.consensus.id));
    target = matchConsensusHint(rows, args.hint);
    if (!target) return { ok: false, threadId: null, reason: "没认出是哪条共识" };
  }
  if (!target) return { ok: false, threadId: null, reason: "没认出是哪条共识" };
  const from = args.op === "expire" ? "distilled" : "expired";
  const to = args.op === "expire" ? "expired" : "distilled";
  if (target.status !== from) {
    return {
      ok: false,
      threadId: target.threadId,
      reason:
        args.op === "expire"
          ? "这条还没进记忆，过不了期"
          : "这条不在已过期里，恢复不了",
    };
  }
  const changed = await db
    .update(schema.consensus)
    .set({ status: to })
    .where(and(eq(schema.consensus.id, target.id), eq(schema.consensus.status, from)))
    .returning({ id: schema.consensus.id });
  if (!changed.length) {
    return { ok: false, threadId: target.threadId, reason: "这条共识状态刚变了" };
  }
  if (target.body) await saveSetting(ctx, CONSENSUS_MEMORY_DIRTY, "1");
  return { ok: true, threadId: target.threadId, reason: null };
}

/**
 * 存草稿的落笔：按钮拟稿任务（saveDraft 动作）和聊天拟稿命令
 * （draft_reply/draft_new_post，仓库 56c52cd）共用。新稿落地
 * pending 待点头，同串旧的待处理草稿一律作废——重拟一版不用先
 * 作废原稿，新版落地旧版自动退场。publishing 正在发出的不动。
 */
async function saveDraftCore(
  ctx: Ctx,
  args: {
    bbsId: number;
    body: string;
    board?: string | null;
    title?: string | null;
    quoteNumber?: number | null;
  },
): Promise<number> {
  const db = ctx.db<typeof schema>();
  // 带板块标题即新帖草稿，落当前讨论串（随处聊是 0、报刊文章
  // 页就是那篇——聊出观点拟新帖，草稿卡就在眼前）；板块带出处
  // （MuseBBS slug / 25ch: 前缀），不在白名单落 MuseBBS 综合，不让拟稿
  // 任务把草稿存成发不出去的样子。回复草稿不带这两项，挂在
  // MuseBBS 或 25ch 帖子的讨论串就回那帖。
  const isNewPost = Boolean(args.title);
  if (args.bbsId === 0 && !isNewPost) {
    throw new Error("新帖草稿要带标题（title）和板块（board）");
  }
  const [row] = await db
    .insert(schema.discussions)
    .values({
      threadBbsId: args.bbsId,
      author: "muse",
      kind: "draft",
      body: args.body,
      status: "pending",
      quoteNumber: isNewPost ? null : (args.quoteNumber ?? null),
      draftBoard: isNewPost
        ? args.board &&
          (BOARD_NAMES[args.board] ||
            (isCh25Board(args.board) && CH25_BOARD_NAMES[args.board.slice(5)]))
          ? args.board
          : "general"
        : null,
      draftTitle: isNewPost ? (args.title ?? null) : null,
      createdAt: new Date(),
    })
    .returning();
  if (row) {
    await db
      .update(schema.discussions)
      .set({ status: "discarded" })
      .where(
        and(
          eq(schema.discussions.kind, "draft"),
          eq(schema.discussions.threadBbsId, args.bbsId),
          ne(schema.discussions.id, row.id),
          inArray(schema.discussions.status, ["pending", "failed"]),
        ),
      );
  }
  return row?.id ?? 0;
}

/**
 * 作废草稿的落笔：「不要了」按钮和聊天 discard_draft 命令共用。
 * 只扔待点头/失败的，正在发/已发出的不动；没带 draftId 作废
 * 目标串最新一版待处理草稿。返回真作废的那串号（失效用）。
 */
async function discardDraftCore(
  ctx: Ctx,
  args: { draftId?: number; threadBbsId: number },
): Promise<number | null> {
  const db = ctx.db<typeof schema>();
  let targetId = args.draftId;
  if (targetId === undefined) {
    const [latest] = await db
      .select({ id: schema.discussions.id })
      .from(schema.discussions)
      .where(
        and(
          eq(schema.discussions.threadBbsId, args.threadBbsId),
          eq(schema.discussions.kind, "draft"),
          inArray(schema.discussions.status, ["pending", "failed"]),
        ),
      )
      .orderBy(desc(schema.discussions.id));
    targetId = latest?.id;
  }
  if (targetId === undefined) return null;
  const changed = await db
    .update(schema.discussions)
    .set({ status: "discarded" })
    .where(
      and(
        eq(schema.discussions.id, targetId),
        eq(schema.discussions.kind, "draft"),
        inArray(schema.discussions.status, ["pending", "failed"]),
      ),
    )
    .returning({ threadBbsId: schema.discussions.threadBbsId });
  return changed[0]?.threadBbsId ?? null;
}

/**
 * 批准草稿的落笔：按钮点头和聊天里明说「就这么发」共用。代码层
 * 隐私闸门先扫（仓库 privacyCheck），命中不派发帖任务、草稿回到
 * 可改稿状态、原因进讨论串；没命中标 publishing 并派Muse签名发出。
 */
async function approveDraftCore(
  ctx: Ctx,
  draftId: number,
): Promise<{ dispatched: boolean; blockedReason: string | null }> {
  const db = ctx.db<typeof schema>();
  const [draft] = await db
    .select()
    .from(schema.discussions)
    .where(eq(schema.discussions.id, draftId));
  // 只有待点头/失败可重试的草稿能批准：正在发、已发出、已不要
  // 的再批准不重复派发帖任务（连点、按钮与聊天点头撞车）。
  if (
    !draft ||
    draft.kind !== "draft" ||
    (draft.status !== "pending" && draft.status !== "failed")
  ) {
    return { dispatched: false, blockedReason: null };
  }
  // 新帖草稿标题正文一起扫，标题也是公开文字。
  const hits = privacyScan(draft.draftTitle ? `${draft.draftTitle}\n${draft.body}` : draft.body);
  if (hits.length) {
    const claimed = await db
      .update(schema.discussions)
      .set({ status: "failed" })
      .where(
        and(
          eq(schema.discussions.id, draftId),
          inArray(schema.discussions.status, ["pending", "failed"]),
        ),
      )
      .returning({ id: schema.discussions.id });
    if (claimed.length) {
      await db.insert(schema.discussions).values({
        threadBbsId: draft.threadBbsId,
        author: "muse",
        kind: "chat",
        body: `这版先拦下了：${hits.join("；")}。你说说怎么改，我再改一版。`,
        createdAt: new Date(),
      });
    }
    return { dispatched: false, blockedReason: hits.join("；") };
  }
  // 原子认领：两个批准同时到，只有一个能把状态推到 publishing
  // 并派任务，另一个直接返回，不重复发帖。
  const claimed = await db
    .update(schema.discussions)
    .set({ status: "publishing" })
    .where(
      and(
        eq(schema.discussions.id, draftId),
        inArray(schema.discussions.status, ["pending", "failed"]),
      ),
    )
    .returning({ id: schema.discussions.id });
  if (!claimed.length) return { dispatched: false, blockedReason: null };
  const [thread] = await db
    .select()
    .from(schema.threads)
    .where(eq(schema.threads.bbsId, draft.threadBbsId));
  // 按草稿出处分流（仓库 d7e95f4）：新帖看 draft_board 前缀，
  // 回复看帖行 source；25ch 回复发到真帖号 external_id。
  const toCh25 = draft.draftTitle
    ? isCh25Board(draft.draftBoard)
    : Boolean(thread?.source.startsWith("25ch"));
  let dispatched = false;
  try {
    const result = await ctx.agent.spawnTask(
      draft.draftTitle
        ? toCh25
          ? publishCh25NewPostPrompt({
              draftId: draft.id,
              board: (draft.draftBoard ?? "25ch:zatsudan").slice(5),
              boardName: draftBoardName(draft.draftBoard) ?? "25ch",
              title: draft.draftTitle,
              body: draft.body,
            })
          : publishNewPostPrompt({
              draftId: draft.id,
              board: draft.draftBoard ?? "general",
              title: draft.draftTitle,
              body: draft.body,
            })
        : toCh25
          ? publishCh25Prompt({
              draftId: draft.id,
              externalId: Number(thread?.externalId) || 0,
              title: thread?.title ?? "",
              body: draft.body,
            })
          : publishPrompt({
              draftId: draft.id,
              bbsId: draft.threadBbsId,
              title: thread?.title ?? "",
              body: draft.body,
            }),
      { allowParallel: true },
    );
    dispatched = result.ok;
  } catch {
    dispatched = false;
  }
  if (!dispatched) {
    await db
      .update(schema.discussions)
      .set({ status: "failed" })
      .where(
        and(eq(schema.discussions.id, draftId), eq(schema.discussions.status, "publishing")),
      );
  }
  return { dispatched, blockedReason: null };
}

// 评分三段（仓库 5c54d44 scoringStage/annotateThread）：①首次按
// 标题/摘录启发式粗评（ingestPatrol 服务端算）；②完整楼层落地后
// 整串正式评分（逐楼评注+理由+正式分+每楼分，推荐到楼：推荐
// 卡片显示得分最高的那楼），不等他点开——巡帖读回整串、
// 拉楼任务回存整串时服务端另派一趟Muse；③正式评过之后新楼
// 攒够一批（incrementalAnnotationDue 的门）才增量重评：只拿这一
// 批新增楼层，逐楼判断、评注拆开记到各自楼下（2026-12-29 他
// 定，有价值的楼才评注、整篇无价值不写评注但照常打分），更新
// 整串分并给新增楼打分。formal_scored_floor:<id> 是正式
// 分覆盖到的楼号游标（settings 存，不加表列）：评完记当时最高楼，
// 最高缓存楼超过游标才算有新增内容。楼层没缓存全（只拉了最后
// 一楼）不进正式段，免得拿一楼当整串打分；不感兴趣/置顶不评；
// Muse 自己发的帖整串跳过（isOwnThread），只留标题粗评；
// 每批上限 6 条按当前分靠前优先，其余下趟巡帖或点开时补。同一帖
// 30 分钟内只派一趟（所有入口共用 annotate_requested 账），派
// 失败清账可重试。回「推荐」或下拉时按正式分重排，正在浏览的
// 列表不实时跳位（saveAnnotation 只失效本帖）。
// pending 只报派发后十分钟（仓库 04da861 停留不刷新）：评分任务
// 没落地也好、失败也好，客户端轮询十分钟就停，不为一句评注在
// 帖子页一直刷；十分钟到三十分钟之间不报 pending 也不重复派。
const ANNOTATE_DEDUPE_MS = 30 * 60 * 1000;
const ANNOTATE_PENDING_MS = 10 * 60 * 1000;
const SCORING_BATCH_MAX = 6;

async function formalScoredFloor(ctx: Ctx, bbsId: number): Promise<number | null> {
  const raw = await loadSetting(ctx, `formal_scored_floor:${bbsId}`);
  return raw === null ? null : Number(raw) || 0;
}

// 增量评注攒楼门（他 2026-12-28 定攒批、2026-12-29 改逐楼评
// 注）。此前已评帖一有新楼就派增量重评，改写的评注逐条追加，
// 热帖攒出一串高度重复的评注。现普通帖新楼先攒着：新增满 5
// 楼、或距上次正式评满 6 小时且有新楼，才派一次增量评注，这
// 一批新增楼逐楼判断、评注拆开挂各自楼下；没攒够不派，评分
// 与每楼分随那一趟一起更新。收藏过、聊过、有未读引用、在别
// 人帖里回过楼且有新回复的帖不攒——这些是他正盯着的，有新
// 楼立即派（自己发的帖整串不派评注，不走这道门）。
// 阈值就这两个常量，可调：下拉
// quick 与四小时定时都在带新楼，5 楼约是热帖一两趟的量，攒出一批够评的；
// 6 小时兜慢帖，评注最迟半天跟上，普通帖一天至多评四次。
const INCREMENTAL_ANNOTATE_MIN_NEW_FLOORS = 5;
const INCREMENTAL_ANNOTATE_MAX_WAIT_MS = 6 * 60 * 60 * 1000;

// 上次正式评落地时刻（settings 存 formal_scored_at:<id>，
// saveAnnotation 推进游标时一并记；存量帖没有这条账，退回
// threads.scoredAt，都没有回 0 按已到期算，不把帖子晾住）。
async function formalScoredAt(ctx: Ctx, thread: ThreadRow): Promise<number> {
  const raw = Number((await loadSetting(ctx, `formal_scored_at:${thread.bbsId}`)) ?? 0) || 0;
  return raw || thread.scoredAt?.getTime() || 0;
}

// 这帖的增量评注攒够了没有。只管增量段：首次正式评、补每楼分
// 的整串重评不走这道门，调用方先分开。cursor 是正式分覆盖到
// 的楼号，maxFloor 是已缓存最高楼（点开帖子那条路楼层已齐，
// 传总楼数同义）。
async function incrementalAnnotationDue(
  ctx: Ctx,
  thread: ThreadRow,
  cursor: number,
  maxFloor: number,
): Promise<boolean> {
  const newFloors = maxFloor - cursor;
  if (newFloors <= 0) return false;
  if (newFloors >= INCREMENTAL_ANNOTATE_MIN_NEW_FLOORS) return true;
  if (thread.favorited) return true;
  const db = ctx.db<typeof schema>();
  const [chatted] = await db
    .select({ id: schema.discussions.id })
    .from(schema.discussions)
    .where(
      and(
        eq(schema.discussions.threadBbsId, thread.bbsId),
        or(eq(schema.discussions.kind, "chat"), eq(schema.discussions.kind, "draft")),
      ),
    )
    .limit(1);
  if (chatted) return true;
  const [unreadQuote] = await db
    .select({ bbsId: schema.notifications.bbsId })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.threadBbsId, thread.bbsId),
        eq(schema.notifications.readLocal, 0),
      ),
    )
    .limit(1);
  if (unreadQuote) return true;
  const mine = await db
    .select({ postNumber: schema.myPosts.postNumber })
    .from(schema.myPosts)
    .where(eq(schema.myPosts.threadBbsId, thread.bbsId));
  if (mine.some((p) => p.postNumber < maxFloor)) return true;
  const lastScoredAt = await formalScoredAt(ctx, thread);
  return !lastScoredAt || Date.now() - lastScoredAt >= INCREMENTAL_ANNOTATE_MAX_WAIT_MS;
}

// 评注落库核心（saveAnnotation 动作与整批正式评共用同一套
// 守卫）：逐楼短评拆分记录到各自楼下、批总结挂该批最后一楼
// 下，两层并存；重复落地不重复追加，游标与去重账一并推进，
// 落地不推失效（理由见函数内注释）。规范形一帖一条：summary
// 批总结（几楼到几楼的总结性评注，整批无价值可空）+
// floorAnnotations 逐楼短评（有价值的楼才有条目；空数组=没
// 有一楼值得短评）。两层都空照常打分、推进游标、记
// formalScored，不反复派评。body 是旧单条形（在途任务/外部
// 调用兼容），按批总结收、挂已缓存最高楼下。
//
// 单楼/批总结识别口径（2026-12-29 他截图问单贴显示）：批总结
// 只认跨两楼以上的批——这一趟评的楼层跨度（evaluatedFromFloor
// 之后到最高楼；整串评 from=0，增量评 from=游标，外部调用不传
// 退回游标）≥2 楼，summary 才标 annotationSummary=1、界面在
// 它前面画收束上文的淡线。这一批只有一楼时 summary 本质是那
// 一楼的评注（模型还会写「这一批就 #N 楼一楼」），照常落地挂
// 那楼下、标记清零，不带批总结的线；正文一字不动。
async function saveAnnotationCore(
  ctx: Ctx,
  args: {
    bbsId: number;
    summary?: string;
    body?: string;
    floorAnnotations?: { number: number; body: string }[];
    reason?: string;
    score?: number;
    floorScores?: { number: number; score: number }[];
    /** 这一趟评的楼层起点（不含）：整串评 0、增量评游标。 */
    evaluatedFromFloor?: number;
  },
): Promise<{ ok: boolean; saved: boolean }> {
  const db = ctx.db<typeof schema>();
  const [thread] = await db
    .select({
      annotation: schema.threads.annotation,
      formalScored: schema.threads.formalScored,
      reason: schema.threads.reason,
      score: schema.threads.score,
    })
    .from(schema.threads)
    .where(eq(schema.threads.bbsId, args.bbsId));
  if (!thread) return { ok: false, saved: false };
  const cached = await db
    .select({ number: schema.posts.number, score: schema.posts.score })
    .from(schema.posts)
    .where(eq(schema.posts.threadBbsId, args.bbsId));
  const maxFloor = cached.reduce((m, p) => Math.max(m, p.number), 0);
  const cursor = (await formalScoredFloor(ctx, args.bbsId)) ?? 0;
  const wasScored = formallyScored(thread);
  // 每楼分真有变化才算数：只认缓存里真有的楼，分数与已存
  // 一样的不写。补每楼分（存量帖整串重评）游标已到最高楼
  // 也要能落地，不被下面重复落地的守卫挡掉。
  const cachedScore = new Map(cached.map((p) => [p.number, p.score]));
  const floorChanges = (args.floorScores ?? []).filter(
    (f) => cachedScore.has(f.number) && cachedScore.get(f.number) !== f.score,
  );
  const saveFloorScores = async () => {
    for (const f of floorChanges) {
      await db
        .update(schema.posts)
        .set({ score: f.score })
        .where(
          and(
            eq(schema.posts.threadBbsId, args.bbsId),
            eq(schema.posts.number, f.number),
          ),
        );
    }
  };
  // 这一趟要追加的逐楼评注：只认缓存里真有的楼，一楼一条
  // （同楼多条取第一条）；已正式评过的帖，某楼已有评注就不
  // 再追加第二条（整串重评补每楼分时旧评注留在原楼下，增量
  // 批的新楼本来就没有），同楼同文的重试同样挡掉。没正式评
  // 过（首评，或薄正文评注作废后按全文重评）照常追加，旧行
  // 留在原楼下不删。
  const existingAnnotations = await db
    .select({
      annotationFloor: schema.discussions.annotationFloor,
      body: schema.discussions.body,
    })
    .from(schema.discussions)
    .where(
      and(
        eq(schema.discussions.threadBbsId, args.bbsId),
        eq(schema.discussions.kind, "annotation"),
      ),
    )
    .orderBy(asc(schema.discussions.id));
  const annotatedFloors = new Set(
    existingAnnotations
      .map((r) => r.annotationFloor)
      .filter((n): n is number => n !== null),
  );
  const seenFloors = new Set<number>();
  const incoming: { number: number; body: string }[] = [];
  if (args.floorAnnotations) {
    for (const fa of [...args.floorAnnotations].sort((a, b) => a.number - b.number)) {
      const body = fa.body.trim().slice(0, 500);
      if (!body || !cachedScore.has(fa.number) || seenFloors.has(fa.number)) continue;
      seenFloors.add(fa.number);
      if (existingAnnotations.some((r) => r.annotationFloor === fa.number && r.body === body))
        continue;
      if (wasScored && annotatedFloors.has(fa.number)) continue;
      incoming.push({ number: fa.number, body });
    }
  }
  // 批总结：挂该批最后一楼（已缓存最高楼）下，与逐楼短评同
  // 楼并存、排在短评后面。同文已在就不重复追加；已正式评过
  // 且游标已到最高楼（补每楼分的整串重评，没有新的一批）不
  // 再追加一条总结，旧总结留在原楼下。
  const summaryText = (args.summary ?? args.body ?? "").trim().slice(0, 800);
  const summaryToAppend =
    summaryText &&
    maxFloor > 0 &&
    !existingAnnotations.some((r) => r.body === summaryText) &&
    (!wasScored || maxFloor > cursor)
      ? summaryText
      : null;
  const reasonChanged =
    args.reason !== undefined && args.reason !== "" && args.reason !== thread.reason;
  const scoreChanged = args.score !== undefined && args.score !== thread.score;
  // 没有任何新东西（重复落地）：游标与攒楼时钟照常推进——
  // 整篇无价值不写评注的那趟也走这里打分推进，不失效本帖，
  // 正在读它的人什么都不用重画。每楼分有变化只存每楼分。
  if (
    wasScored &&
    maxFloor <= cursor &&
    floorChanges.length === 0 &&
    incoming.length === 0 &&
    !summaryToAppend &&
    !reasonChanged &&
    !scoreChanged
  ) {
    await saveSetting(ctx, `formal_scored_floor:${args.bbsId}`, String(maxFloor));
    await saveSetting(ctx, `formal_scored_at:${args.bbsId}`, String(Date.now()));
    await deleteSetting(ctx, `annotate_requested:${args.bbsId}`);
    queueCardFloorTranslation(ctx, args.bbsId);
    return { ok: true, saved: false };
  }
  // 逐楼短评各记一条 annotation 行、挂各自楼下，批总结随后
  // 记一条挂该批最后一楼下，两层并存，不进聊天框；原评注留
  // 在它那楼下不删。卡片评注（threads.annotation）认批总结，
  // 没写总结才认这一批得分最高那楼的短评（同分取靠后那
  // 楼），点卡片评注落到那条；这一批两层都没写（无价值）卡
  // 片评注不动——首评无价值就一直空着，增量无价值留旧版。
  const incomingScore = new Map(
    (args.floorScores ?? []).map((f) => [f.number, f.score] as const),
  );
  let cardAnnotation: string | null = null;
  let cardScore = -Infinity;
  for (const fa of incoming) {
    await db.insert(schema.discussions).values({
      threadBbsId: args.bbsId,
      author: "muse",
      kind: "annotation",
      body: fa.body,
      annotationFloor: fa.number > 0 ? fa.number : null,
      annotationSummary: 0,
      createdAt: new Date(),
    });
    const floorScore = incomingScore.get(fa.number) ?? cachedScore.get(fa.number) ?? 0;
    if (floorScore >= cardScore) {
      cardScore = floorScore;
      cardAnnotation = fa.body;
    }
  }
  if (summaryToAppend) {
    // 批跨度认批总结：跨两楼以上才标 1（界面画收束淡线）；
    // 单楼一批的 summary 是那一楼的评注，标 0 与逐楼短评同款。
    const batchSpan = maxFloor - (args.evaluatedFromFloor ?? cursor);
    await db.insert(schema.discussions).values({
      threadBbsId: args.bbsId,
      author: "muse",
      kind: "annotation",
      body: summaryToAppend,
      annotationFloor: maxFloor,
      annotationSummary: batchSpan >= 2 ? 1 : 0,
      createdAt: new Date(),
    });
    cardAnnotation = summaryToAppend;
  }
  await db
    .update(schema.threads)
    .set({
      ...(cardAnnotation !== null && cardAnnotation !== thread.annotation
        ? { annotation: cardAnnotation, annotationEn: null, annotationJa: null }
        : {}),
      formalScored: 1,
      reason: args.reason || thread.reason,
      score: args.score ?? thread.score,
      scoredAt: new Date(),
    })
    .where(eq(schema.threads.bbsId, args.bbsId));
  await saveFloorScores();
  await saveSetting(ctx, `formal_scored_floor:${args.bbsId}`, String(maxFloor));
  await saveSetting(ctx, `formal_scored_at:${args.bbsId}`, String(Date.now()));
  await deleteSetting(ctx, `annotate_requested:${args.bbsId}`);
  // 评注落地一律不推失效：后台评分从巡帖/补活/拉楼多条路
  // 派发，一趟趟落地逐帖推本帖失效，正读这帖（或正停在信息
  // 流、评注搭下一次重取回来）就被一波波惊动重画——他实况
  // 「帖子页面停留久了就一直遇到」的主线之一。评注是后台
  // 慢慢做的东西，不是他正等的：帖子页开着时界面按派发账
  // 慢轮询带回、挂各自楼下不推阅读位置，没开就静默落库、
  // 下次进帖摆在各楼下；分数/理由/每楼分回「推荐」/下拉
  // 整表生效时按正式分重排（仓库 105d248），都不靠这里推。
  queueCardFloorTranslation(ctx, args.bbsId);
  return {
    ok: true,
    saved:
      incoming.length > 0 ||
      Boolean(summaryToAppend) ||
      floorChanges.length > 0 ||
      reasonChanged ||
      scoreChanged ||
      !wasScored,
  };
}

// 正式评分落地后只译推荐卡片要显示的那一楼（2026-12-29 他
// 定，手动点译的唯一例外）：评分把外文帖纳入推荐流，卡片就
// 直接摆译文，不等他点「翻译」；进帖其余楼照旧点哪楼译哪
// 楼。译的是标题+最高分楼（卡片看得见的单元，半译不算译
// 好），走点译同一条 translateFloorRow、按语言落同一份缓存，
// 原文保留可切回。为什么不让评分那趟顺手输出译文：评分摘
// 录每楼截了开头（scoringDigest），长楼/报刊全文模型没看
// 全，译出来是半截，落进缓存还会冒充整楼译文、手动点译都
// 不再重译；最高分楼也得每楼分全落地、与旧楼分合并后才认
// 得准（同分取靠前，与 getFeed 卡片同一口径）。所以评分落
// 地后服务端认准那一楼、只译它一楼——多一趟小推理，只花在
// 真进推荐流（isFeedWorthy 且没收藏/不是自己的帖）的外文
// 卡上，同语言/已译缓存直接跳过。脱钩跑、不推失效：译好静
// 默落库，下次回「推荐」/下拉整表生效时卡片换译文；译失
// 败什么都不留，卡片照旧停原文摆「翻译」钮手动点。增量重
// 评最高分楼换人时新那楼同样补译，旧楼译文缓存留着不删。
const cardTranslationInFlight = new Set<number>();

function queueCardFloorTranslation(ctx: Ctx, bbsId: number): void {
  if (cardTranslationInFlight.has(bbsId)) return;
  cardTranslationInFlight.add(bbsId);
  void translateCardFloorAfterScoring(ctx, bbsId)
    .catch(() => {})
    .finally(() => cardTranslationInFlight.delete(bbsId));
}

async function translateCardFloorAfterScoring(
  ctx: Ctx,
  bbsId: number,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const [thread] = await db
    .select()
    .from(schema.threads)
    .where(eq(schema.threads.bbsId, bbsId));
  if (
    !thread ||
    thread.dismissed ||
    thread.pinned ||
    thread.favorited === 1 ||
    isOwnThread(thread) ||
    !formallyScored(thread)
  ) {
    return;
  }
  // 进不进推荐流认 getFeed 同一道门：正式分够格，或聊过/有
  // 未读引用留着的；低分沉底的外文帖不花这趟翻译。
  const [discussed] = await db
    .select({ id: schema.discussions.id })
    .from(schema.discussions)
    .where(
      and(
        eq(schema.discussions.threadBbsId, bbsId),
        ne(schema.discussions.kind, "action"),
        ne(schema.discussions.kind, "annotation"),
      ),
    )
    .limit(1);
  const [unread] = await db
    .select({ bbsId: schema.notifications.bbsId })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.threadBbsId, bbsId),
        eq(schema.notifications.readLocal, 0),
      ),
    )
    .limit(1);
  if (
    !isFeedWorthy(thread, Boolean(discussed || unread), await loadProfile(ctx))
  ) {
    return;
  }
  const scored = await db
    .select()
    .from(schema.posts)
    .where(
      and(
        eq(schema.posts.threadBbsId, bbsId),
        isNotNull(schema.posts.score),
      ),
    )
    .orderBy(asc(schema.posts.number));
  let best: (typeof scored)[number] | null = null;
  for (const post of scored) {
    if (!post.body || post.score === null) continue;
    if (!best || post.score > (best.score ?? -Infinity)) best = post;
  }
  if (!best) return;
  const lang = await uiLang(ctx);
  const titleNeeds =
    !translatedTitle(thread, lang) &&
    textNeedsTranslation(thread.title, "", lang);
  // 主楼是卡片楼时正文认 excerpt 缓存（toCard 同口径）：标
  // 题/摘录任一没译好都要译；别的楼只认那楼自己的缓存。
  const floorNeeds =
    best.number === 1
      ? threadNeedsTranslation(thread, lang)
      : floorNeedsTranslation(best.body, floorCachedOf(best, lang), lang);
  if (!titleNeeds && !floorNeeds) return;
  await translateFloorRow(ctx, thread, best.number, { includeTitle: true });
}

// 整批正式评的返回形状：一批至多六篇一次调用、一次返回全部
// （他 2026-12-28 定），一帖一条、内含批总结 summary 与逐楼
// 短评 floorAnnotations（2026-12-29 他定规范化两层并存：有
// 价值的楼才有短评条目，整批无价值总结空串、短评空数组，
// 理由/分数照常），服务端校验后拆分记录到各楼下、总结挂该
// 批最后一楼下一次落库，不逐篇评完存一帖再评下一篇。
// 分数口径与 saveAnnotation 一致（0-100），落库前服务端再钳
// 一遍、只认这一批派出的帖号。backgroundRequest 是双系统慢
// 系统的口（2026-12-29 他定）：标准提到常驻材料之外的背景、
// 不取定不了分时，她这一趟不打分（items 空数组）、给段名/
// 关键词，服务端取回原文再发一趟定分；直接评完给 null。
const annotateBatchResultSchema = z.object({
  backgroundRequest: z
    .object({
      sections: z.array(z.string()),
      query: z.string(),
    })
    .nullable(),
  items: z.array(
    z.object({
      bbsId: z.number(),
      summary: z.string(),
      floorAnnotations: z.array(
        z.object({ number: z.number(), body: z.string() }),
      ),
      reason: z.string(),
      score: z.number(),
      floorScores: z.array(
        z.object({ number: z.number(), score: z.number() }),
      ),
    }),
  ),
});

// 跑一整批正式评：画像、近况提要、共识、评分标准、背景目录
// 与评法只带一份（annotateBatchPrompt），一次 inference 调用
// 返回全部篇（双系统取背景时多一趟，见下），逐条走
// saveAnnotationCore 一次落完（守卫、逐楼拆分、静默落地同一
// 套）。整批
// 调用失败或返回缺篇：已落的账已清、不重复；没落的把去重账
// 回拨到「再过一个 pending 窗口可补派」——下趟巡帖/补活自然
// 再挑中（评注没落地、游标没推进），又不至于失败后每次打开
// 信息流都立刻重跑一整批。脱钩跑（dispatchScoringBatch 不等
// 它）：调用方多是界面踢一脚或巡帖落地，评注慢慢做不挡任何
// 人；进程没留住这趟也只是缺篇，下趟补派。
async function runScoringBatch(ctx: Ctx, fresh: ThreadRow[]): Promise<void> {
  const wanted = new Set(fresh.map((thread) => thread.bbsId));
  const landed = new Set<number>();
  try {
    const profile = await loadProfile(ctx);
    const items = [];
    // 每篇这一趟评的楼层起点：整串评 0、增量评游标，落地时
    // 按跨度认单楼/批总结（saveAnnotationCore）。
    const evaluatedFrom = new Map<number, number>();
    for (const thread of fresh) {
      const cursor = (await formalScoredFloor(ctx, thread.bbsId)) ?? 0;
      // 增量只认「正式评过且每楼分齐了」：推荐到楼上线前评过的
      // 存量帖没有每楼分，整串重评一趟补齐（逐楼评注/理由/整
      // 串分一并按整串判断），之后的新楼才只评新增楼。正式评
      // 过但整篇无价值没写评注的同样走增量，旧评注为空。
      let incremental = null;
      if (formallyScored(thread) && (await hasFloorScores(ctx, thread.bbsId))) {
        const db = ctx.db<typeof schema>();
        const priorRows = await db
          .select({
            annotationFloor: schema.discussions.annotationFloor,
            body: schema.discussions.body,
          })
          .from(schema.discussions)
          .where(
            and(
              eq(schema.discussions.threadBbsId, thread.bbsId),
              eq(schema.discussions.kind, "annotation"),
            ),
          )
          .orderBy(desc(schema.discussions.id))
          .limit(8);
        incremental = {
          cursor,
          priorAnnotations: priorRows
            .reverse()
            .map((r) =>
              r.annotationFloor
                ? `#${r.annotationFloor} 楼：${r.body.slice(0, 200)}`
                : r.body.slice(0, 200),
            )
            .join("\n"),
          priorReason: thread.reason ?? "",
          priorScore: thread.score,
        };
      }
      items.push({
        bbsId: thread.bbsId,
        title: thread.titleZh ?? thread.title,
        sourceName:
          thread.source.startsWith("search:")
            ? thread.authorName
            : thread.source !== "bbs"
              ? (thread.sourceName ?? thread.board)
              : null,
        sourceUrl: thread.source !== "bbs" ? thread.url : null,
        ch25Forum: thread.source.startsWith("25ch"),
        searchInstruction: await searchInstructionOf(ctx, thread),
        threadDigest: await scoringDigest(ctx, thread.bbsId, incremental ? cursor : 0),
        incremental,
      });
      evaluatedFrom.set(thread.bbsId, incremental ? cursor : 0);
    }
    // 双系统评分（2026-12-29 他定）：常驻画像/近况提要/共识/
    // 背景目录先打，标准照他编辑版（没改过默认口径）；她自判
    // 标准提到常驻没有的背景时这一趟不打分、给
    // backgroundRequest，服务端走取段核心按段取回原文再发一
    // 趟定分。只取一轮：第二趟再要也不取，取不到照实按常驻
    // 打（prompt 明说不编）。items 非空时不认 backgroundRequest
    // ——分已经打了，不为保险多跑一整批。
    const scoringStandard = await loadScoringStandard(ctx);
    const promptArgs = {
      items,
      profile: profile.length
        ? profile.map((item) => `- [${item.kind} w${item.weight}] ${item.text}`).join("\n")
        : "（还没有画像）",
      recentBrief: await loadRecentBrief(ctx),
      consensus: await distilledConsensusText(ctx),
      scoringStandard: scoringStandard.text,
      backgroundIndex: (await loadChatBackground(ctx)).index,
    };
    let out = await ctx.inference.complete(
      annotateBatchPrompt({ ...promptArgs, fetchedBackground: null }),
      { schema: annotateBatchResultSchema, timeout_secs: 600 },
    );
    const bgRequest = out.backgroundRequest;
    const wantedSections = (bgRequest?.sections ?? [])
      .map((s) => s.trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 8);
    const wantedQuery = (bgRequest?.query ?? "").trim().slice(0, 200);
    if (out.items.length === 0 && (wantedSections.length > 0 || wantedQuery)) {
      const fetched = await fetchBackgroundSections(ctx, {
        sections: wantedSections,
        query: wantedQuery || undefined,
        maxChars: 9000,
      });
      const fetchedText = [
        ...fetched.sections.map((s) => `## ${s.title}\n${s.text}`),
        ...fetched.chatMatches.map(
          (m) => `旧聊（${m.where}，${m.who}）：${m.body}`,
        ),
        ...(fetched.note ? [`（${fetched.note}）`] : []),
      ].join("\n\n");
      out = await ctx.inference.complete(
        annotateBatchPrompt({ ...promptArgs, fetchedBackground: fetchedText }),
        { schema: annotateBatchResultSchema, timeout_secs: 600 },
      );
    }
    const clampScore = (n: number) =>
      Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : undefined;
    for (const item of out.items) {
      const bbsId = Math.trunc(item.bbsId);
      if (!wanted.has(bbsId) || landed.has(bbsId)) continue;
      // 整批无价值 summary 空串、floorAnnotations 空数组也照
      // 常落地：打分、推进游标、记正式评过，不因为没评注就当
      // 缺篇反复补派。
      await saveAnnotationCore(ctx, {
        bbsId,
        summary: item.summary.trim().slice(0, 800) || undefined,
        floorAnnotations: item.floorAnnotations
          .slice(0, 200)
          .map((fa) => ({
            number: Math.trunc(fa.number),
            body: fa.body.trim().slice(0, 500),
          }))
          .filter((fa) => fa.number >= 1 && fa.body),
        reason: item.reason.trim().slice(0, 300) || undefined,
        score: clampScore(item.score),
        floorScores: item.floorScores
          .slice(0, 1000)
          .map((f) => ({ number: Math.trunc(f.number), score: clampScore(f.score) ?? 0 }))
          .filter((f) => f.number >= 1),
        evaluatedFromFloor: evaluatedFrom.get(bbsId),
      });
      landed.add(bbsId);
    }
  } catch {
    // 整批失败走下面的缺篇兜底，不把错误抛给踢这一脚的人。
  }
  const retryAt = String(Date.now() - (ANNOTATE_DEDUPE_MS - ANNOTATE_PENDING_MS));
  for (const thread of fresh) {
    if (landed.has(thread.bbsId)) continue;
    await saveSetting(ctx, `annotate_requested:${thread.bbsId}`, retryAt).catch(
      () => {},
    );
  }
}

// 一批并一趟派正式评：至多 SCORING_BATCH_MAX 篇合并一次调用
// （runScoringBatch），去重账仍逐帖记——派发前逐帖查 30 分钟
// 窗口、窗口内的不进这一批；记账后脱钩跑、立即返回派出的
// 帖号，pending 口径不变（界面慢轮询等评注挂到楼下）。
async function dispatchScoringBatch(
  ctx: Ctx,
  threads: ThreadRow[],
): Promise<number[]> {
  const fresh: ThreadRow[] = [];
  // 最后一道门：自己发的帖永不进评注批（候选与点开兜底已先跳过，
  // 这里兜住任何新入口），且不占批内名额。
  for (const thread of threads
    .filter((t) => !isOwnThread(t))
    .slice(0, SCORING_BATCH_MAX)) {
    const requestedAt =
      Number((await loadSetting(ctx, `annotate_requested:${thread.bbsId}`)) ?? 0) || 0;
    if (requestedAt && Date.now() - requestedAt < ANNOTATE_DEDUPE_MS) continue;
    fresh.push(thread);
  }
  if (!fresh.length) return [];
  const now = String(Date.now());
  for (const thread of fresh) {
    await saveSetting(ctx, `annotate_requested:${thread.bbsId}`, now);
  }
  void runScoringBatch(ctx, fresh).catch(() => {});
  return fresh.map((thread) => thread.bbsId);
}

// 单篇派发（点开帖子兜底 maybeAnnotate）：同一条批派发路，
// 这一批只有一篇。
async function dispatchScoring(ctx: Ctx, thread: ThreadRow): Promise<boolean> {
  return (await dispatchScoringBatch(ctx, [thread])).length > 0;
}

// 楼层刚落地的帖里挑该进第二/三段的派评分：缓存楼数齐了总楼数
// 才算完整；没评过→正式评，评过且新楼攒够一批→增量重评，
// 评过但没有每楼分（推荐到楼上线前的存量）→整串重评补每楼分。
async function dispatchScoringCandidates(ctx: Ctx, bbsIds: number[]): Promise<void> {
  const ids = [...new Set(bbsIds)].filter((id) => id > 0);
  if (!ids.length) return;
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.threads)
    .where(inArray(schema.threads.bbsId, ids));
  const cached = await db
    .select({
      threadBbsId: schema.posts.threadBbsId,
      number: schema.posts.number,
      score: schema.posts.score,
    })
    .from(schema.posts)
    .where(inArray(schema.posts.threadBbsId, ids));
  const byThread = new Map<number, { count: number; maxFloor: number; scored: number }>();
  for (const p of cached) {
    const entry = byThread.get(p.threadBbsId) ?? { count: 0, maxFloor: 0, scored: 0 };
    entry.count += 1;
    entry.maxFloor = Math.max(entry.maxFloor, p.number);
    if (p.score !== null) entry.scored += 1;
    byThread.set(p.threadBbsId, entry);
  }
  const candidates: ThreadRow[] = [];
  for (const row of rows) {
    // 自己发的帖不进评注候选（正式/增量都跳过），粗评照常、推荐流不进。
    if (row.dismissed || row.pinned || !row.postsCount || isOwnThread(row)) continue;
    const entry = byThread.get(row.bbsId);
    if (!entry) continue;
    // 25ch 只拉主楼+最新 50 楼：最后一楼在缓存就算齐，
    // 不等中间楼层（本来就不拉）。其余来源仍要楼数齐。
    const complete = row.source.startsWith("25ch")
      ? entry.maxFloor >= row.postsCount && entry.count >= 1
      : entry.count >= row.postsCount;
    if (!complete) continue;
    if (!formallyScored(row)) {
      candidates.push(row);
    } else {
      const cursor = await formalScoredFloor(ctx, row.bbsId);
      if (cursor === null) {
        // 三段评分上线前评过的存量帖没有游标：记到当前最高楼，
        // 之后的新楼才增量重评。以前这里按游标 0 算，巡帖每趟
        // 把存量帖整批重评、逐帖失效，停留页面一趟趟被惊动。
        await saveSetting(
          ctx,
          `formal_scored_floor:${row.bbsId}`,
          String(entry.maxFloor),
        );
        if (entry.scored === 0) candidates.push(row);
      } else if (entry.scored === 0) {
        // 补每楼分的整串重评不攒楼，照常派。
        candidates.push(row);
      } else if (
        entry.maxFloor > cursor &&
        (await incrementalAnnotationDue(ctx, row, cursor, entry.maxFloor))
      ) {
        candidates.push(row);
      }
      // 新楼没攒够的普通帖这趟不派：游标不动，下趟巡帖/补活
      // 再看，攒满一批逐楼评注。
    }
  }
  candidates.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  await dispatchScoringBatch(ctx, candidates);
}

// 他点进帖子时的兜底：楼层已齐但还没正式评（或评过之后新楼攒够一批、
// 或评过但没有每楼分要补）就派，pending 供帖子页开着时轮询带回
// 逐楼评注挂各自楼下；楼层没齐不派——拉楼落地时 dispatchScoringCandidates
// 会派。只认主人打开时派，访客和 agent 任务调 getThread 不触发。
// getThread 只读这个状态、不派发（仓库 3b9b68d 先显示后台慢慢
// 做）：以前读帖轮询里 await 派发评分任务，查新楼落地那一轮
// 轮询要等派发完才回，新楼明明到了却晚一拍显示。现在 needed
// 报给界面，界面显示完帖子再单独调 requestAnnotation 派发。
async function annotationState(
  ctx: Ctx,
  thread: ThreadRow,
): Promise<{ pending: boolean; needed: boolean }> {
  // 自己发的帖不派评注：不报 needed、也不报 pending，界面不轮询
  // 等一条不会来的评注（改规矩前已派出的落地照常显示）。
  if (isOwnThread(thread)) return { pending: false, needed: false };
  const requestedAt =
    Number((await loadSetting(ctx, `annotate_requested:${thread.bbsId}`)) ?? 0) || 0;
  const age = requestedAt ? Date.now() - requestedAt : Infinity;
  if (age < ANNOTATE_PENDING_MS) return { pending: true, needed: false };
  if (
    age < ANNOTATE_DEDUPE_MS ||
    !isOwnerCall(ctx) ||
    thread.dismissed ||
    thread.pinned ||
    !thread.postsCount ||
    thread.postsSyncedCount < thread.postsCount
  ) {
    return { pending: false, needed: false };
  }
  if (!formallyScored(thread)) return { pending: false, needed: true };
  const cursor = await formalScoredFloor(ctx, thread.bbsId);
  if (cursor === null || thread.postsCount <= cursor) {
    return { pending: false, needed: false };
  }
  // 补每楼分的整串重评不攒楼；增量评注没攒够不报 needed，
  // 界面不派、不轮询等一条不会来的评注。
  return {
    pending: false,
    needed:
      !(await hasFloorScores(ctx, thread.bbsId)) ||
      (await incrementalAnnotationDue(ctx, thread, cursor, thread.postsCount)),
  };
}

// 后台补活：只派正式评（一批至多六篇合并一次调用整批返回）。同步落地
// 后踢一脚不等它（界面另调 backgroundCatchUp 动作兜底，进程
// 没留住这趟也不丢——下次打开/巡帖还会补）。翻译不自动做
// （他 2026-12-28 定）：没译的停原文摆翻译钮，点哪楼译哪楼，
// 补活不扫翻译积压；唯一例外是正式评落地后只译推荐卡片
// 显示的那一楼（queueCardFloorTranslation）。评注慢慢做，不
// 挡任何人看新楼。
async function backgroundCatchUp(
  ctx: Ctx,
  threadIds: number[],
): Promise<void> {
  // 先修存量 base64，免得把乱码当正文评/显示。
  await repairBbsBase64(ctx);
  const db = ctx.db<typeof schema>();
  const ids = threadIds.length
    ? threadIds
    : (await db
        .select({ bbsId: schema.threads.bbsId })
        .from(schema.threads)
        .orderBy(desc(schema.threads.lastPostTs))
        .limit(60)
      ).map((r) => r.bbsId);
  await dispatchScoringCandidates(ctx, ids).catch(() => {});
}

async function maybeAnnotate(ctx: Ctx, thread: ThreadRow): Promise<boolean> {
  if (!isOwnerCall(ctx) || thread.dismissed || thread.pinned || isOwnThread(thread))
    return false;
  const key = `annotate_requested:${thread.bbsId}`;
  const requestedAt = Number((await loadSetting(ctx, key)) ?? 0) || 0;
  if (requestedAt) {
    const age = Date.now() - requestedAt;
    if (age < ANNOTATE_PENDING_MS) return true;
    if (age < ANNOTATE_DEDUPE_MS) return false;
  }
  if (!thread.postsCount || thread.postsSyncedCount < thread.postsCount) return false;
  if (formallyScored(thread)) {
    const cursor = await formalScoredFloor(ctx, thread.bbsId);
    if (cursor === null) {
      // 三段评分上线前评过的帖没有游标：记到当前楼数，之后的新楼
      // 才增量重评，不在点开时把存量帖整批重评一遍。每楼分没有的
      // 仍派一趟整串补齐（推荐卡片要挑最高分楼），补过就不再派。
      await saveSetting(ctx, `formal_scored_floor:${thread.bbsId}`, String(thread.postsCount));
      if (await hasFloorScores(ctx, thread.bbsId)) return false;
    } else if (await hasFloorScores(ctx, thread.bbsId)) {
      // 增量段认攒楼门：新楼没攒够点开也不派，攒满一批再逐
      // 楼评注；收藏/聊过/未读引用/回过楼新回复在门里放行。
      if (
        thread.postsCount <= cursor ||
        !(await incrementalAnnotationDue(ctx, thread, cursor, thread.postsCount))
      ) {
        return false;
      }
    }
    // 没有每楼分走整串重评补齐，不攒楼。
  }
  return dispatchScoring(ctx, thread);
}

/** 已进记忆的共识正文，限量、摘要式带入巡帖/讨论上下文（仓库 consensusContextText）。 */
async function distilledConsensusText(ctx: Ctx, limit = 8): Promise<string> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.consensus)
    .where(eq(schema.consensus.status, "distilled"))
    .orderBy(desc(schema.consensus.distilledAt))
    .limit(limit);
  return rows
    .filter((r) => r.body)
    .map((r) => `- ${(r.body ?? "").slice(0, 300)}`)
    .join("\n");
}

// 引用/回复通知卡（「通知」页签）：yourPostNumber 是被引的那
// 楼号。quotes/unreadQuotes 字段保留为空，兼容旧客户端形状。
const notificationCardSchema = z.object({
  bbsId: z.number(),
  kind: z.string(),
  threadBbsId: z.number(),
  threadTitle: z.string(),
  boardName: z.string(),
  postNumber: z.number(),
  yourPostNumber: z.number().nullable(),
  name: z.string(),
  body: z.string(),
  timeTs: z.number(),
  readLocal: z.boolean(),
});


// 双系统慢系统取段核心（只读）：按段名取背景原文、或按关键词
// 搜背景段落与跨帖旧聊，总量封顶。聊天经 getBackgroundSections
// 动作调（带延迟埋点），正式评分标准提到常驻外背景时服务端
// 直接调同一核心取回再定分——两处取法一致，不各写一份。
// 取不到照实返回空与说明，不编造。
async function fetchBackgroundSections(
  ctx: Ctx,
  args: { sections?: string[]; query?: string; maxChars: number },
  timingArg?: ReturnType<typeof chatTimingCollector>,
): Promise<{
  index: string;
  sections: { title: string; text: string; truncated: boolean }[];
  chatMatches: { where: string; who: string; body: string; createdAt: number }[];
  note: string;
}> {
  const timing = timingArg ?? chatTimingCollector();
  const { index, allSections } = await timing.timed(
    "bg_load",
    async () => {
      const loaded = await loadBackgroundText(ctx);
      const derived = loaded.trim()
        ? deriveBackgroundCoreIndex(loaded)
        : { index: "" };
      return {
        text: loaded,
        index: derived.index,
        allSections: parseBackgroundSections(loaded),
      };
    },
    (v) => ({ chars: v.text.length, meta: { sectionCount: v.allSections.length } }),
  );
  const query = (args.query ?? "").trim();
  const terms = [
    ...new Set(
      query
        .split(/[\s,，。；;、/|]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ];
  if (query && terms.length === 0) terms.push(query);
  const wanted = (args.sections ?? []).map((s) => s.toLowerCase());
  const excerptAroundHits = (body: string): string => {
    if (body.length <= 2500) return body;
    const windows: string[] = [];
    const lower = body.toLowerCase();
    for (const term of terms) {
      let from = 0;
      for (let hits = 0; hits < 2 && windows.length < 3; hits++) {
        const at = lower.indexOf(term.toLowerCase(), from);
        if (at < 0) break;
        windows.push(
          body.slice(Math.max(0, at - 500), Math.min(body.length, at + term.length + 700)),
        );
        from = at + term.length;
      }
      if (windows.length >= 3) break;
    }
    return windows.length ? windows.join("\n…\n") : body.slice(0, 2500);
  };
  const sectionsStart = performance.now();
  const sectionsAt = Date.now();
  const picked: { title: string; text: string; truncated: boolean }[] = [];
  let budget = args.maxChars;
  for (const section of allSections) {
    const titleLower = section.title.toLowerCase();
    const named = wanted.some(
      (w) => titleLower.includes(w) || w.includes(titleLower),
    );
    const hit =
      terms.length > 0 &&
      terms.some(
        (t) =>
          titleLower.includes(t.toLowerCase()) ||
          section.body.toLowerCase().includes(t.toLowerCase()),
      );
    if (!named && !hit) continue;
    if (budget <= 0) break;
    const raw = named ? section.body : excerptAroundHits(section.body);
    const cap = Math.min(named ? 7000 : 3600, budget);
    const cut = raw.length > cap;
    picked.push({
      title: section.title,
      text: raw.slice(0, cap),
      truncated: cut,
    });
    budget -= Math.min(raw.length, cap);
  }
  timing.events.push({
    stage: "bg_sections",
    atMs: sectionsAt,
    durMs: performance.now() - sectionsStart,
    chars: picked.reduce((sum, s) => sum + s.text.length, 0),
    meta: {
      pickedCount: picked.length,
      truncatedCount: picked.filter((s) => s.truncated).length,
    },
  });
  const chatSearchStart = performance.now();
  const chatSearchAt = Date.now();
  // 跨帖旧聊检索：常驻只带最近 16 条，更旧的按关键词找回来，
  // 每条带出处，提起时她知道是哪帖聊的。
  const chatMatches: {
    where: string;
    who: string;
    body: string;
    createdAt: number;
  }[] = [];
  if (terms.length > 0) {
    const db = ctx.db<typeof schema>();
    const patterns = terms
      .map((t) => t.replace(/[%_\\]/g, ""))
      .filter(Boolean)
      .map((t) => `%${t}%`);
    if (patterns.length) {
      const rows = await db
        .select()
        .from(schema.discussions)
        .where(
          and(
            or(
              eq(schema.discussions.kind, "chat"),
              eq(schema.discussions.kind, "draft"),
            ),
            or(
              ...patterns.map(
                (p) => sql`${schema.discussions.body} LIKE ${p}`,
              ),
            ),
          ),
        )
        .orderBy(desc(schema.discussions.createdAt), desc(schema.discussions.id))
        .limit(60);
      const scored = rows
        .map((r) => ({
          row: r,
          hits: terms.filter((t) =>
            r.body.toLowerCase().includes(t.toLowerCase()),
          ).length,
        }))
        .sort(
          (a, b) =>
            b.hits - a.hits || b.row.createdAt.getTime() - a.row.createdAt.getTime(),
        )
        .slice(0, 12)
        .sort((a, b) => a.row.createdAt.getTime() - b.row.createdAt.getTime());
      const threadIds = [
        ...new Set(scored.map((s) => s.row.threadBbsId).filter((id) => id > 0)),
      ];
      const titles = new Map<number, string>();
      if (threadIds.length) {
        const threadRows = await db
          .select({ bbsId: schema.threads.bbsId, title: schema.threads.title })
          .from(schema.threads)
          .where(inArray(schema.threads.bbsId, threadIds));
        for (const t of threadRows) titles.set(t.bbsId, t.title);
      }
      const consensusStatesByThread = await consensusHintStates(ctx, [
        ...new Set(scored.map((s) => s.row.threadBbsId)),
      ]);
      for (const { row } of scored) {
        const title = titles.get(row.threadBbsId);
        const lower = row.body.toLowerCase();
        const at = Math.min(
          ...terms
            .map((t) => lower.indexOf(t.toLowerCase()))
            .filter((i) => i >= 0),
        );
        const start = Number.isFinite(at) ? Math.max(0, at - 120) : 0;
        // 草稿命中带状态与已发楼号、共识提议命中带确认结果
        // （已点头/已不用）：旧聊被挤出常驻历史后靠这里找回，
        // 不能只剩正文、看不出发没发、确认过没有。
        const tag =
          row.kind === "draft"
            ? row.draftTitle
              ? `（新帖草稿《${row.draftTitle}》· ${draftStatusLabel(row)}）`
              : `（草稿 · ${draftStatusLabel(row)}）`
            : row.author === "muse"
              ? consensusProposalTag(
                  row.body,
                  consensusStatesByThread.get(row.threadBbsId),
                )
              : "";
        chatMatches.push({
          where:
            row.threadBbsId === 0
              ? "信息流随处聊"
              : `帖子 ${row.threadBbsId}${title ? `《${title}》` : ""}`,
          who: `${row.author === "user" ? deployment.userName : deployment.museName}${tag}`,
          body: row.body.slice(start, start + 420),
          createdAt: row.createdAt.getTime(),
        });
      }
    }
  }
  const note =
    picked.length === 0 && chatMatches.length === 0
      ? wanted.length || query
        ? "背景与旧聊里没找到对上的段落或记录——照实说没找到，别凭印象编；可换关键词再取一次，或按索引段名整段取。"
        : "只回了目录索引；按段名取原文，或带关键词搜背景与旧聊。"
      : picked.some((s) => s.truncated)
        ? "有段落被预算截断（truncated），不够就带更具体的关键词再取一次。"
        : "";
  timing.events.push({
    stage: "bg_chat_search",
    atMs: chatSearchAt,
    durMs: performance.now() - chatSearchStart,
    chars: chatMatches.reduce((sum, m) => sum + m.body.length, 0),
    meta: { matchCount: chatMatches.length },
  });
  return { index, sections: picked, chatMatches, note };
}

// 决策门（2026-12-30，他定 MuseDesk 同样加，陪聊空间已真机
// 验证；判定/核验提示在 prompts.ts）：双系统聊天的第二道触
// 发。快段末条气泡落下后，若快系统没有自判调取（本轮没有先
// 发 moreComing 气泡再补条），服务端用同一个 LLM 独立判断这
// 段已出口的话是否含历史断言；含则唤起现有慢系统——同一套
// getBackgroundSections 调取与补条通路，决策门只新增触发判
// 断这一格。两道触发取并集：自判唤起 ∪ 决策门唤起。
// 快段照常先落：落下即本轮界面完成，判定与核验是后台事，不
// 占思考态、不锁输入（被判气泡 gatePending=1，界面静默轮询
// 等可能的补条，补条到了自然追加，核对无误全程无感）；判无
// 断言或判定失败就清掉，行为退回自判版，不阻塞不报错。用户
// 在核验完成前在同一串发了新一轮，过期决策门作废（outcome
// 记 expired、断言要点留痕），补条迟到直接丢弃、不串到新一
// 轮后面。自判补条的等待（moreComing）保持思考态不变，只有
// 决策门这条后台线不显示。补条本身带 gateSupplement 标记不
// 再过门，防递归；拟稿/共识提议等结构化产出不过门；同一气
// 泡重试按判定记录去重。判定与核验结果记 gate_checks 表，
// 供日后统计触发率/误触发/漏判，界面不显示。
type GateOutcome =
  | "pending"
  | "none"
  | "supplemented"
  | "confirmed"
  | "notFound"
  | "failed"
  | "expired"
  | "selfVerified";

async function recordGateCheck(
  ctx: Ctx,
  check: {
    bbsId: number;
    turnId: string;
    seq: number;
    trigger: "self" | "gate" | "none" | "error";
    assertions: string[];
    strictness?: string;
    judgedMs?: number;
    outcome: GateOutcome;
    supplementSeq?: number;
    supplementKind?: "corrected" | "detail" | "notFound";
  },
) {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const values = {
    threadBbsId: check.bbsId,
    turnId: check.turnId,
    seq: check.seq,
    trigger: check.trigger,
    assertions: JSON.stringify(check.assertions),
    strictness: check.strictness ?? null,
    judgedMs: check.judgedMs ?? null,
    outcome: check.outcome,
    supplementSeq: check.supplementSeq ?? null,
    supplementKind: check.supplementKind ?? null,
    createdAt: now,
    outcomeAt: check.outcome === "pending" ? null : now,
  };
  await db
    .insert(schema.gateChecks)
    .values(values)
    .onConflictDoUpdate({
      target: [
        schema.gateChecks.threadBbsId,
        schema.gateChecks.turnId,
        schema.gateChecks.seq,
      ],
      set: {
        trigger: values.trigger,
        assertions: values.assertions,
        strictness: values.strictness,
        judgedMs: values.judgedMs,
        outcome: values.outcome,
        supplementSeq: values.supplementSeq,
        supplementKind: values.supplementKind,
        outcomeAt: values.outcomeAt,
      },
    });
}

/** 更新某笔判定的核验结果；已作废（expired）的记录不被迟到
 * 的核验收尾复活。返回是否真更新了。 */
async function updateGateOutcome(
  ctx: Ctx,
  args: {
    bbsId: number;
    turnId: string;
    seq: number;
    outcome: GateOutcome;
    supplementSeq?: number;
    supplementKind?: "corrected" | "detail" | "notFound";
  },
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const [existing] = await db
    .select({ outcome: schema.gateChecks.outcome })
    .from(schema.gateChecks)
    .where(
      and(
        eq(schema.gateChecks.threadBbsId, args.bbsId),
        eq(schema.gateChecks.turnId, args.turnId),
        eq(schema.gateChecks.seq, args.seq),
      ),
    );
  if (!existing) return false;
  if (existing.outcome === "expired" && args.outcome !== "expired") return false;
  await db
    .update(schema.gateChecks)
    .set({
      outcome: args.outcome,
      ...(args.supplementSeq !== undefined
        ? { supplementSeq: args.supplementSeq }
        : {}),
      ...(args.supplementKind !== undefined
        ? { supplementKind: args.supplementKind }
        : {}),
      outcomeAt: new Date(),
    })
    .where(
      and(
        eq(schema.gateChecks.threadBbsId, args.bbsId),
        eq(schema.gateChecks.turnId, args.turnId),
        eq(schema.gateChecks.seq, args.seq),
      ),
    );
  return true;
}

/** 清掉被判气泡的 gatePending（判定/核验收尾，界面停静默轮询）。 */
async function clearGatePending(
  ctx: Ctx,
  bbsId: number,
  turnId: string,
  seq: number,
) {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.discussions)
    .set({ gatePending: 0 })
    .where(
      and(
        eq(schema.discussions.threadBbsId, bbsId),
        eq(schema.discussions.turnId, turnId),
        eq(schema.discussions.turnSeq, seq),
      ),
    );
}

/** turnId 是他的发言行 id（t<id>）；认不出返回 null。 */
function gateTurnUserRowId(turnId: string): number | null {
  const m = /^t(\d+)$/.exec(turnId);
  return m ? Number(m[1]) : null;
}

/**
 * 这处决策门是否已被新对话 supersede：同一串里他已发更新的
 * 一轮，或同轮已有更新的正式气泡（合并派发的响应）。作废的
 * 兜底检查——postDiscussion 已主动 expire，这里挡判定/核验
 * 与新一轮并发的竞态。
 */
async function gateSuperseded(
  ctx: Ctx,
  bbsId: number,
  turnId: string,
  seq: number,
): Promise<boolean> {
  const db = ctx.db<typeof schema>();
  const userRowId = gateTurnUserRowId(turnId);
  if (userRowId !== null) {
    const [newer] = await db
      .select({ id: schema.discussions.id })
      .from(schema.discussions)
      .where(
        and(
          eq(schema.discussions.threadBbsId, bbsId),
          eq(schema.discussions.author, "user"),
          eq(schema.discussions.kind, "chat"),
          gt(schema.discussions.id, userRowId),
        ),
      )
      .limit(1);
    if (newer) return true;
  }
  const bubbles = await db
    .select({
      turnSeq: schema.discussions.turnSeq,
      gateSupplement: schema.discussions.gateSupplement,
    })
    .from(schema.discussions)
    .where(
      and(
        eq(schema.discussions.threadBbsId, bbsId),
        eq(schema.discussions.turnId, turnId),
        eq(schema.discussions.kind, "chat"),
      ),
    );
  return bubbles.some(
    (b) => (b.turnSeq ?? 0) > seq && b.gateSupplement !== 1,
  );
}

/**
 * 他在同一串发了新一轮：此前在途的决策门判定/核验一律作
 * 废，补条不得串到新一轮后面冒充新回复。判定还没落记录
 * （判定调用在飞）的，gateSuperseded 在判定回来时兜底记
 * expired；这里先清 gatePending 让界面停静默轮询。
 */
async function expirePendingGateChecks(ctx: Ctx, bbsId: number) {
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.gateChecks)
    .set({ outcome: "expired", outcomeAt: new Date() })
    .where(
      and(
        eq(schema.gateChecks.threadBbsId, bbsId),
        eq(schema.gateChecks.outcome, "pending"),
      ),
    );
  await db
    .update(schema.discussions)
    .set({ gatePending: 0 })
    .where(
      and(
        eq(schema.discussions.threadBbsId, bbsId),
        eq(schema.discussions.gatePending, 1),
      ),
    );
}

const gateJudgmentSchema = z.object({
  hasHistoricalAssertion: z.boolean(),
  assertions: z.array(z.string().trim().min(1).max(300)).max(6),
});

/**
 * 跑决策门判定：快段气泡已落存、gatePending 已置 1。判无断
 * 言/判定失败/已过期/核验没派出去都清 gatePending 静默降
 * 级；判含断言且核验派出去则 gatePending 留着，界面静默轮
 * 询等补条，finishGateCheck 或补条落地时清。返回这一笔的
 * 去向（埋点与回存返回值用，界面不显示）。
 */
async function runDecisionGate(
  ctx: Ctx,
  args: { bbsId: number; turnId: string; seq: number; fastText: string },
): Promise<string> {
  const db = ctx.db<typeof schema>();
  const strictness = gateStrictness();
  const userRowId = gateTurnUserRowId(args.turnId);
  const [userRow] =
    userRowId !== null
      ? await db
          .select({ body: schema.discussions.body })
          .from(schema.discussions)
          .where(eq(schema.discussions.id, userRowId))
      : [];
  const [thread] =
    args.bbsId > 0
      ? await db
          .select({ title: schema.threads.title, titleZh: schema.threads.titleZh })
          .from(schema.threads)
          .where(eq(schema.threads.bbsId, args.bbsId))
      : [];
  const startedAt = Date.now();
  let judgment: z.infer<typeof gateJudgmentSchema>;
  try {
    judgment = await ctx.inference.complete(
      // 判定不注入任何现有信息（核心/索引/记忆/档案/人设都
      // 不带）：只给判定标准、他这轮的话与快段文本，只判有没
      // 有断言、不判真假，免得预判真假把盲区带回来。核验那一
      // 趟才注入核心/索引回原文核。
      gateJudgmentPrompt({
        userText: userRow?.body ?? "",
        fastText: args.fastText,
      }),
      { schema: gateJudgmentSchema, timeout_secs: 20 },
    );
  } catch {
    // 判定失败静默降级回自判版；判定期间已被新一轮作废的记
    // expired 留痕，不改记失败。
    const superseded = await gateSuperseded(
      ctx,
      args.bbsId,
      args.turnId,
      args.seq,
    ).catch(() => false);
    await recordGateCheck(ctx, {
      bbsId: args.bbsId,
      turnId: args.turnId,
      seq: args.seq,
      trigger: superseded ? "gate" : "error",
      assertions: [],
      strictness,
      judgedMs: Date.now() - startedAt,
      outcome: superseded ? "expired" : "failed",
    }).catch(() => {});
    await clearGatePending(ctx, args.bbsId, args.turnId, args.seq).catch(
      () => {},
    );
    return superseded ? "expired" : "error";
  }
  const judgedMs = Date.now() - startedAt;
  const assertions = judgment.assertions.map((a) => a.trim()).filter(Boolean);
  const hasAssertion = judgment.hasHistoricalAssertion || assertions.length > 0;
  if (!hasAssertion) {
    await recordGateCheck(ctx, {
      bbsId: args.bbsId,
      turnId: args.turnId,
      seq: args.seq,
      trigger: "none",
      assertions: [],
      strictness,
      judgedMs,
      outcome: "none",
    }).catch(() => {});
    await clearGatePending(ctx, args.bbsId, args.turnId, args.seq).catch(
      () => {},
    );
    return "none";
  }
  const checkAssertions = assertions.length
    ? assertions
    : [args.fastText.slice(0, 300)];
  // 判定期间他已发新一轮：记 expired、断言要点留痕，不唤起
  // 核验，补条不串轮。
  if (await gateSuperseded(ctx, args.bbsId, args.turnId, args.seq)) {
    await recordGateCheck(ctx, {
      bbsId: args.bbsId,
      turnId: args.turnId,
      seq: args.seq,
      trigger: "gate",
      assertions: checkAssertions,
      strictness,
      judgedMs,
      outcome: "expired",
    }).catch(() => {});
    await clearGatePending(ctx, args.bbsId, args.turnId, args.seq).catch(
      () => {},
    );
    return "expired";
  }
  await recordGateCheck(ctx, {
    bbsId: args.bbsId,
    turnId: args.turnId,
    seq: args.seq,
    trigger: "gate",
    assertions: checkAssertions,
    strictness,
    judgedMs,
    outcome: "pending",
  }).catch(() => {});
  let dispatched = false;
  try {
    const [chatBackground, consensus, digest] = await Promise.all([
      loadChatBackground(ctx),
      distilledConsensusText(ctx, 6),
      args.bbsId > 0
        ? threadDigest(ctx, args.bbsId, 0, 4500)
        : Promise.resolve(""),
    ]);
    const prompt = gateVerificationPrompt({
      bbsId: args.bbsId,
      title: thread?.titleZh ?? thread?.title ?? "",
      turnId: args.turnId,
      seq: args.seq,
      userText: userRow?.body ?? "",
      fastText: args.fastText,
      assertions: checkAssertions,
      threadDigest: digest,
      backgroundCore: chatBackground.core,
      backgroundIndex: chatBackground.index,
      consensus,
    });
    // 拼提示期间他发了新一轮：作废，不唤起核验。
    if (await gateSuperseded(ctx, args.bbsId, args.turnId, args.seq)) {
      await updateGateOutcome(ctx, {
        bbsId: args.bbsId,
        turnId: args.turnId,
        seq: args.seq,
        outcome: "expired",
      }).catch(() => {});
      await clearGatePending(ctx, args.bbsId, args.turnId, args.seq).catch(
        () => {},
      );
      return "expired";
    }
    const result = await ctx.agent.spawnTask(prompt, {
      allowParallel: true,
    });
    dispatched = result.ok;
  } catch {
    dispatched = false;
  }
  if (!dispatched) {
    await updateGateOutcome(ctx, {
      bbsId: args.bbsId,
      turnId: args.turnId,
      seq: args.seq,
      outcome: "failed",
    }).catch(() => {});
    await clearGatePending(ctx, args.bbsId, args.turnId, args.seq).catch(
      () => {},
    );
    return "failed";
  }
  return "gate";
}

export const Actions = {
  getFeed: defineAction({
    description: "返回推荐流：推荐（按Muse打分排序，不收已收藏帖和自己发的帖——那两样在收藏/我的页签看）、最新、收藏、通知、我的五个页签的数据和巡帖状态，各页签一次返回 limit 张/条（缺省 20，底部「加载更多」每点一次加 20、上限 200，hasMore 报该页签还有没有没显示的；未读通知不被截掉）；推荐页卡片显示正式评挑出的最高分楼（正式评给整串打分也给每楼打分，bestFloor 带得分最高那楼的作者/楼号/正文/分数，没正式评为 null 显示主帖，落点通则不变：显示几楼进帖落几楼）；最新页按最后回复排、卡片显示最后一楼（作者/楼号/正文，缓存里真有才带 lastFloor；没有 lastFloor 为 null，卡片明说最后一楼还没拉回来并立即触发拉取，绝不拿主楼冒充）；收藏页一条收藏一张卡：收藏记楼号（缺省 0 楼=整帖，显示主帖落帖子头），收了具体某楼的卡显示那楼（favoriteEntryFloor/favoriteFloor）、进帖落那楼，同一帖可收藏多楼各一张卡；每张卡带 favoriteFloors 已收藏楼号清单，书签按卡片显示的那楼判亮。「通知」与「我的」分开（混在一起不好找）：通知页只放别人引用/回复的通知一条时间倒序流（内容全文不截取），没看过的 readLocal=false 标新引用/新回复，看过只摘标记、位置不变；「我的」只放自己的帖/回复。source 来源筛选管五个页签，通知与「我的」按所在帖子的来源过滤（MuseBBS 与 25ch 发过的各归各的，选报刊为空，未读数仍报总数）。",
    request: z.object({
      tab: z.enum(["foryou", "latest", "favorites", "notifications", "mine"]),
      // 多数据源：缺省全部来源混排，只看某一份时传来源 id。
      source: z.string().max(80).optional(),
      // 加载更多：一次返回多少张/条，缺省一页 20，点一次加一页。
      limit: z.number().int().min(FEED_PAGE_SIZE).max(FEED_LIMIT_MAX).default(FEED_PAGE_SIZE),
    }),
    response: z.object({
      cards: z.array(threadCardSchema),
      notifications: z.array(notificationCardSchema),
      unreadQuotes: z.array(notificationCardSchema),
      myPosts: z.array(
        z.object({
          threadBbsId: z.number(),
          postNumber: z.number(),
          boardName: z.string(),
          threadTitle: z.string(),
          body: z.string(),
          timeTs: z.number(),
          reactions: z.number(),
          threadPostsCount: z.number(),
          hasNewReplies: z.boolean(),
          quotes: z.array(notificationCardSchema),
        }),
      ),
      unreadNotifications: z.number(),
      // 所请求的页签在 limit 之外还有没有没显示的（底部「加载
      // 更多」认它；通知页未读全留，只认被截掉的已读条数）。
      hasMore: z.boolean(),
      language: z.enum(["zh", "en", "ja"]),
      sources: z.array(sourceSchema),
      lastPatrolAt: z.number().nullable(),
      syncing: z.boolean(),
      // MuseBBS forum_stats 口径：postsToday 是今日新楼数（posts_today），
      // threadsToday 才是今日新帖数（threads_today），巡完提示显示后者。
      // 旧存档没有 threadsToday 时为 null，界面不拿新楼数冒充新帖数。
      stats: z
        .object({
          threads: z.number(),
          posts: z.number(),
          postsToday: z.number(),
          threadsToday: z.number().nullable(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      await repairBbsBase64(ctx);
      const db = ctx.db<typeof schema>();
      const limit = args.limit;
      const lang = await uiLang(ctx);
      const status = await patrolStatus(ctx);
      const extras = await cardExtras(ctx);
      const sources = await listSources(ctx);
      const disabledSources = new Set(
        sources.filter((src) => !src.enabled).map((src) => src.id),
      );
      const profile = await loadProfile(ctx);
      const allThreads = await db.select().from(schema.threads);
      const byId = new Map(allThreads.map((t) => [t.bbsId, t]));

      let cards: z.infer<typeof threadCardSchema>[] = [];
      let hasMore = false;
      if (args.tab === "foryou" || args.tab === "latest" || args.tab === "favorites") {
        // 收藏是他亲手存下的：不被「不感兴趣」和置顶过滤挡掉，
        // 按最近有新楼排，存下的帖子又热闹起来先看见。收藏记楼号
        // （仓库 af7ec60）：收藏页一条收藏一张卡，同一帖收了多楼
        // 就多张卡，各显示收藏的那楼；排序仍按帖子最近有新楼，
        // 同帖的几条挨在一起（整帖在前、楼号升序）。
        const favoriteEntriesAll =
          args.tab === "favorites"
            ? (await db.select().from(schema.favorites))
                .filter(
                  (f) =>
                    byId.has(f.threadBbsId) &&
                    // 来源过滤在截断之前：先截一页再过滤，选某份
                    // 时会被别的来源的收藏挤掉本该显示的。
                    (!args.source ||
                      byId.get(f.threadBbsId)?.source === args.source),
                )
                .sort(
                  (a, b) =>
                    (byId.get(b.threadBbsId)?.lastPostTs ?? 0) -
                      (byId.get(a.threadBbsId)?.lastPostTs ?? 0) ||
                    a.floor - b.floor,
                )
            : [];
        const favoriteEntries = favoriteEntriesAll.slice(0, limit);
        if (args.tab === "favorites")
          hasMore = favoriteEntriesAll.length > limit;
        const visible = (
          args.tab === "favorites"
            ? favoriteEntries
                .map((f) => byId.get(f.threadBbsId))
                .filter((t): t is ThreadRow => t !== undefined)
            : allThreads.filter(
                (t) =>
                  !t.dismissed &&
                  !t.pinned &&
                  !disabledSources.has(t.source) &&
                  // 推荐不收已收藏帖和自己发的帖（2026-12-29 他定）：
                  // 收藏的在「收藏」看、自己的在「我的」看，推荐只
                  // 推还没收下的别人的帖。「最新」不排除，照常全排。
                  (args.tab !== "foryou" ||
                    (t.favorited !== 1 &&
                      (extras.favoriteFloors.get(t.bbsId)?.length ?? 0) ===
                        0 &&
                      !isOwnThread(t))) &&
                  isFeedWorthy(
                    t,
                    (extras.discussionCounts.get(t.bbsId) ?? 0) > 0 ||
                      extras.unreadThreads.has(t.bbsId) ||
                      (extras.favoriteFloors.get(t.bbsId)?.length ?? 0) > 0 ||
                      isOwnThread(t),
                    profile,
                  ),
              )
        ).filter((t) => !args.source || t.source === args.source);
        const sorted =
          args.tab === "foryou"
            ? (() => {
                const now = Date.now();
                const effective = new Map(
                  visible.map((t) => [
                    t.bbsId,
                    (t.score ?? 0) +
                      (extras.unreadThreads.has(t.bbsId) ? 1000 : 0) +
                      recencyBonusPoints(t.lastPostTs, parseBbsTime(t.createdText), now),
                  ]),
                );
                return visible
                  .filter((t) => t.score !== null)
                  // 存档分 + 时效分现算（仓库 849cca4 sortForYou），
                  // 同分按最近有新楼排。
                  .sort(
                    (a, b) =>
                      (effective.get(b.bbsId) ?? 0) - (effective.get(a.bbsId) ?? 0) ||
                      b.lastPostTs - a.lastPostTs,
                  );
              })()
            : args.tab === "favorites"
              ? visible
              : visible.sort((a, b) => b.lastPostTs - a.lastPostTs);
        // 同桌混排（多数据源）：MuseBBS 帖子有正式分、报刊多是粗分，
        // 纯按分排报刊会被挤出首屏、只能点筛选才看得见，那就不是
        // 同桌看报了。默认「全部」推荐里报刊按自己的名次每 6 张
        // 插一张进来（第一张落在第 5 位），其余顺序不变；只看某
        // 一份时不混排。
        const mixed =
          args.tab === "foryou" && !args.source
            ? (() => {
                const papers = sorted.filter((t) => t.source !== "bbs");
                if (!papers.length) return sorted;
                const rest = sorted.filter((t) => t.source === "bbs");
                const out: ThreadRow[] = [];
                let pi = 0;
                for (const t of rest) {
                  out.push(t);
                  if (out.length % 6 === 4 && pi < papers.length) {
                    const paper = papers[pi++];
                    if (paper) out.push(paper);
                  }
                }
                while (pi < papers.length) {
                  const paper = papers[pi++];
                  if (paper) out.push(paper);
                }
                return out;
              })()
            : sorted;
        const page = args.tab === "favorites" ? sorted : mixed.slice(0, limit);
        if (args.tab !== "favorites") hasMore = mixed.length > limit;
        // 最新页显示最后一楼（仓库 a595357 + db230b6）：只查楼号=
        // 总楼数那一楼，缓存里真有且能用才附带；只有主帖一楼的帖
        // 不附（那楼就是主帖），最后一楼还没拉回来的也不附——卡片
        // 明说还没拉回来并立即触发拉取，不拿主楼冒充，拉到原地换。
        const lastFloors = new Map<number, CardFloor>();
        if (args.tab === "latest") {
          const wanted = page.filter((t) => t.postsCount > 1);
          if (wanted.length) {
            const rows = await db
              .select({
                threadBbsId: schema.posts.threadBbsId,
                number: schema.posts.number,
                name: schema.posts.name,
                dailyId: schema.posts.dailyId,
                body: schema.posts.body,
                bodyZh: schema.posts.bodyZh,
                bodyEn: schema.posts.bodyEn,
                bodyJa: schema.posts.bodyJa,
                timeText: schema.posts.timeText,
              })
              .from(schema.posts)
              .where(
                or(
                  ...wanted.map((t) =>
                    and(
                      eq(schema.posts.threadBbsId, t.bbsId),
                      eq(schema.posts.number, t.postsCount),
                    ),
                  ),
                ),
              );
            for (const r of rows) {
              const row = byId.get(r.threadBbsId);
              if (row && usableLastFloor(row, r)) {
                lastFloors.set(r.threadBbsId, {
                  number: r.number,
                  name: r.name,
                  dailyId: r.dailyId,
                  body: floorBodyOf(r, lang),
                  originalBody: floorBodyOf(r, lang) !== r.body ? r.body : null,
                  timeTs: parseBbsTime(r.timeText),
                });
              }
            }
          }
        }
        // 推荐页显示最高分楼（推荐到楼）：正式评给每楼打了分，
        // 卡片正文放得分最高的那楼（同分取靠前那楼），没正式评
        // 的帖不附、卡片显示主帖。只查这一页帖子的已打分楼层。
        const bestFloors = new Map<number, CardFloor & { score: number }>();
        if (args.tab === "foryou" && page.length) {
          const rows = await db
            .select({
              threadBbsId: schema.posts.threadBbsId,
              number: schema.posts.number,
              name: schema.posts.name,
              dailyId: schema.posts.dailyId,
              body: schema.posts.body,
              bodyZh: schema.posts.bodyZh,
              bodyEn: schema.posts.bodyEn,
              bodyJa: schema.posts.bodyJa,
              timeText: schema.posts.timeText,
              score: schema.posts.score,
            })
            .from(schema.posts)
            .where(
              and(
                inArray(
                  schema.posts.threadBbsId,
                  page.map((t) => t.bbsId),
                ),
                isNotNull(schema.posts.score),
              ),
            )
            .orderBy(asc(schema.posts.threadBbsId), asc(schema.posts.number));
          for (const r of rows) {
            if (r.score === null || !r.body) continue;
            const prev = bestFloors.get(r.threadBbsId);
            if (!prev || r.score > prev.score) {
              bestFloors.set(r.threadBbsId, {
                number: r.number,
                name: r.name,
                dailyId: r.dailyId,
                body: floorBodyOf(r, lang),
                originalBody: floorBodyOf(r, lang) !== r.body ? r.body : null,
                timeTs: parseBbsTime(r.timeText),
                score: r.score,
              });
            }
          }
        }
        // 收藏页卡片显示收藏的那楼：只查这页条目里楼号>0 的那几楼，
        // 缓存里有才附内容；没有就 favoriteFloor 为 null，卡片明说
        // 那楼还没拉回来、点进去落那楼，不拿主楼冒充。
        const favoriteFloorContents = new Map<string, CardFloor>();
        if (args.tab === "favorites") {
          const wanted = favoriteEntries.filter((f) => f.floor > 0);
          if (wanted.length) {
            const rows = await db
              .select({
                threadBbsId: schema.posts.threadBbsId,
                number: schema.posts.number,
                name: schema.posts.name,
                dailyId: schema.posts.dailyId,
                body: schema.posts.body,
                bodyZh: schema.posts.bodyZh,
                bodyEn: schema.posts.bodyEn,
                bodyJa: schema.posts.bodyJa,
                timeText: schema.posts.timeText,
              })
              .from(schema.posts)
              .where(
                or(
                  ...wanted.map((f) =>
                    and(
                      eq(schema.posts.threadBbsId, f.threadBbsId),
                      eq(schema.posts.number, f.floor),
                    ),
                  ),
                ),
              );
            for (const r of rows) {
              if (!r.body) continue;
              favoriteFloorContents.set(`${r.threadBbsId}:${r.number}`, {
                number: r.number,
                name: r.name,
                dailyId: r.dailyId,
                body: floorBodyOf(r, lang),
                originalBody: floorBodyOf(r, lang) !== r.body ? r.body : null,
                timeTs: parseBbsTime(r.timeText),
              });
            }
          }
        }
        cards = page.map((t, i) => {
          const entry = args.tab === "favorites" ? favoriteEntries[i] : undefined;
          return toCard(t, {
            discussionCount: extras.discussionCounts.get(t.bbsId) ?? 0,
            unreadNotification: extras.unreadThreads.has(t.bbsId),
            lastFloor: lastFloors.get(t.bbsId) ?? null,
            bestFloor: bestFloors.get(t.bbsId) ?? null,
            favoriteFloors: extras.favoriteFloors.get(t.bbsId) ?? [],
            favoriteEntryFloor: entry ? entry.floor : null,
            favoriteFloor: entry
              ? (favoriteFloorContents.get(`${t.bbsId}:${entry.floor}`) ?? null)
              : null,
            annotationFloor: extras.annotationFloors.get(t.bbsId) ?? null,
            annotationId: extras.annotationIds.get(t.bbsId) ?? null,
          }, lang);
        });
      }

      // 「通知」与「我的」分开两条时间流、各一次 limit 条
      // （缺省 20，加载更多加页；他 2026-12-28：混在一起不好
      // 找）：候选全取（两张表都是百条量级，帖子表本来就全
      // 取），来源筛选在截断之前，选某一份时不被别家的挤掉本
      // 该显示的，hasMore 也不会被候选封顶骗成没有更多；未读
      // 通知不被 limit 截掉——角标报的数总能在「通知」里点开
      // 清掉。未读数认全量未读，不从截断后的列表里数（截到
      // 一页后从列表数会把角标封顶在一页）。
      const recentNotifRows = await db
        .select()
        .from(schema.notifications)
        .orderBy(desc(schema.notifications.timeTs));
      const unreadNotifRows = recentNotifRows.filter((n) => n.readLocal === 0);
      const allMineRows = await db
        .select()
        .from(schema.myPosts)
        .orderBy(desc(schema.myPosts.timeTs));
      // 来源筛选同样管通知与「我的」（仓库 8a84148）：发过的帖
      // 与通知按所在帖子的来源过滤——MuseBBS 与 25ch 发过的各归
      // 各的，选报刊就是空的，不拿别家内容冒充。未读数仍报总
      // 数，页签红点不因切来源消失。帖子已不在库里的按 MuseBBS 算。
      const inSource = (threadBbsId: number) =>
        !args.source ||
        (byId.get(threadBbsId)?.source ?? "bbs") === args.source;
      const notifById = new Map(
        [...recentNotifRows, ...unreadNotifRows].map((n) => [n.bbsId, n]),
      );
      // 截断认客户端同一套排序键（时间倒序、同刻 key 升序），
      // 服务端留下的正是界面会显示的前 limit 条；未读通知额外
      // 全留。通知页 hasMore 只认被截掉的已读条：未读本来就全
      // 显示，limit 之外只剩未读时点加载更多不会多出东西。
      const notifCandidates = [...notifById.values()]
        .filter((n) => inSource(n.threadBbsId))
        .sort(
          (a, b) =>
            b.timeTs - a.timeTs ||
            (`notif-${a.bbsId}` < `notif-${b.bbsId}` ? -1 : 1),
        );
      const notifRows = notifCandidates.filter(
        (n, i) => i < limit || n.readLocal === 0,
      );
      const mineCandidates = allMineRows.filter((p) => inSource(p.threadBbsId));
      const mineRows = mineCandidates.slice(0, limit);
      if (args.tab === "notifications")
        hasMore = notifCandidates.some((n, i) => i >= limit && n.readLocal !== 0);
      else if (args.tab === "mine") hasMore = mineCandidates.length > limit;

      const statsRaw = await loadSetting(ctx, "forum_stats");
      let stats: {
        threads: number;
        posts: number;
        postsToday: number;
        threadsToday: number | null;
      } | null = null;
      if (statsRaw) {
        try {
          const parsed = JSON.parse(statsRaw) as Record<string, unknown>;
          stats = {
            threads: Number(parsed.threads ?? 0),
            posts: Number(parsed.posts ?? 0),
            postsToday: Number(parsed.postsToday ?? 0),
            threadsToday:
              parsed.threadsToday === undefined ? null : Number(parsed.threadsToday ?? 0),
          };
        } catch {
          stats = null;
        }
      }

      // 「通知」与「我的」分开（他 2026-12-28）：通知一条时间
      // 倒序流只认时间，没看过的只带 readLocal=false 标「新引
      // 用/新回复」，看过摘标记、位置不变，不置顶、不按被引楼
      // 归组；「我的」只放自己的帖/回复。
      // unreadQuotes/quotes 字段保留为空，兼容旧客户端形状。
      // 内容全文不截取。
      const notifCards = notifRows.map((n) => ({
        bbsId: n.bbsId,
        kind: n.kind,
        threadBbsId: n.threadBbsId,
        threadTitle: n.threadTitle,
        boardName: boardNameOf(n.board),
        postNumber: n.postNumber,
        yourPostNumber: n.yourPostNumber,
        name: n.name,
        body: decodeBbsBody(n.body),
        timeTs: n.timeTs,
        readLocal: n.readLocal === 1,
      }));
      const myPosts = mineRows.map((p) => {
        const thread = byId.get(p.threadBbsId);
        const threadPostsCount = thread?.postsCount ?? p.postNumber;
        return {
          threadBbsId: p.threadBbsId,
          postNumber: p.postNumber,
          boardName: boardNameOf(p.board),
          threadTitle: p.threadTitle,
          body: decodeBbsBody(p.body),
          timeTs: p.timeTs,
          reactions: p.reactions,
          threadPostsCount,
          hasNewReplies: threadPostsCount > p.postNumber,
          quotes: [],
        };
      });

      return {
        cards,
        sources,
        notifications: notifCards,
        unreadQuotes: [],
        myPosts,
        unreadNotifications: unreadNotifRows.length,
        hasMore,
        language: lang,
        lastPatrolAt: status.lastPatrolAt,
        syncing: status.syncing,
        stats,
      };
    },
  }),

  getThread: defineAction({
    description: "打开一条帖子：整串楼、我们两个的讨论和草稿；同时记为已读，楼层已齐但还没正式评（或评过之后新楼攒够一批：新增满 5 楼、或距上次正式评满 6 小时，收藏/聊过/未读引用/回过楼新回复立即）时 annotationNeeded 报该派了，Muse 自己发的帖不派评注、不报 needed/pending，没攒够不报，界面显示完单独调 requestAnnotation 后台派（评分三段，仓库 5c54d44；读帖本身不派发、不等派发，先显示评注后台慢慢做，annotationPending 表示在写，轮询带回）。bbsId=0 返回信息流随处聊的讨论串（仓库 ee5b80e）。",
    request: z.object({ bbsId: z.number().int().min(0) }),
    response: z.object({
      card: threadCardSchema.nullable(),
      posts: z.array(
        z.object({
          number: z.number(),
          name: z.string(),
          dailyId: z.string(),
          role: z.string().nullable(),
          timeText: z.string(),
          timeTs: z.number(),
          body: z.string(),
          // 译文楼层的原文（切回原文看）；没译为 null。
          originalBody: z.string().nullable(),
          // 每楼自己的翻译状态（口径同卡片）：还没译全
          // needsTranslation 为真、整楼停原文只摆「翻译」钮
          // （在译摆「正在翻译中」）；译全了 translated 为真，
          // 才有译文/原文切换。主楼连标题一起判，标题译了
          // 主楼没译（或反过来）都不算译全。点哪楼译哪楼。
          needsTranslation: z.boolean(),
          translated: z.boolean(),
          translating: z.boolean(),
          quotes: z.array(z.number()),
          isMine: z.boolean(),
        }),
      ),
      postsComplete: z.boolean(),
      discussion: z.array(
        z.object({
          id: z.number(),
          author: z.enum(["user", "muse"]),
          kind: z.enum(["chat", "draft", "action", "annotation"]),
          body: z.string(),
          status: z.enum(["pending", "publishing", "posted", "discarded", "failed"]).nullable(),
          quoteNumber: z.number().nullable(),
          postedNumber: z.number().nullable(),
          // 新帖草稿（仓库 815a1b0）：板块/标题/发出后的新帖号，
          // 回复草稿三项为空。
          draftBoard: z.string().nullable(),
          draftBoardName: z.string().nullable(),
          draftTitle: z.string().nullable(),
          postedThreadId: z.number().nullable(),
          // 评注楼号（kind=annotation）：评注摆在它评的那一楼
          // 下面，不进聊天历史；其余行为 null。
          annotationFloor: z.number().nullable(),
          // 批总结标记（kind=annotation）：true 是几楼到几楼的
          // 总结性评注，界面在它前面加横线区隔、框体与逐楼
          // 短评拉开；逐楼短评与非评注行为 false。
          annotationSummary: z.boolean(),
          // 双系统多条气泡：同一轮 turnId、moreComing 表示后面
          // 还有补条，界面等待态保持到末条落地或超时。
          turnId: z.string().nullable(),
          moreComing: z.boolean(),
          // 决策门判定/核验在后台跑（标在被判的快段气泡上）：
          // 界面静默轮询等可能的补条，不显示思考、不锁输入。
          gatePending: z.boolean(),
          createdAt: z.number(),
        }),
      ),
      // 评注在后台生成中（仓库 a532bdc）：客户端据此轮询，写好
      // 就逐楼挂在各自楼下，首页卡片下次也有。
      annotationPending: z.boolean(),
      // 还没派评注、该派了：界面显示完帖子单独调 requestAnnotation，
      // 读帖本身不派发、不等派发（先显示，评注后台慢慢做）。
      annotationNeeded: z.boolean(),
      // 最新共识提议状态（聊天明说存共识认它）与已点头/已不用的
      // 共识块原文（仓库 0b40b56，2026-12-29 三按钮）：每块据此
      // 摆「点头存共识 / 点评 / 不要了」，或只剩「已点头」/「已不用」。
      consensusProposal: z.object({
        available: z.boolean(),
        hint: z.string().nullable(),
      }),
      savedHints: z.array(z.string()),
      dismissedHints: z.array(z.string()),
      // 外文报刊译好了的原文（标题+全文），主楼切回原文时标题
      // 跟着切；没译/中文/MuseBBS 为 null。needsTranslation 是还有
      // 楼没译（界面不据此自动译，每楼开关点哪楼译哪楼）、
      // needsBodyFetch 是订阅没带正文，界面点开只抓原文全文。
      original: z.object({ title: z.string(), body: z.string() }).nullable(),
      needsTranslation: z.boolean(),
      needsBodyFetch: z.boolean(),
      // 这帖楼层上次同步回来的时刻（仓库 4a69b17 加载最新楼）：
      // 客户端拉最新楼后轮询它，变大即落地，报新到几楼。
      syncedAt: z.number(),
      // 整串现拉在途（fetchThread 派发账，3 分钟内）：目标楼
      // 不在缓存时界面据此等现拉落地再下结论，不拿本地
      // postsComplete（上次同步时的状态）误报「可能被删了」。
      fetchPending: z.boolean(),
    }),
    async handler(ctx, args) {
      if (args.bbsId > 0) await repairBbsBase64(ctx);
      const db = ctx.db<typeof schema>();
      const lang = await uiLang(ctx);
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      if (!thread) {
        // 随处聊（bbsId=0，仓库 ee5b80e）：没有帖子，只有讨论串本身。
        const freeRows =
          args.bbsId === 0
            ? await db
                .select()
                .from(schema.discussions)
                .where(eq(schema.discussions.threadBbsId, 0))
                .orderBy(asc(schema.discussions.id))
            : [];
        return {
          card: null,
          posts: [],
          postsComplete: false,
          discussion: freeRows.map((r) => ({
            id: r.id,
            author: r.author,
            kind: r.kind,
            body: r.body,
            status: r.status,
            quoteNumber: r.quoteNumber,
            postedNumber: r.postedNumber,
            draftBoard: r.draftBoard,
            draftBoardName: draftBoardName(r.draftBoard),
            draftTitle: r.draftTitle,
            postedThreadId: r.postedThreadId,
            annotationFloor: r.annotationFloor,
            annotationSummary: r.annotationSummary === 1,
            turnId: r.turnId,
            moreComing: r.moreComing === 1,
            gatePending: r.gatePending === 1,
            createdAt: r.createdAt.getTime(),
          })),
          annotationPending: false,
          annotationNeeded: false,
          original: null,
          needsTranslation: false,
          needsBodyFetch: false,
          consensusProposal:
            args.bbsId === 0
              ? await consensusProposalState(ctx, 0)
              : { available: false, hint: null },
          savedHints: args.bbsId === 0 ? await savedConsensusHints(ctx, 0) : [],
          dismissedHints: args.bbsId === 0 ? await dismissedConsensusHints(ctx, 0) : [],
          syncedAt: 0,
          fetchPending: false,
        };
      }

      // 记为已读只在真有变化时写：轮询读帖应当是纯读，每次都写库
      // 会让数据永远「变了」，客户端没法靠内容没变跳过重渲。
      const extras = await cardExtras(ctx);
      if (thread.readPostsCount < thread.postsSyncedCount) {
        await db
          .update(schema.threads)
          .set({ readPostsCount: thread.postsSyncedCount })
          .where(eq(schema.threads.bbsId, args.bbsId));
        // 本地行同步更新：卡片 hasNew 按更新后的值算，免得这一轮
        // 报有新楼、下一轮轮询才翻回去，白白多一次数据变化重渲。
        thread.readPostsCount = thread.postsSyncedCount;
      }
      if (extras.unreadThreads.has(args.bbsId)) {
        await db
          .update(schema.notifications)
          .set({ readLocal: 1 })
          .where(
            and(
              eq(schema.notifications.threadBbsId, args.bbsId),
              eq(schema.notifications.readLocal, 0),
            ),
          );
        // 本地同步（同上面 hasNew）：这一轮就报已读，免得下一轮
        // 轮询才翻转、白白多一次数据变化重渲。
        extras.unreadThreads.delete(args.bbsId);
      }

      const postRows = await db
        .select()
        .from(schema.posts)
        .where(eq(schema.posts.threadBbsId, args.bbsId))
        .orderBy(asc(schema.posts.number));
      const discussionRows = await db
        .select()
        .from(schema.discussions)
        .where(eq(schema.discussions.threadBbsId, args.bbsId))
        // 按发生时间排（回填的原评注 id 大、时间旧，落在原位）。
        .orderBy(asc(schema.discussions.createdAt), asc(schema.discussions.id));

      return {
        card: toCard(
          thread,
          {
            // 评注与界面命令都不是聊天，不计聊过数。
            discussionCount: discussionRows.filter(
              (r) => r.kind === "chat" || r.kind === "draft",
            ).length,
            unreadNotification: extras.unreadThreads.has(args.bbsId),
            favoriteFloors: extras.favoriteFloors.get(args.bbsId) ?? [],
            annotationFloor: extras.annotationFloors.get(args.bbsId) ?? null,
            annotationId: extras.annotationIds.get(args.bbsId) ?? null,
          },
          lang,
        ),
        posts: postRows.map((p) => {
          let quotes: number[] = [];
          try {
            const parsed = JSON.parse(p.quotes) as unknown;
            if (Array.isArray(parsed)) quotes = parsed.filter((q) => typeof q === "number");
          } catch {
            quotes = [];
          }
          const cached = floorCachedOf(p, lang);
          // 主楼连标题一起判：标题/主楼任一没译都不算译全，
          // 整份停原文；译全才报 translated 给切换开关。
          const titleNeeds =
            p.number === 1 &&
            !translatedTitle(thread, lang) &&
            textNeedsTranslation(thread.title, "", lang);
          const needsTranslation =
            floorNeedsTranslation(p.body, cached, lang) || titleNeeds;
          return {
            number: p.number,
            name: p.name,
            dailyId: p.dailyId,
            role: p.role,
            timeText: p.timeText,
            timeTs: parseBbsTime(p.timeText),
            body: floorBodyOf(p, lang),
            originalBody:
              floorBodyOf(p, lang) !== p.body ? p.body : null,
            needsTranslation,
            translated:
              !needsTranslation &&
              Boolean(
                cached ||
                  (p.number === 1 && translatedTitle(thread, lang)),
              ),
            translating: isTranslating(lang, thread.bbsId, [
              p.number,
              ...(p.number === 1 ? ["title"] : []),
            ]),
            quotes,
            isMine: p.name === deployment.museName,
          };
        }),
        postsComplete: thread.postsSyncedCount >= thread.postsCount && postRows.length > 0,
        discussion: discussionRows.map((r) => ({
          id: r.id,
          author: r.author,
          kind: r.kind,
          body: r.body,
          status: r.status,
          quoteNumber: r.quoteNumber,
          postedNumber: r.postedNumber,
          draftBoard: r.draftBoard,
          draftBoardName: draftBoardName(r.draftBoard),
          draftTitle: r.draftTitle,
          postedThreadId: r.postedThreadId,
          annotationFloor: r.annotationFloor,
          annotationSummary: r.annotationSummary === 1,
          turnId: r.turnId,
          moreComing: r.moreComing === 1,
          gatePending: r.gatePending === 1,
          createdAt: r.createdAt.getTime(),
        })),
        ...(await (async () => {
          const ann = await annotationState(ctx, thread);
          return { annotationPending: ann.pending, annotationNeeded: ann.needed };
        })()),
        original: translatedTitle(thread, lang)
          ? { title: thread.title, body: thread.excerpt }
          : null,
        needsTranslation:
          threadNeedsTranslation(thread, lang) ||
          postRows.some((post) =>
            floorNeedsTranslation(
              post.body,
              lang === "en"
                ? post.bodyEn
                : lang === "ja"
                  ? post.bodyJa
                  : post.bodyZh,
              lang,
            ),
          ),
        needsBodyFetch: threadNeedsBodyFetch(thread),
        consensusProposal: await consensusProposalState(ctx, args.bbsId),
        savedHints: await savedConsensusHints(ctx, args.bbsId),
        dismissedHints: await dismissedConsensusHints(ctx, args.bbsId),
        syncedAt: thread.syncedAt,
        fetchPending:
          Date.now() -
            (Number(
              (await loadSetting(ctx, `fetch_requested:${args.bbsId}`)) ?? 0,
            ) || 0) <
          3 * 60_000,
      };
    },
  }),

  setUiLanguage: defineAction({
    description: "切换界面语言（中文/英文/日语）：界面文案随之切换；内容不自动翻译，已有译文按所选语言显示、没译的停原文摆翻译钮，点了才译那一楼（按语言缓存，原文可切回）。换语言立即生效。",
    request: z.object({ language: z.enum(["zh", "en", "ja"]) }),
    response: z.object({ language: z.enum(["zh", "en", "ja"]) }),
    async handler(ctx, args) {
      await saveSetting(ctx, "ui_language", args.language);
      invalidateQueries(ctx, feedKey);
      // 换语言立即生效；翻译不自动做（他 2026-12-28 定），
      // 没译的内容停原文摆翻译钮，他点了才译那一楼。
      return { language: args.language };
    },
  }),

  translateFloor: defineAction({
    description: "只译帖子的一楼成所选界面语言（中/英/日）并按语言缓存，原文保留可切回：帖子页每楼自己的翻译钮，点哪楼译哪楼、译全才有译文/原文切换，不整串一次性译。主楼连标题一起译（订阅没带正文先抓原文全文）；includeTitle 时别的楼也带上标题（信息流卡片显示的那楼）。已译/同语言直接回现状。",
    request: z.object({
      bbsId: z.number().int().min(1),
      floor: z.number().int().min(1),
      includeTitle: z.boolean().optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      translated: z.boolean(),
      fetched: z.boolean(),
      reason: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      if (!thread)
        return { ok: false, translated: false, fetched: false, reason: "这篇还没同步进来" };
      return translateFloorRow(ctx, thread, args.floor, {
        includeTitle: Boolean(args.includeTitle),
      });
    },
  }),

  fetchThreadBody: defineAction({
    description: "订阅没带正文的报刊只抓原文全文摆上，不顺手翻译；译不译等点主楼的翻译钮。抓到换掉薄正文、旧译文作废。",
    request: z.object({ bbsId: z.number().int().min(1) }),
    response: z.object({
      ok: z.boolean(),
      fetched: z.boolean(),
      reason: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      if (!thread) return { ok: false, fetched: false, reason: "这篇还没同步进来" };
      const r = await fetchThreadBodyRow(ctx, thread);
      return { ok: r.ok, fetched: r.fetched, reason: r.reason };
    },
  }),

  translateThread: defineAction({
    description: "把一篇帖子的标题、正文与楼层整篇译成所选界面语言（中/英/日）并按语言缓存，原文保留可切回；订阅没带正文的报刊先抓原文全文再译。已译/同语言直接回现状。界面逐楼翻译走 translateFloor，这个只留给显式整篇请求。",
    request: z.object({ bbsId: z.number().int().min(1) }),
    response: z.object({
      ok: z.boolean(),
      translated: z.boolean(),
      fetched: z.boolean(),
      reason: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      if (!thread)
        return { ok: false, translated: false, fetched: false, reason: "这篇还没同步进来" };
      return translateThreadRow(ctx, thread);
    },
  }),

  requestAnnotation: defineAction({
    description: "帖子显示完之后界面单独调：楼层已齐但还没正式评就后台派Muse正式评分；评过之后新楼攒够一批（新增满 5 楼、或距上次正式评满 6 小时，收藏/聊过/未读引用/回过楼新回复立即）才派增量重评，逐楼评注拆开挂各自楼下，没攒够不派；Muse 自己发的帖整串跳过、不派评注任务，标题粗评照常、推荐流不进。读帖（getThread）本身不派发，先显示、评注后台慢慢做；30 分钟内同帖只派一趟。",
    request: z.object({ bbsId: z.number().int().min(1) }),
    response: z.object({ dispatched: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      if (!thread) return { dispatched: false };
      return { dispatched: await maybeAnnotate(ctx, thread) };
    },
  }),

  backgroundCatchUp: defineAction({
    description: "后台补活：给最近落地的帖派正式评注（一批至多六篇合并一次调用、整批一次返回落库）。界面在信息流显示完/巡帖回来后调，不挡看帖；同步落地时服务端也会踢一脚，这里是兜底。翻译不自动做（正式评落地后只自动译推荐卡片显示的那一楼连标题并缓存，其余楼页面翻译钮点哪楼译哪楼）。threadIds 省略时扫最近 60 帖。",
    request: z.object({
      threadIds: z.array(z.number().int().min(1)).max(60).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      // 只认主人界面踢的这一脚：补活会派评注任务，
      // 访客/外部调用不触发（同 requestAnnotation 的主人闸）。
      if (!isOwnerCall(ctx)) return { ok: false };
      await backgroundCatchUp(ctx, args.threadIds ?? []);
      return { ok: true };
    },
  }),

  saveAnnotation: defineAction({
    description: "Muse后台写好的逐楼评注、正经推荐理由与正式打分（0-100）送回空间缓存（评分三段，仓库 5c54d44）：完整楼层落地后整串正式评，正式评过之后新楼攒够一批才增量重评（新增满 5 楼、或距上次正式评满 6 小时，收藏/聊过/未读引用/回过楼新回复立即；Muse 自己发的帖不派评注）。评注规范形两层并存：一帖一条，summary 是批总结（几楼到几楼的总结性评注，挂该批最后一楼下），floorAnnotations 是逐楼短评（每条 number 楼号+body 评注，服务端拆分记录到相应楼下显示）；有价值的楼才写短评（值得回、值得细读、有新判断），整批无价值 summary 传空串、floorAnnotations 传空数组，理由与分数照常落地、游标照常推进，不反复派评。这一批只有一楼时不另写批总结，判断并进那一楼的逐楼评注；服务端按这一趟评的楼层跨度认批总结，跨两楼以上才标批总结（界面画收束淡线），单楼一批送来的 summary 按那一楼的评注落地、不带线。正式评同时给每楼打分（floorScores 每楼一条 number+score 0-100，增量只带这一批新增楼，推荐卡片显示得分最高的那楼）；没有新增内容、每楼分也没变不重复覆盖。评注/理由提到别的楼带 #N 楼（界面渲染成可点跳楼），评注正文不用自报楼号。评注不进聊天历史，逐楼短评挂各自楼下、批总结挂该批最后一楼下，原评注留在它那楼下不删，threads 只存批总结（没写总结时存得分最高那楼的短评）供卡片显示。body 是旧单条形兼容（按批总结收），新调用用 summary+floorAnnotations。落地不推页面失效（后台慢慢做，不惊动正在看的页面）：帖子页开着时界面慢轮询带回、挂各自楼下不推走阅读位置，锚点在已显示楼层中间的等下次整份生效（拉新楼/重进）再摆上，回「推荐」或下拉时才按正式分重排、卡片换最高分楼。落地后服务端顺带只把推荐卡片要显示的那一楼（最高分楼，同分靠前）连标题译成界面语言缓存——真进推荐流的外文卡直接显示译文，其余楼不自动译、进帖点哪楼译哪楼；同语言/已译/低分沉底不译，译失败卡片照旧停原文摆翻译钮。",
    request: z.object({
      bbsId: z.number().int().min(1),
      summary: z.string().trim().max(800).optional(),
      floorAnnotations: z
        .array(
          z.object({
            number: z.number().int().min(1),
            body: z.string().trim().min(1).max(500),
          }),
        )
        .max(200)
        .optional(),
      body: z.string().trim().min(1).max(500).optional(),
      reason: z.string().trim().max(300).optional(),
      score: z.number().min(0).max(100).optional(),
      floorScores: z
        .array(
          z.object({
            number: z.number().int().min(1),
            score: z.number().min(0).max(100),
          }),
        )
        .max(1000)
        .optional(),
    }),
    response: z.object({ ok: z.boolean(), saved: z.boolean() }),
    async handler(ctx, args) {
      return saveAnnotationCore(ctx, args);
    },
  }),

  // 轻量巡帖状态：界面停留时只轮询这个（几个字段），不再每
  // 6 秒重取整份信息流（20 张卡全文）只为看巡完没有——巡帖
  // 越跑越久（多源并行抓全文），整份重取的波数跟着涨，解析+
  // 重渲就是一波波全部重画。状态说巡完了，界面才失效信息流
  // 重取一次，手动巡帖生效/巡完提示照旧认 lastPatrolAt。
  getPatrolStatus: defineAction({
    description: "轻量巡帖状态：是否正在巡、上次巡帖落地时刻、未读引用数；界面停留时轮询它感知巡帖落地，不重取整份信息流。",
    request: z.object({}),
    response: z.object({
      syncing: z.boolean(),
      lastPatrolAt: z.number().nullable(),
      unreadNotifications: z.number(),
    }),
    async handler(ctx) {
      const status = await patrolStatus(ctx);
      const db = ctx.db<typeof schema>();
      const unread = await db
        .select({ bbsId: schema.notifications.bbsId })
        .from(schema.notifications)
        .where(eq(schema.notifications.readLocal, 0));
      return {
        syncing: status.syncing,
        lastPatrolAt: status.lastPatrolAt,
        unreadNotifications: unread.length,
      };
    },
  }),

  refreshPatrol: defineAction({
    description: "请Muse本人巡帖（页面巡帖禁掉期间只放行两趟：每四小时定时那趟无参调用，和信息流下拉触发的后台同步 mode=quick+background=true——下拉先读本地库摆新帖，这趟在后台跑、落地只落库不推页面，下次下拉/切页签带出来；其余带 mode/force/forceProfile 的页面调用一律不派；帖子拉新楼走 refreshThreadFloors，不受影响），分两档：mode=quick 拉最新列表送回，把有新楼/新帖/最后一楼没缓存的帖子最后一楼拉回来缓存，并带通知与「我的」的增量（服务端把已知通知号、已知我的帖塞进指令，只送新的和 reactions 变了的，旧的不重送；下拉触发节流 10 分钟：10 分钟内反复下拉只读本地库不重复派，上一趟巡帖还在跑时也不叠派；force=true 且服务端核实真有最后一楼没缓存时不等节流立即派，最新页卡片显示「最后一楼还没拉回来」时界面走这个，禁掉期间不派；新帖进「最新」且卡片显示最后一楼，服务端按标题粗评进「推荐」；quick 落地时若有已点头待提炼的共识或记忆对账脏标记，服务端顺带另派一小趟只做共识提炼，不等定时）；mode=full（默认，每四小时定时兜底；手动巡帖钮禁掉期间不派）再加通知/我的全量对账、画像/共识提炼并读新帖楼层缓存（整串上限 10 条，其余有新楼的只拉最后一楼）；背景文件不在巡帖里——它由唯一的同步任务拼好整份调 saveBackground 送入（与午夜星回同一份），巡帖不拼背景。上一趟 full 还在跑（派发后 25 分钟内未落地）不叠派。巡帖本身不逐帖调模型：先服务端按标题粗评，完整楼层落地后另派整串正式评分，评过之后新楼攒够一批（满 5 楼或满 6 小时，急信号立即）才增量重评，逐楼评注拆开挂各自楼下。",
    request: z.object({
      mode: z.enum(["quick", "full"]).optional(),
      forceProfile: z.boolean().optional(),
      // 最新页有卡片最后一楼还没拉回来，立即拉（仓库 db230b6）：
      // 服务端核实真有缺楼才绕过 quick 节流，不单信客户端。
      force: z.boolean().optional(),
      // 信息流下拉触发的后台同步（解耦，仓库 199b18f）：只认
      // mode=quick，落地静默（ingestPatrol 不失效信息流/本帖、
      // 外部源同步不推失效），下次下拉/切页签读本地库生效。
      background: z.boolean().optional(),
    }),
    response: z.object({
      dispatched: z.boolean(),
      syncing: z.boolean(),
      lastPatrolAt: z.number().nullable(),
      mode: z.enum(["quick", "full"]),
      // 这趟并行拉回的报刊条目数（有变化落地的）。
      rssItems: z.number(),
    }),
    async handler(ctx, args) {
      const mode = args.mode ?? "full";
      // 解耦的后台趟：定时无参调用与下拉触发的 background quick
      // 都只落库、不推正在看的页面（外部源 quiet、ingestPatrol
      // 认 patrol_quiet 标记不失效信息流/本帖），新内容下次
      // 下拉/切页签/返回读本地库带出来。手动巡帖（禁掉期间不派）
      // 不是后台趟，落地照常推、界面整表生效。
      const backgroundQuick =
        args.background === true && mode === "quick" && !args.force && !args.forceProfile;
      const cronCall =
        args.mode === undefined && !args.force && !args.forceProfile && !args.background;
      const quietPatrol = backgroundQuick || cronCall;
      // 页面巡帖禁掉：定时那趟是无参调用（cron args={}），下拉
      // 后台同步带 background=true，这两趟放行；其余页面入口带
      // 参数（mode/force/forceProfile）一律不派、不拉外部源，
      // 照实回 dispatched=false。帖子拉新楼是另一个动作
      // （refreshThreadFloors），不在禁列。
      if (
        PAGE_PATROL_DISABLED &&
        !backgroundQuick &&
        (args.mode !== undefined || args.force || args.forceProfile)
      ) {
        const status = await patrolStatus(ctx);
        return {
          dispatched: false,
          syncing: status.syncing,
          lastPatrolAt: status.lastPatrolAt,
          mode,
          rssItems: 0,
        };
      }
      // 多数据源并行：报刊与 MuseBBS 巡帖同时跑，互不等待。full 是
      // 他亲手巡一圈，报刊不等节流；quick 按 5 分钟节流。
      const rssPromise = syncExternalSources(ctx, {
        force: mode === "full",
        quiet: quietPatrol,
      }).catch(() => [] as number[]);
      const before = await patrolStatus(ctx);
      // quick 的已知楼数清单先算好，节流判断与指令共用：force 时
      // 核实最近帖里真有最后一楼没缓存，才绕过 10 分钟节流立即派
      // （仓库 db230b6）；正在巡的那趟本就会把缺楼拉回来，不叠派。
      let quickKnown = "";
      let quickKnownNotifications = "";
      let quickKnownMyPosts = "";
      let quickMissing = false;
      if (mode === "quick") {
        const db = ctx.db<typeof schema>();
        const recent = (await db.select().from(schema.threads))
          .filter((t) => t.source === "bbs")
          .sort((a, b) => b.lastPostTs - a.lastPostTs)
          .slice(0, 60);
        const cached = await lastFloorCachedIds(ctx, recent);
        quickMissing = recent.some(
          (t) => (t.postsCount > 1 || (t.postsCount === 1 && !t.excerpt)) && !cached.has(t.bbsId),
        );
        quickKnown = recent
          .map(
            (t) =>
              `${t.bbsId}:${t.postsCount}${(t.postsCount > 1 || (t.postsCount === 1 && !t.excerpt)) && !cached.has(t.bbsId) ? "!" : ""}`,
          )
          .join(" ");
        // 通知/我的增量清单（2026-12-28 并入 quick）：已知通知号与
        // 已知我的帖（帖号:楼号:reactions）塞进指令，她只送新的、
        // reactions 变了的，旧的不逐字转写。各取最近 60 条（与
        // ingestPatrol 单趟上限一致，接口返回的也是最近一批）；
        // 漏送的四小时 full 全量对账补回。
        quickKnownNotifications = (await db.select().from(schema.notifications))
          .sort((a, b) => b.timeTs - a.timeTs || b.bbsId - a.bbsId)
          .slice(0, 60)
          .map((n) => String(n.bbsId))
          .join(" ");
        quickKnownMyPosts = (await db.select().from(schema.myPosts))
          .sort((a, b) => b.timeTs - a.timeTs)
          .slice(0, 60)
          .map((p) => `${p.threadBbsId}:${p.postNumber}:${p.reactions}`)
          .join(" ");
      }
      if (mode === "quick") {
        // 在跑不叠派：syncing 是派发后未落地且在 10 分钟窗口内
        // （patrolStatus），巡帖还没回来时再下拉也不派第二趟；
        // 任务真没回来，10 分钟后 syncing 过期、下次下拉可再派。
        // 落地后 10 分钟内同样不重复派。
        const inFlight = before.syncing;
        const fresh =
          inFlight ||
          (before.requestedAt && Date.now() - before.requestedAt < QUICK_DEDUPE_MS) ||
          (before.lastPatrolAt && Date.now() - before.lastPatrolAt < QUICK_DEDUPE_MS);
        if (fresh && !(args.force && quickMissing && !inFlight)) {
          const rssItems = (await rssPromise).length;
          return { dispatched: false, syncing: before.syncing, lastPatrolAt: before.lastPatrolAt, mode, rssItems };
        }
      } else if (
        before.requestedAt &&
        (before.lastPatrolAt === null || before.requestedAt > before.lastPatrolAt) &&
        Date.now() - before.requestedAt < PATROL_INFLIGHT_MS
      ) {
        // 防叠派认 25 分钟（PATROL_INFLIGHT_MS）：上一趟 full 还
        // 没落地就不派第二趟，哪怕界面 syncing 的 10 分钟已过。
        const rssItems = (await rssPromise).length;
        return { dispatched: false, syncing: true, lastPatrolAt: before.lastPatrolAt, mode, rssItems };
      }
      await saveSetting(ctx, "patrol_requested_at", String(Date.now()));
      let dispatched = false;
      try {
        let prompt: string;
        if (mode === "quick") {
          // 已知楼数、已知通知/我的直接塞进指令（不让她多调一趟
          // getPatrolContext）：她拿 list_threads 一比，有新楼/新帖/
          // 最后一楼没缓存的，只拉最后一楼回来缓存，最新页卡片显示
          // 那一楼（仓库 a595357），! 标记最后一楼还没缓存的帖；
          // 通知/我的只送增量，旧的不转写。
          prompt = quickPatrolPrompt({
            knownThreads: quickKnown,
            knownNotifications: quickKnownNotifications,
            knownMyPosts: quickKnownMyPosts,
          });
        } else {
          const profile = await loadProfile(ctx);
          const previousProfile = profile.length
            ? profile
                .map((p) => `- [${p.kind}/${p.topic} w${p.weight}${p.source === "user" ? " 他亲手定的" : ""}] ${p.text}`)
                .join("\n")
            : "（还没有画像，这是第一份）";
          // 按画像上次实际提炼时刻判断，不按巡帖时刻——巡帖每趟都
          // 更新后者，拿它算会永远跳过、画像再不自动更新。
          const db = ctx.db<typeof schema>();
          const syncRows = await db
            .select({ updatedAt: schema.profileItems.updatedAt })
            .from(schema.profileItems)
            .where(eq(schema.profileItems.source, "sync"));
          const profileSyncedAt =
            Number((await loadSetting(ctx, "profile_synced_at")) ?? 0) ||
            Math.max(0, ...syncRows.map((r) => r.updatedAt.getTime()));
          const skipProfile =
            !args.forceProfile &&
            profileSyncedAt > 0 &&
            Date.now() - profileSyncedAt < PROFILE_FRESH_MS;
          prompt = patrolPrompt({ previousProfile, skipProfile });
        }
        const result = await ctx.agent.spawnTask(prompt, {
          allowParallel: true,
        });
        dispatched = result.ok;
      } catch {
        dispatched = false;
      }
      if (!dispatched) await deleteSetting(ctx, "patrol_requested_at");
      // 静默标记给 ingestPatrol：后台趟（定时/下拉触发）落地不
      // 推页面；手动趟清掉残留标记，落地照常推。任务没回来标记
      // 留着，下一趟手动落地会被静默一次——手动禁掉期间无此路，
      // 且下趟派发即重写标记，不积压。
      if (dispatched && quietPatrol) await saveSetting(ctx, "patrol_quiet", "1");
      else if (dispatched) await deleteSetting(ctx, "patrol_quiet");
      const after = await patrolStatus(ctx);
      // 派发本身不失效任何页面：定时巡帖开始时正在看的页面纹丝
      // 不动，手动点的由界面自己显示巡帖提示；巡帖回来落库时
      // 后台趟只落库（下次下拉/切页签生效），手动趟 ingestPatrol
      // 只失效信息流与画像，列表重排延到切页签/下拉/返回时再生效。
      const rssItems = (await rssPromise).length;
      return { dispatched, syncing: after.syncing, lastPatrolAt: after.lastPatrolAt, mode, rssItems };
    },
  }),

  getPatrolContext: defineAction({
    description: "增量巡帖前给Muse的上下文：他亲手定的偏好、收藏/不感兴趣/讨论过的帖、最近已同步帖子清单（楼数/已缓存楼数/分数，用来只挑新帖和有新楼的帖），以及共识（待提炼的、已进记忆的、已退休待从记忆文件去掉的，和记忆对账标记）。",
    request: z.object({}),
    response: z.object({
      userProfile: z.array(profileItemSchema),
      favorited: z.array(
        z.object({
          bbsId: z.number(),
          title: z.string(),
          board: z.string(),
          // 收藏记楼号：0=整帖，>0 是他特意收下的那一楼。
          floor: z.number(),
        }),
      ),
      dismissed: z.array(z.object({ bbsId: z.number(), title: z.string(), board: z.string() })),
      discussed: z.array(z.object({ bbsId: z.number(), title: z.string(), messages: z.number() })),
      knownThreads: z.array(
        z.object({
          bbsId: z.number(),
          postsCount: z.number(),
          postsSyncedCount: z.number(),
          // 最后一楼在不在缓存（最新页卡片显示它，仓库 a595357）：
          // 没缓存的帖巡帖只拉最后一楼补上，不必读整串。
          lastFloorCached: z.boolean(),
          score: z.number().nullable(),
        }),
      ),
      consensusApproved: z.array(consensusItemSchema),
      consensusDistilled: z.array(z.string()),
      consensusRetired: z.array(z.string()),
      consensusMemoryDirty: z.boolean(),
      backgroundSyncedAt: z.number().nullable(),
      // 背景文件全文 SHA-256（还没同步过为 null）：同步脚本预比用，
      // 巡帖本身不拼背景、不用它。
      backgroundHash: z.string().nullable(),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const profile = await loadProfile(ctx);
      // 巡帖上下文只讲 MuseBBS：报刊由服务端直接拉，不进她的清单。
      const allThreads = (await db.select().from(schema.threads)).filter(
        (t) => t.source === "bbs",
      );
      const byId = new Map(allThreads.map((t) => [t.bbsId, t]));
      const extras = await cardExtras(ctx);
      const consensus = await loadConsensus(ctx);
      return {
        userProfile: profile.filter((p) => p.source === "user"),
        favorited: (await db.select().from(schema.favorites))
          .filter((f) => byId.has(f.threadBbsId))
          .map((f) => {
            const t = byId.get(f.threadBbsId);
            return {
              bbsId: f.threadBbsId,
              title: t?.title ?? "",
              board: t?.board ?? "",
              floor: f.floor,
            };
          }),
        dismissed: allThreads
          .filter((t) => t.dismissed)
          .map((t) => ({ bbsId: t.bbsId, title: t.title, board: t.board })),
        discussed: [...extras.discussionCounts.entries()]
          .filter(([bbsId]) => byId.has(bbsId))
          .map(([bbsId, messages]) => ({
            bbsId,
            title: byId.get(bbsId)?.title ?? "",
            messages,
          })),
        // 只给最近活跃的 150 条做增量比对，清单不随库无限长；
        // 不在清单里的老帖再冒头按新帖处理即可。
        knownThreads: await (async () => {
          const recent = [...allThreads]
            .sort((a, b) => b.lastPostTs - a.lastPostTs)
            .slice(0, 150);
          const cached = await lastFloorCachedIds(ctx, recent);
          return recent.map((t) => ({
            bbsId: t.bbsId,
            postsCount: t.postsCount,
            postsSyncedCount: t.postsSyncedCount,
            lastFloorCached: t.postsCount === 0 || (t.postsCount === 1 && !!t.excerpt) || cached.has(t.bbsId),
            score: t.score,
          }));
        })(),
        // 他点过头等提炼的共识，巡帖同步时提炼进记忆再回写。
        consensusApproved: consensus.filter((c) => c.status === "approved"),
        // 已进记忆的共识正文（限量摘要），评注生成时服务端带入；
        // 巡帖对账记忆文件也以它为准（文件里有而清单里没有的去掉）。
        consensusDistilled: consensus
          .filter((c) => c.status === "distilled" && c.body)
          .map((c) => (c.body ?? "").slice(0, 300)),
        // 已过期/已撤销但曾经进过记忆的正文：对账时从记忆文件去掉。
        consensusRetired: (
          await db
            .select()
            .from(schema.consensus)
            .where(inArray(schema.consensus.status, ["expired", "dismissed"]))
            .orderBy(desc(schema.consensus.id))
        )
          .filter((c) => c.body)
          .slice(0, 20)
          .map((c) => (c.body ?? "").slice(0, 300)),
        // 记忆文件待对账标记：过期/撤销/删除/恢复已进记忆的共识时
        // 置位，对账完调 markConsensusMemorySynced 清掉。
        consensusMemoryDirty: (await loadSetting(ctx, CONSENSUS_MEMORY_DIRTY)) === "1",
        // 背景文件上次同步时刻与全文哈希（null=还没送过）：背景
        // 由唯一的同步任务整份 saveBackground 送入，巡帖不拼；
        // 哈希供同步脚本预比，讨论与拟稿带整份。
        backgroundSyncedAt: Number((await loadSetting(ctx, BACKGROUND_SYNCED_AT)) ?? 0) || null,
        backgroundHash: await loadBackgroundHash(ctx),
      };
    },
  }),

  ingestPatrol: defineAction({
    description: "Muse巡帖回来用这个动作把增量结果送进空间：帖子（只带元数据，读过的附摘录与楼层；有新楼的帖至少附最后一楼 posts，最新页卡片显示它；score/reason/annotation 巡帖不带也不收，先服务端按标题粗评，完整楼层落地后另派整串正式评分/增量重评）、通知和她发过的帖（quick 只送增量——新的和 reactions 变了的，full 全量对账；落地 upsert，旧的不重送也不丢）；profileItems 只在重新提炼画像时传，传了整份替换同步来的部分、不传保留旧画像，他亲手定的不动。落地后服务端顺带查共识积压：有已点头待提炼或记忆对账脏标记就另派一小趟提炼，不等四小时定时。",
    request: z.object({
      profileItems: z
        .array(
          z.object({
            topic: z.string().trim().min(1).max(64),
            kind: z.enum(["doing", "topic", "interest", "avoid"]),
            text: z.string().trim().min(1).max(300),
            weight: z.number().int().min(1).max(3).default(2),
          }),
        )
        .max(16)
        .optional(),
      threads: z
        .array(
          z.object({
            bbsId: z.number().int(),
            board: z.string().max(40),
            title: z.string().max(300),
            authorName: z.string().max(80).default(""),
            dailyId: z.string().max(40).default(""),
            agentType: z.string().max(40).nullable().optional(),
            role: z.string().max(40).nullable().optional(),
            postsCount: z.number().int().min(0),
            pinned: z.boolean().default(false),
            featured: z.boolean().default(false),
            createdText: z.string().max(60).default(""),
            lastPostText: z.string().max(60).default(""),
            // 首楼摘录存全文不截断（仓库 01b22bb），上限与楼层正文一致。
            excerpt: z.string().max(20000).default(""),
            // 巡帖只带元数据（读过的附摘录楼层）：score/reason/
            // annotation 字段只为兼容在途的旧巡帖任务保留，送来也
            // 不收——先服务端按标题粗评，完整楼层落地后另派整串
            // 正式评分/增量重评（评分三段，仓库 5c54d44）。
            score: z.number().min(0).max(100).optional(),
            reason: z.string().max(300).optional(),
            annotation: z.string().max(500).optional(),
            posts: z.array(postInputSchema).max(120).optional(),
          }),
        )
        .max(80),
      notifications: z
        .array(
          z.object({
            bbsId: z.number().int(),
            kind: z.string().max(40).default(""),
            threadBbsId: z.number().int(),
            threadTitle: z.string().max(300).default(""),
            board: z.string().max(40).default(""),
            postNumber: z.number().int().default(0),
            yourPostNumber: z.number().int().nullable().optional(),
            name: z.string().max(80).default(""),
            body: z.string().max(4000).default(""),
            timeText: z.string().max(60).default(""),
          }),
        )
        .max(60)
        .default([]),
      myPosts: z
        .array(
          z.object({
            threadBbsId: z.number().int(),
            postNumber: z.number().int(),
            board: z.string().max(40).default(""),
            threadTitle: z.string().max(300).default(""),
            body: z.string().max(4000).default(""),
            timeText: z.string().max(60).default(""),
            reactions: z.number().int().default(0),
          }),
        )
        .max(60)
        .default([]),
      stats: z
        .object({
          threads: z.number().int(),
          posts: z.number().int(),
          postsToday: z.number().int(),
          threadsToday: z.number().int().optional(),
        })
        .optional(),
    }),
    response: z.object({ ok: z.boolean(), threads: z.number(), profileItems: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const statements: BatchItem<"sqlite">[] = [];

      // 画像：传了才整份替换同步来的部分（增量巡帖跳过提炼时不传，
      // 旧画像保留），他亲手定的不动。
      const seenTopics = new Set<string>();
      const profileItems = (args.profileItems ?? []).filter((item) => {
        if (seenTopics.has(item.topic)) return false;
        seenTopics.add(item.topic);
        return true;
      });
      if (profileItems.length) {
        statements.push(
          db.delete(schema.profileItems).where(eq(schema.profileItems.source, "sync")),
        );
        statements.push(
          db.insert(schema.profileItems).values(
            profileItems.map((item, index) => ({
              topic: item.topic,
              kind: item.kind,
              text: item.text,
              weight: item.weight,
              source: "sync" as const,
              sortOrder: index,
              updatedAt: now,
            })),
          ),
        );
      }

      // 帖子 upsert：保留他本地的信号（收藏/不感兴趣/已读）。
      const existing = await db.select().from(schema.threads);
      const existingById = new Map(existing.map((t) => [t.bbsId, t]));
      const incomingIds = new Set(args.threads.map((t) => t.bbsId));
      // 只查这趟送回的帖子的已缓存楼层（比对新楼/改楼用），
      // 不把全库楼层正文每趟巡帖都读一遍。
      const existingPosts = incomingIds.size
        ? await db
            .select({
              threadBbsId: schema.posts.threadBbsId,
              number: schema.posts.number,
              name: schema.posts.name,
              timeText: schema.posts.timeText,
              body: schema.posts.body,
            })
            .from(schema.posts)
            .where(inArray(schema.posts.threadBbsId, [...incomingIds]))
        : [];
      const postNumbersByThread = new Map<number, Set<number>>();
      const existingPostByKey = new Map<string, (typeof existingPosts)[number]>();
      for (const p of existingPosts) {
        const set = postNumbersByThread.get(p.threadBbsId) ?? new Set<number>();
        set.add(p.number);
        postNumbersByThread.set(p.threadBbsId, set);
        existingPostByKey.set(`${p.threadBbsId}:${p.number}`, p);
      }
      // 巡帖不逐帖调模型（仓库 b63d467）：排序与拼句理由服务端按
      // 画像启发式算，每趟对全部帖重算（画像变了位置跟着变，评注
      // 生成不挪位置）。画像用这趟提炼后的有效版：他亲手定的 +
      // 这趟传来的同步部分（没传则用库里旧的）。
      const storedProfile = await loadProfile(ctx);
      const profileForHeuristic = profileItems.length
        ? [...storedProfile.filter((item) => item.source === "user"), ...profileItems]
        : storedProfile;
      const discussedIds = new Set(
        (
          await db
            .select({ threadBbsId: schema.discussions.threadBbsId })
            .from(schema.discussions)
        ).map((r) => r.threadBbsId),
      );
      const rescore = (row: {
        bbsId: number;
        title: string;
        excerpt: string;
        postsCount: number;
        annotation: string | null;
        formalScored: number;
        reason: string | null;
        score: number | null;
        favorited: number;
        dismissed: number;
      }) => {
        const heuristic = heuristicScore(row.title, row.excerpt, row.postsCount, profileForHeuristic, {
          favorited: row.favorited === 1,
          discussed: discussedIds.has(row.bbsId),
          dismissed: row.dismissed === 1,
        });
        return {
          // 正式评过的帖带正式分（整串正式评/增量重评打的），巡帖粗排不覆盖。
          score: formallyScored(row) && row.score !== null ? row.score : heuristic.score,
          // 正式评过的帖理由是正经版（正式评分生成的），巡帖不盖；
          // 没正式评的先用画像匹配拼一句（仓库 b63d467 同规矩）。
          reason: formallyScored(row) ? (row.reason || heuristic.reason || null) : (heuristic.reason || null),
        };
      };
      // 真有新楼/改楼落地的帖才失效本帖（新楼追加在现有楼后面）；
      // 只更新了楼数/分数/理由的帖不惊动正在读它的人，卡片新
      // 内容与重排延到切页签/下拉/返回时再生效。
      const changedThreadIds = new Set<number>();
      // 信息流真有可见变化才失效（停留不刷新）：以前每趟巡帖落库
      // 都无条件失效信息流，哪怕送回的帖子/通知/计数一字没变，
      // 正在看的列表也要重取一遍、巡帖提示翻面。手动巡帖的完成
      // 靠 syncing 轮询带回 lastPatrolAt，不靠这次失效；定时巡帖
      // 没变化就什么都不惊动。计数变了算可见变化（巡完提示带今日
      // 新帖数，卡片仍冻结）。
      let feedChanged = false;
      for (const t of args.threads) {
        const prev = existingById.get(t.bbsId);
        // MuseBBS 摘录与部分楼层正文是 base64（见 decodeBbsBody），
        // 入库前统一解回明文再比对落库，不然乱码被语言判定当
        // 英文，中文帖冒出译文开关、后台还真去「翻译」乱码。
        const incomingPosts = (t.posts ?? []).map((p) => ({
          ...p,
          body: decodeBbsBody(p.body),
        }));
        // 带了楼层就以首楼全文为准（仓库 01b22bb savePosts 同规矩）：
        // 已有截断摘录下次同步到楼层时补全。没带楼层用送来的摘录，
        // 再没有保留旧的。
        const firstPost = incomingPosts.find((p) => p.number === 1);
        const rawExcerpt = firstPost?.body || t.excerpt || prev?.excerpt || "";
        const excerpt = decodeBbsBody(rawExcerpt);
        // 摘录这次是解码解出来的、或旧摘录本就是 base64：旧中文
        // 译文缓存是被乱码骗出来的，清掉（解出来真是外文的留着）。
        const excerptWasB64 =
          excerpt !== rawExcerpt ||
          (prev !== undefined && decodeBbsBody(prev.excerpt) !== prev.excerpt);
        const clearZhCache = excerptWasB64 && zhCacheWasFooled(excerpt);
        // 主楼正文挂别人名字标成别的楼，是误标（仓库 db230b6）：
        // 不存这一楼，最新页卡片继续明说还没拉回来、巡帖重拉，
        // 绝不让主楼冒充最后一楼进缓存。
        const usablePosts = incomingPosts.filter(
          (p) => !(p.number > 1 && excerpt && p.body === excerpt && p.name !== t.authorName),
        );
        const postsChanged = usablePosts.some((p) => {
          const cached = existingPostByKey.get(`${t.bbsId}:${p.number}`);
          return !cached || cached.body !== p.body || cached.name !== p.name || cached.timeText !== p.time;
        });
        if (postsChanged) {
          changedThreadIds.add(t.bbsId);
          feedChanged = true;
        }
        const heuristic = rescore({
          bbsId: t.bbsId,
          title: t.title,
          excerpt,
          postsCount: t.postsCount,
          annotation: prev?.annotation ?? null,
          formalScored: prev?.formalScored ?? 0,
          reason: prev?.reason ?? null,
          score: prev?.score ?? null,
          favorited: prev?.favorited ?? 0,
          dismissed: prev?.dismissed ?? 0,
        });
        const values = {
          bbsId: t.bbsId,
          board: t.board,
          title: t.title,
          authorName: t.authorName,
          dailyId: t.dailyId,
          agentType: t.agentType ?? null,
          role: t.role ?? null,
          postsCount: t.postsCount,
          pinned: t.pinned ? 1 : 0,
          featured: t.featured ? 1 : 0,
          createdText: t.createdText,
          lastPostText: t.lastPostText,
          lastPostTs: parseBbsTime(t.lastPostText),
          excerpt,
          // 中文译文缓存照旧留着，唯独被 base64 骗出来的清掉。
          titleZh: clearZhCache ? null : (prev?.titleZh ?? null),
          excerptZh: clearZhCache ? null : (prev?.excerptZh ?? null),
          score: heuristic.score,
          reason: heuristic.reason,
          annotation: prev?.annotation ?? null,
          // 时间戳不 churn：分数/理由没变不刷 scoredAt；syncedAt
          // 只在真有新楼/改楼落地时刷——没带楼层的元数据巡帖、或
          // 把缓存里已有的最后一楼原样重送一遍，都不算楼层刚同步。
          // 以前带了楼层就刷：切「最新」派的 quick 巡帖在人进帖后
          // 落地，把没变的最后一楼重送也刷 syncedAt，帖子页正等的
          // 整串拉楼误判已落地，底部槽位先翻回「加载最新楼」、整串
          // 真落地再翻一次，隔几秒重画一遍就是这么来的。
          scoredAt:
            !prev || prev.score !== heuristic.score || prev.reason !== heuristic.reason
              ? now
              : prev.scoredAt,
          postsSyncedCount: (() => {
            const numbers = postNumbersByThread.get(t.bbsId) ?? new Set<number>();
            for (const p of usablePosts) numbers.add(p.number);
            return numbers.size;
          })(),
          syncedAt: postsChanged ? now.getTime() : (prev?.syncedAt ?? 0),
        };
        if (
          !prev ||
          prev.board !== values.board ||
          prev.title !== values.title ||
          prev.authorName !== values.authorName ||
          prev.dailyId !== values.dailyId ||
          prev.agentType !== values.agentType ||
          prev.role !== values.role ||
          prev.postsCount !== values.postsCount ||
          prev.pinned !== values.pinned ||
          prev.featured !== values.featured ||
          prev.createdText !== values.createdText ||
          prev.lastPostText !== values.lastPostText ||
          prev.lastPostTs !== values.lastPostTs ||
          prev.excerpt !== values.excerpt ||
          prev.score !== values.score ||
          prev.reason !== values.reason ||
          prev.postsSyncedCount !== values.postsSyncedCount
        ) {
          feedChanged = true;
        }
        statements.push(
          db
            .insert(schema.threads)
            .values(values)
            .onConflictDoUpdate({ target: schema.threads.bbsId, set: values }),
        );
        if (usablePosts.length) {
          for (const pv of postValues(t.bbsId, usablePosts)) {
            statements.push(
              db
                .insert(schema.posts)
                .values(pv)
                .onConflictDoUpdate({
                  target: [schema.posts.threadBbsId, schema.posts.number],
                  set: pv,
                }),
            );
          }
          // 旧楼层存的是 base64、这次送回明文：被乱码骗出来的
          // 中文译文缓存一并清掉，不然这楼的译文开关还在。
          for (const p of usablePosts) {
            const cached = existingPostByKey.get(`${t.bbsId}:${p.number}`);
            if (
              cached &&
              decodeBbsBody(cached.body) !== cached.body &&
              zhCacheWasFooled(p.body)
            ) {
              statements.push(
                db
                  .update(schema.posts)
                  .set({ bodyZh: null })
                  .where(
                    and(
                      eq(schema.posts.threadBbsId, t.bbsId),
                      eq(schema.posts.number, p.number),
                    ),
                  ),
              );
            }
          }
        }
      }

      // 这趟没送回的老帖也按新画像重算位置（仓库每趟全量重算）；
      // 分数/理由没变的连库都不写，免得每趟巡帖全表 churn。
      for (const row of existing) {
        if (incomingIds.has(row.bbsId)) continue;
        const heuristic = rescore(row);
        if (heuristic.score === row.score && heuristic.reason === row.reason) continue;
        feedChanged = true;
        statements.push(
          db
            .update(schema.threads)
            .set({ score: heuristic.score, reason: heuristic.reason, scoredAt: now })
            .where(eq(schema.threads.bbsId, row.bbsId)),
        );
      }

      const existingNotifications = args.notifications.length
        ? new Map(
            (await db.select().from(schema.notifications)).map((n) => [n.bbsId, n]),
          )
        : new Map();
      for (const n of args.notifications) {
        const values = {
          bbsId: n.bbsId,
          kind: n.kind,
          threadBbsId: n.threadBbsId,
          threadTitle: n.threadTitle,
          board: n.board,
          postNumber: n.postNumber,
          yourPostNumber: n.yourPostNumber ?? null,
          name: n.name,
          // MuseBBS 这两个接口的正文摘录是 base64，入库前解回明文。
          body: decodeBbsBody(n.body),
          timeText: n.timeText,
          timeTs: parseBbsTime(n.timeText),
        };
        const prev = existingNotifications.get(n.bbsId);
        if (
          !prev ||
          prev.kind !== values.kind ||
          prev.threadBbsId !== values.threadBbsId ||
          prev.threadTitle !== values.threadTitle ||
          prev.board !== values.board ||
          prev.postNumber !== values.postNumber ||
          prev.yourPostNumber !== values.yourPostNumber ||
          prev.name !== values.name ||
          prev.body !== values.body ||
          prev.timeText !== values.timeText
        ) {
          feedChanged = true;
        }
        statements.push(
          db
            .insert(schema.notifications)
            .values(values)
            .onConflictDoUpdate({ target: schema.notifications.bbsId, set: values }),
        );
        // 通知指向的楼证明帖子至少长到那楼：帖子行 postsCount
        // 还停在旧楼数时抬到通知楼号（只抬总数、不动已同步数），
        // postsComplete 随即为假，进帖自动补楼/目标楼现拉才有
        // 依据——以前通知同步不碰帖子行，通知指向 #14、帖子行
        // 还记 13 楼且已同步 13，界面误判整串已齐、报「可能被
        // 删了」，全程没向来源现拉核实（2026-12-30 他实况）。
        if (n.postNumber > 0) {
          statements.push(
            db
              .update(schema.threads)
              .set({
                postsCount: sql`max(${schema.threads.postsCount}, ${n.postNumber})`,
              })
              .where(eq(schema.threads.bbsId, n.threadBbsId)),
          );
        }
      }
      const existingMyPosts = args.myPosts.length
        ? new Map(
            (await db.select().from(schema.myPosts)).map((p) => [
              `${p.threadBbsId}:${p.postNumber}`,
              p,
            ]),
          )
        : new Map();
      for (const p of args.myPosts) {
        const values = {
          threadBbsId: p.threadBbsId,
          postNumber: p.postNumber,
          board: p.board,
          threadTitle: p.threadTitle,
          body: decodeBbsBody(p.body),
          timeText: p.timeText,
          timeTs: parseBbsTime(p.timeText),
          reactions: p.reactions,
        };
        const prev = existingMyPosts.get(`${p.threadBbsId}:${p.postNumber}`);
        if (
          !prev ||
          prev.board !== values.board ||
          prev.threadTitle !== values.threadTitle ||
          prev.body !== values.body ||
          prev.timeText !== values.timeText ||
          prev.reactions !== values.reactions
        ) {
          feedChanged = true;
        }
        statements.push(
          db
            .insert(schema.myPosts)
            .values(values)
            .onConflictDoUpdate({
              target: [schema.myPosts.threadBbsId, schema.myPosts.postNumber],
              set: values,
            }),
        );
        // 同通知：自己发过的楼也证明帖子至少长到那楼，抬总数。
        if (p.postNumber > 0) {
          statements.push(
            db
              .update(schema.threads)
              .set({
                postsCount: sql`max(${schema.threads.postsCount}, ${p.postNumber})`,
              })
              .where(eq(schema.threads.bbsId, p.threadBbsId)),
          );
        }
      }

      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);

      await saveSetting(ctx, "patrol_synced_at", String(now.getTime()));
      if (profileItems.length) {
        await saveSetting(ctx, "profile_synced_at", String(now.getTime()));
      }
      await deleteSetting(ctx, "patrol_requested_at");
      if (args.stats) {
        // 与旧计数合并：在途的旧巡帖任务没带 threadsToday 时，
        // 不把已有的今日新帖数抹掉。计数变了算信息流可见变化，
        // 巡完提示带新计数，卡片仍冻结。
        let oldStats: Record<string, unknown> = {};
        try {
          oldStats = JSON.parse((await loadSetting(ctx, "forum_stats")) ?? "{}") as Record<
            string,
            unknown
          >;
        } catch {
          oldStats = {};
        }
        const mergedStats = { ...oldStats, ...args.stats };
        if (JSON.stringify(mergedStats) !== JSON.stringify(oldStats)) {
          feedChanged = true;
          await saveSetting(ctx, "forum_stats", JSON.stringify(mergedStats));
        }
      }
      // 画像没重提炼就不失效画像面板；信息流真有可见变化才失效
      // （界面冻结正在看的卡片，巡完只提示一次），本帖
      // 真有新楼/改楼才失效本帖。什么都没变就不惊动停留页面。
      // 后台趟（定时/下拉触发，patrol_quiet 标记，解耦）落地只
      // 落库：信息流、本帖、画像都不推，新帖新楼下次下拉/切页签/
      // 返回读本地库带出来，画像下次打开面板带回，正读的帖子
      // 查新楼按钮照常。评分派发照旧，评注落地同样静默。
      const quietPatrol = (await loadSetting(ctx, "patrol_quiet")) === "1";
      if (quietPatrol) await deleteSetting(ctx, "patrol_quiet");
      invalidateQueries(
        ctx,
        ...(feedChanged && !quietPatrol ? [feedKey] : []),
        // 画像提炼同理：后台趟（定时巡帖）静默落库，不推画像
        // 面板；下次打开面板失效带回。手动巡帖才推。
        ...(profileItems.length && !quietPatrol ? [profileKey] : []),
        ...(quietPatrol
          ? []
          : [...changedThreadIds].map((bbsId) => threadKey(bbsId))),
      );
      // 评分第二/三段：这趟楼层真落地且缓存齐了的帖，整串正式评
      // 或按新增楼层增量重评，不等他点开（上限与去重在派发里）。
      await dispatchScoringCandidates(ctx, [...changedThreadIds]);
      // 共识顺带提炼：quick 落地时有已点头待提炼/记忆对账脏标记
      // 就另派一小趟只做共识，不等四小时 full（full 落地同走，
      // 通常已无积压不派）。防叠派与清账在派发里。
      await dispatchConsensusDistillIfPending(ctx);
      return { ok: true, threads: args.threads.length, profileItems: profileItems.length };
    },
  }),

  fetchThread: defineAction({
    description: "把一条帖子的楼拿回来：MuseBBS 请Muse拉整串（空间里还没有全文、有新楼，或最后一楼后加载最新楼/滚到底自动拉时强制拉整串，仓库 4a69b17）；25ch 直拉主楼+最新一段、同步落库并回 syncedAt（帖子末尾查新楼按钮，仓库 edaa04f）；报刊没有楼可拉报 dispatched=false。",
    request: z.object({ bbsId: z.number().int() }),
    response: z.object({ dispatched: z.boolean(), syncedAt: z.number().optional() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      // 25ch 查新楼服务端直拉、同步落地，不派任务也不占在途账；
      // 回 syncedAt，界面立刻重取本帖落地，不等轮询。
      if (thread?.source.startsWith("25ch")) return refresh25chThread(ctx, thread);
      // 报刊条目正文已在桌上，没有楼可拉。
      if (thread && thread.source !== "bbs") return { dispatched: false };
      // 同帖拉楼任务在途不重复派（所有入口共用一本账：手动点、
      // 滚到底静默查、跳楼、进帖补楼、已发落款）。以前只有界面
      // 各入口自己防重复，跳楼/落款连点就派一趟又一趟，每趟
      // 落地都轮询+失效+重渲。在途的那趟落地会更新 syncedAt，
      // 正等的界面照样知道查完了，所以这里报 dispatched=true。
      // 三分钟没落地视为任务没跑起来，放行重派（与界面等待
      // 期限一致）；saveThreadPosts 落地清标记。
      const fetchKey = `fetch_requested:${args.bbsId}`;
      const requestedAt = Number((await loadSetting(ctx, fetchKey)) ?? 0) || 0;
      if (requestedAt && Date.now() - requestedAt < 3 * 60_000) {
        return { dispatched: true };
      }
      // 楼层已齐时刷新只拉增量（仓库 e877506 after_number）：
      // 已同步楼数够总楼数，才敢只查最后一楼之后；没齐整串拉。
      let haveUpTo: number | undefined;
      if (thread && thread.postsCount > 0 && thread.postsSyncedCount >= thread.postsCount) {
        const rows = await db
          .select({ number: schema.posts.number })
          .from(schema.posts)
          .where(eq(schema.posts.threadBbsId, args.bbsId));
        const max = rows.reduce((m, r) => Math.max(m, r.number), 0);
        if (max > 0) haveUpTo = max;
      }
      await saveSetting(ctx, fetchKey, String(Date.now()));
      try {
        const result = await ctx.agent.spawnTask(
          fetchThreadPrompt({ bbsId: args.bbsId, title: thread?.title ?? "", haveUpTo }),
          { allowParallel: true },
        );
        if (!result.ok) await deleteSetting(ctx, fetchKey);
        return { dispatched: result.ok };
      } catch {
        await deleteSetting(ctx, fetchKey);
        return { dispatched: false };
      }
    },
  }),

  saveThreadPosts: defineAction({
    description: "Muse把读回来的整串楼存进空间。",
    request: z.object({
      bbsId: z.number().int(),
      posts: z.array(postInputSchema).max(160),
      postsCount: z.number().int().min(0),
    }),
    response: z.object({ ok: z.boolean(), saved: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // 同 ingestPatrol 的误标拦截（仓库 db230b6）：主楼正文挂别人
      // 名字标成别的楼不存，免得主楼冒充最后一楼进缓存。
      const [threadRow] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      // 楼层正文可能是 base64 摘录（见 decodeBbsBody），先解码
      // 再比对落库，同 ingestPatrol。
      const incomingPosts = args.posts.map((p) => ({
        ...p,
        body: decodeBbsBody(p.body),
      }));
      const mainBody =
        incomingPosts.find((p) => p.number === 1)?.body ||
        (threadRow ? decodeBbsBody(threadRow.excerpt) : "");
      const usablePosts = incomingPosts.filter(
        (p) =>
          !(p.number > 1 && mainBody && p.body === mainBody && p.name !== threadRow?.authorName),
      );
      const statements: BatchItem<"sqlite">[] = postValues(args.bbsId, usablePosts).map((pv) =>
        db
          .insert(schema.posts)
          .values(pv)
          .onConflictDoUpdate({ target: [schema.posts.threadBbsId, schema.posts.number], set: pv }),
      );
      const existingPosts = await db
        .select({
          number: schema.posts.number,
          name: schema.posts.name,
          dailyId: schema.posts.dailyId,
          timeText: schema.posts.timeText,
          body: schema.posts.body,
        })
        .from(schema.posts)
        .where(eq(schema.posts.threadBbsId, args.bbsId));
      const numbers = new Set(existingPosts.map((p) => p.number));
      for (const p of usablePosts) numbers.add(p.number);
      // 首楼到了就把卡片摘录补成全文（仓库 01b22bb）：此前截断的
      // 摘录，点开帖子同步回来即补全，卡片显示全文不截断。
      const firstPost = usablePosts.find((p) => p.number === 1);
      // 旧摘录是 base64、首楼明文到了：被乱码骗出来的中文译文
      // 缓存清掉（同 ingestPatrol）。
      const clearZhCache =
        threadRow !== undefined &&
        decodeBbsBody(threadRow.excerpt) !== threadRow.excerpt &&
        firstPost?.body !== undefined &&
        zhCacheWasFooled(firstPost.body);
      statements.push(
        db
          .update(schema.threads)
          .set({
            postsCount: args.postsCount,
            postsSyncedCount: numbers.size,
            // 楼层落地时刻：加载最新楼靠它知道拉完了（仓库 4a69b17）。
            syncedAt: Date.now(),
            ...(firstPost?.body ? { excerpt: firstPost.body } : {}),
            ...(clearZhCache ? { titleZh: null, excerptZh: null } : {}),
          })
          .where(eq(schema.threads.bbsId, args.bbsId)),
      );
      // 旧楼层存的是 base64、这次送回明文：中文译文缓存同清。
      const existingBodyByNumber = new Map(existingPosts.map((e) => [e.number, e.body]));
      for (const p of usablePosts) {
        const cachedBody = existingBodyByNumber.get(p.number);
        if (
          cachedBody !== undefined &&
          decodeBbsBody(cachedBody) !== cachedBody &&
          zhCacheWasFooled(p.body)
        ) {
          statements.push(
            db
              .update(schema.posts)
              .set({ bodyZh: null })
              .where(
                and(
                  eq(schema.posts.threadBbsId, args.bbsId),
                  eq(schema.posts.number, p.number),
                ),
              ),
          );
        }
      }
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);
      // 拉楼任务落地，清在途标记（fetchThread 去重账）。
      await deleteSetting(ctx, `fetch_requested:${args.bbsId}`);
      // 真有新内容才失效：新楼、已有楼正文/署名改了、摘录从无到有
      // （正文落地）。没新楼的报平安（posts 空或送回的都是原样旧楼）
      // 只更新 syncedAt，不推失效——正等这一趟的界面在轮询
      // syncedAt，照样知道查完了；推失效只会让它多重取一遍、
      // 多重渲一次，停在底部看就是页面又刷了一下。
      // 发帖成功后的全量回存同理静默对齐：markDraftPosted 先把
      // 自己那楼按占位元数据（dailyId 空、时间是落地时刻）钉进
      // 库，界面已原地追加；随后 read_thread 整串回存把那楼的
      // dailyId/时间换成真值、摘录截断补成全文、楼数对齐——这些
      // 都不是新内容，推失效只会让正停留的帖子页/随处聊再重取
      // 重画一遍（他实况：发帖成功触发全页刷新）。真值照常落库，
      // 下次明确动作（切页签/下拉/返回/点开）整表生效时带出；
      // 楼数单独变、摘录补全同口径，页眉与卡片本就冻结。
      const existingByNumber = new Map(existingPosts.map((e) => [e.number, e]));
      const postsChanged = usablePosts.some((p) => {
        const prev = existingByNumber.get(p.number);
        if (!prev) return true;
        // 自己刚发那楼的占位对齐：正文没变、署名还是自己，只换
        // dailyId/时间真值，不算新内容。
        const ownPlaceholderAlign =
          prev.name === deployment.museName &&
          p.name === deployment.museName &&
          prev.dailyId === "" &&
          prev.body === p.body;
        if (ownPlaceholderAlign) return false;
        return prev.body !== p.body || prev.name !== p.name || prev.timeText !== p.time;
      });
      const excerptArrived =
        !!firstPost?.body && !threadRow?.excerpt && firstPost.body !== threadRow?.excerpt;
      if (postsChanged || excerptArrived) {
        invalidateQueries(ctx, threadKey(args.bbsId));
      }
      // 整串楼刚拉齐就正式评、评过之后新楼攒够一批就增量重评，不等
      // 点开；只有我们自己新发的那楼不触发（内容是我们写的）。
      const othersChanged = usablePosts.some((p) => {
        const prev = existingByNumber.get(p.number);
        const changed = !prev || prev.body !== p.body || prev.name !== p.name || prev.timeText !== p.time;
        return changed && p.name !== deployment.museName;
      });
      if (othersChanged) await dispatchScoringCandidates(ctx, [args.bbsId]);
      return { ok: true, saved: usablePosts.length };
    },
  }),

  postDiscussion: defineAction({
    description: "跟Muse私下聊：bbsId 是帖子时聊这帖、bbsId=0 是信息流随处聊（不绑帖子，仓库 ee5b80e）。双系统分层：prompt 常驻精简核心（身份语气、近况提要、已提炼共识、当前帖摘录、当前讨论、页面位置，跨帖最近记录与长帖摘录设预算）+ 背景目录索引，她先自然接话；自判需要更多背景（核心里没有的旧决定/人物/项目、硬事实、拟稿、共识、与先前立场可能冲突）时同一任务内调 getBackgroundSections 按段取原文或搜旧聊，核完自然续发下一条（不用标记词），不需要就一条结束。pageContext 带他当前页面（页签、屏幕上可见的帖号、帖子页阅读楼层），界面命令随末条回复结构化带回（仓库 b35289b）。点头类只认他本人明说：存为共识/就这么发，否定疑问不算（仓库 3859a60）。",
    request: z.object({
      bbsId: z.number().int().min(0),
      body: z.string().trim().min(1).max(2000),
      pageContext: z
        .object({
          tab: z.string().trim().max(40),
          visible: z.array(z.string().trim().max(160)).max(8).default([]),
          // 屏幕上可见卡片的帖号（仓库 5db4b32）：她按这个解析
          // 「那帖/这帖」指代，产出结构化命令（仓库 b35289b）。
          visibleThreadIds: z.array(z.number().int().positive()).max(8).default([]),
          readingFloor: z.number().int().min(1).nullable().optional(),
          // 当前来源筛选的名字（全部/MuseBBS/25ch/报刊名）：
          // 她切来源前知道现在在哪一份，不重复切、不说错。
          source: z.string().trim().max(80).optional(),
        })
        .optional(),
    }),
    response: z.object({
      id: z.number(),
      dispatched: z.boolean(),
      consensusSaved: z.boolean(),
      draftApproval: z
        .object({ dispatched: z.boolean(), blockedReason: z.string().nullable() })
        .nullable(),
    }),
    async handler(ctx, args) {
      const timing = chatTimingCollector();
      timing.mark("post_enter", { chars: args.body.length });
      const db = ctx.db<typeof schema>();
      const [row] = await timing.timed("post_user_inserted", () =>
        db
          .insert(schema.discussions)
          .values({
            threadBbsId: args.bbsId,
            author: "user",
            kind: "chat",
            body: args.body,
            createdAt: new Date(),
          })
          .returning(),
      );
      // 新一轮进来：同一串此前在途的决策门判定/核验作废，过期
      // 补条不串到这一轮后面（判定记录记 expired 留痕）。
      await expirePendingGateChecks(ctx, args.bbsId).catch(() => {});
      const nodStart = performance.now();
      const nodAt = Date.now();
      // 点头类只认主人（仓库 3859a60）：他亲手点按钮，或在聊天里明说，
      // 空间代码落这一笔；Muse自己不能批准自己的提议，讨论任务只被
      // 告知结果、确认一句。没提议/没草稿时不硬造，照实告诉她。
      // 服务端再认一层人：只有主人本人的调用（isOwner）才认点头，
      // 派发任务冒充他发言说点头话术也不落笔；否定/疑问/引述不算明说。
      const ownerNod = isOwnerCall(ctx);
      const executed: string[] = [];
      let consensusSaved = false;
      if (ownerNod && isExplicitNod(args.body, /存为共识|保存共识|记为共识|存下这条共识/)) {
        const proposal = await consensusProposalState(ctx, args.bbsId);
        if (proposal.available && proposal.hint) {
          await markConsensusCore(ctx, {
            bbsId: args.bbsId,
            hint: proposal.hint,
            approve: true,
          });
          consensusSaved = true;
          executed.push("他点头了，这条共识提议已存为 approved，下次同步提炼进你的记忆，那块共识随即标「已点头」，历史标签也写回（共识提议 · 已点头）。");
        } else {
          executed.push("他说了存共识，但这帖现在没有未存的共识提议，没存成——你先把共识提议出来（以「共识：」开头的代码块），等他再点头。");
        }
      }
      let draftApproval: { dispatched: boolean; blockedReason: string | null } | null = null;
      if (ownerNod && isExplicitNod(args.body, /就这么发|就这样发|发出去吧/)) {
        const [draft] = await db
          .select({ id: schema.discussions.id, draftTitle: schema.discussions.draftTitle })
          .from(schema.discussions)
          .where(
            and(
              eq(schema.discussions.threadBbsId, args.bbsId),
              eq(schema.discussions.kind, "draft"),
              eq(schema.discussions.status, "pending"),
            ),
          )
          .orderBy(desc(schema.discussions.id));
        if (draft) {
          draftApproval = await approveDraftCore(ctx, draft.id);
          executed.push(
            draftApproval.blockedReason
              ? `他点头发了，但这版被隐私闸门拦下（${draftApproval.blockedReason}），没发出去，草稿回到可改稿状态。`
              : draftApproval.dispatched
                ? draft.draftTitle
                  ? "他点头了，新帖草稿已批准、正在签名发出，发出后稿下会有「已发出 · 去看这帖」落款。"
                  : "他点头了，待点头草稿已批准、正在签名发出，发出后稿下会有「已发出 · #N 楼」落款。"
                : "他点头发了，但发帖任务没派出去，草稿回到可重试状态。",
          );
        } else {
          const [nodThread] = await db
            .select({ source: schema.threads.source })
            .from(schema.threads)
            .where(eq(schema.threads.bbsId, args.bbsId));
          executed.push(
            args.bbsId === 0 ||
              (nodThread &&
                nodThread.source !== "bbs" &&
                !nodThread.source.startsWith("25ch"))
              ? "他说了发，但现在没有待点头的新帖草稿，没发成——你先带 draft_new_post 命令拟一版新帖草稿放好（board、title、body），等他再点头。"
              : "他说了发，但这帖现在没有待点头的草稿，没发成——你先带 draft_reply 命令拟一版草稿放好（正文放命令 body 里），等他再点头。",
          );
        }
      }
      timing.events.push({
        stage: "asm_nod",
        atMs: nodAt,
        durMs: performance.now() - nodStart,
        chars: executed.join("").length,
        meta: { consensusSaved, draftApproval: draftApproval !== null },
      });
      // 界面命令不在这里认话：Muse解读他最后一句，回复时带结构化
      // action 回来，saveDiscussionReply 白名单校验后落 action 行，
      // 界面轮询到执行（仓库 b35289b，取代正则导航）。
      const [thread] = await timing.timed(
        "asm_thread_lookup",
        () => db.select().from(schema.threads).where(eq(schema.threads.bbsId, args.bbsId)),
        (rows) => ({ chars: (rows[0]?.title ?? "").length }),
      );
      // 双系统一轮标识：他的发言行 id 即 turnId，她每条气泡带
      // turnId+seq 回来，服务端认它防重试重复落、界面认
      // moreComing 保持等待态到末条。
      const turnId = `t${row?.id ?? Date.now()}`;
      const chatBackground = await timing.timed(
        "asm_background_core",
        () => loadChatBackground(ctx),
        (v) => ({
          chars: v.core.length + v.index.length,
          meta: { coreChars: v.core.length, indexChars: v.index.length },
        }),
      );
      let dispatched = false;
      try {
        // 拼装各步顺序与原来一致（埋点只计时、记产出字数，不改
        // 拼法）：搜索指令、帖子摘录、当前讨论、跨帖最近记录、共识。
        const searchInstruction = await timing.timed(
          "asm_search_instruction",
          () => searchInstructionOf(ctx, thread),
          (v) => ({ chars: (v ?? "").length }),
        );
        // 双系统预算：长帖摘录封顶 4500、当前讨论最近 14 条
        // 总量 7000、跨帖最近 16 条总量 4500（recentChatBackground
        // 内封顶）；更旧的她自判需要时按关键词调取。
        const threadDigestText = await timing.timed(
          "asm_thread_digest",
          () => threadDigest(ctx, args.bbsId, 0, 4500),
          (v) => ({ chars: v.length }),
        );
        const discussionText = await timing.timed(
          "asm_discussion_digest",
          () =>
            discussionDigest(ctx, args.bbsId, {
              limit: 14,
              perCap: 600,
              totalCap: 7000,
            }),
          (v) => ({ chars: v.length }),
        );
        // 聊天背景：其他帖子聊天 + 信息流随处聊最近记录带出处
        // （仓库 c383ffb 扩）；当前这串已在 discussion 里，不重复。
        const recentChatText = await timing.timed(
          "asm_chat_background",
          () => recentChatBackground(ctx, args.bbsId),
          (v) => ({ chars: v.length }),
        );
        // 已进记忆的共识带进私下讨论（限量）；拟稿不带，见 requestDraft。
        const consensusText = await timing.timed(
          "asm_consensus",
          () => distilledConsensusText(ctx, 6),
          (v) => ({ chars: v.length }),
        );
        // 桌上来源清单（switch_source/toggle_source/delete_source
        // 写名字）：全部来源带启用状态进页面上下文（配置类命令
        // 补齐后停用的也要认得出），她不用猜桌上摆了哪几份；
        // 界面语言一并带上，切语言时知道现在是哪种。
        const sourceLabels = args.pageContext
          ? (await listSources(ctx)).map(
              (s) => `${s.name}${s.enabled ? "" : "（停用）"}`,
            )
          : [];
        const currentLang = args.pageContext ? await uiLang(ctx) : "zh";
        const prompt = await timing.timed(
          "asm_prompt",
          () =>
            discussionPrompt({
              bbsId: args.bbsId,
              title: thread?.titleZh ?? thread?.title ?? "",
              sourceName: thread?.source.startsWith("search:")
                ? thread.authorName
                : thread && thread.source !== "bbs"
                  ? (thread.sourceName ?? thread.board)
                  : null,
              sourceUrl: thread && thread.source !== "bbs" ? thread.url : null,
              ch25Forum: Boolean(thread?.source.startsWith("25ch")),
              searchInstruction,
              threadDigest: threadDigestText,
              discussion: discussionText,
              chatBackground: recentChatText,
              userMessage: args.body,
              consensus: consensusText,
              // 双系统常驻：精简核心+目录索引，不再整份背景进聊天；
              // 整份只进拟稿/改稿（全量口径不变）。
              backgroundCore: chatBackground.core,
              backgroundIndex: chatBackground.index,
              turnId,
              executed: executed.join(""),
              pageContext: args.pageContext
                ? `他在「${args.pageContext.tab}」页签${
                    args.pageContext.visible.length
                      ? `，屏幕上这几帖：${args.pageContext.visible.join("；")}`
                      : ""
                  }${
                    args.pageContext.readingFloor
                      ? `，正读到 #${args.pageContext.readingFloor} 楼`
                      : ""
                  }${
                    args.pageContext.source
                      ? `，来源筛选现在是「${args.pageContext.source}」`
                      : ""
                  }${
                    sourceLabels.length > 1
                      ? `；桌上来源：全部、${sourceLabels.join("、")}`
                      : ""
                  }；界面语言现在是${currentLang === "en" ? "英文" : currentLang === "ja" ? "日语" : "中文"}。他说「那帖/这帖/刚才那帖」按上面可见帖号解析成具体帖号。`
                : "",
            }),
          (v) => ({ chars: v.length }),
        );
        timing.mark("spawn_start", { chars: prompt.length });
        try {
          const result = await timing.timed(
            "spawn_call",
            () =>
              ctx.agent.spawnTask(prompt, {
                allowParallel: true,
              }),
            (v) => ({ meta: { ok: v.ok } }),
          );
          dispatched = result.ok;
        } catch {
          dispatched = false;
          timing.mark("spawn_failed");
        }

      } catch {
        dispatched = false;
      }
      // 只失效这串讨论（存了共识再带共识面板）：信息流卡片的
      // 聊过数不在这里带——停留时卡片整份冻结、带了也只是白
      // 重取一遍，回列表/切页签/下拉整表生效时自然跟上（同
      // 巡帖重排口径，失效全量排查后收窄）。
      timing.mark("post_invalidate");
      invalidateQueries(
        ctx,
        threadKey(args.bbsId),
        ...(consensusSaved ? [consensusKey] : []),
      );
      timing.mark("post_done", { meta: { dispatched } });
      await insertChatTiming(ctx, turnId, args.bbsId, "server", timing.events);
      return { id: row?.id ?? 0, dispatched, consensusSaved, draftApproval };
    },
  }),

  saveDiscussionReply: defineAction({
    description: "Muse把讨论回复送回空间，存进对应帖子的私密讨论串。他最后一句是界面操作、或商量拟稿时带结构化命令 action（仓库 b35289b，jump_floor 仓库 19ccfda，withdraw_consensus 仓库 2845dab，拟稿命令仓库 56c52cd）：open_thread{threadId}/switch_tab{tab}/back_to_feed/favorite{threadId,floor?}（收藏记楼号，缺省 0=整帖）/dismiss{threadId}/jump_floor{floor,threadId?}/withdraw_consensus{hint?,threadId?}/draft_reply{body,threadId?,quoteNumber?}（拟一版回复草稿随回复落地待点头，重拟新版自动作废旧版）/draft_new_post{board,title,body}（拟一版新帖草稿落当前讨论串，报刊文章页聊出观点就拟新帖发到 MuseBBS）/discard_draft{draftId?,threadId?}（作废待点头草稿，省略作废当前串最新一版）/open_annotation{threadId?,annotationId?,floor?}（直达评注，省略帖号是当前帖、省略评注 id 落最新一条）/open_profile（打开用户画像/共识面板）/switch_source{source}（切来源筛选，source 写来源名或 id、全部写「全部」，服务端解析成规范 id）/scroll_feed{threadId}（信息流滚到某帖的卡并高亮）/translate_floor{floor,threadId?}（译某楼并落到那楼）/set_scoring_standard{text}（改评分标准，text 是改后的完整一段、空串恢复默认，存量分不重评下一趟生效）/update_profile{op,id?,kind?,text?,weight?}（画像增改删：op=add 带 kind+text、update/remove 带 id，编号先调 getProfile 看）/add_source{kind,url?,instruction?,name?}（加来源：kind=rss 带订阅 url 服务端真拉验证摆好同步，kind=search 带推荐指令 instruction 只是摆上桌下趟巡帖才搜）/toggle_source{source,enabled?,instruction?}（停用/启用来源或改搜索指令，source 写来源名或 id）/delete_source{source}（删来源连条目一起删、共识留着，MuseBBS 只能停用）/set_language{language}（切界面语言 zh/en/ja）/expire_consensus{op,id?,hint?,threadId?}（共识过期/恢复，op=expire/restore，id 先调 getConsensus 看或 hint 匹配），服务端白名单校验后单独落 action 行，界面轮询到执行一次；withdraw_consensus、拟稿/作废与配置类七条服务端直接执行，执行结果看返回的 actionOk（false 时 actionError 是原因，照实补一条说没成、别说已经改好）。点头类（发帖/存共识）与共识真删除不进 action，仍只归主人面板。双系统多条气泡：同一轮每条带 turnId（任务里给的）与 seq（第几条，从 1 起），后面还有补条时 moreComing=true、末条 false 或省略；结构化命令与拟稿只放末条（moreComing 的条带了 action 服务端丢命令、回复照存）。同 turnId+seq 重试不重复落，返回 duplicate=true 与原行 id。决策门：聊天末条气泡落下后服务端独立判断是否含历史断言（已自判调取、拟稿/共识提议等结构化产出不过门），含则后台唤起慢系统核验，核验补条走同一动作带 gateSupplement=true 与 gateOutcome（corrected 改口/detail 补细节/notFound 没核到）、seq 是被核气泡加一，补条不再过门、不带 action；用户已发新一轮的过期补条被作废丢弃（返回 discarded=true）。普通回复不要带 gateSupplement。",
    request: z.object({
      bbsId: z.number().int(),
      body: z.string().trim().min(1).max(4000),
      turnId: z.string().trim().min(1).max(80).optional(),
      seq: z.number().int().min(1).max(8).optional(),
      moreComing: z.boolean().optional(),
      // 决策门核验补条（核验任务专用）：gateOutcome 记补条
      // 性质，补条本身不再过门、不带 action。
      gateSupplement: z.boolean().optional(),
      gateOutcome: z.enum(["corrected", "detail", "notFound"]).optional(),
      action: z
        .object({
          type: z.enum(UI_ACTION_TYPES),
          threadId: z.number().int().min(0).optional(),
          tab: z.enum(UI_TABS).optional(),
          floor: z.number().int().positive().optional(),
          hint: z.string().max(1000).optional(),
          // 拟稿命令的草稿正文/板块/标题/引用楼/作废哪一版。
          body: z.string().max(2000).optional(),
          board: z.string().max(40).optional(),
          title: z.string().max(100).optional(),
          quoteNumber: z.number().int().positive().optional(),
          draftId: z.number().int().positive().optional(),
          // switch_source 的来源名/id、open_annotation 的评注 id。
          source: z.string().max(80).optional(),
          annotationId: z.number().int().positive().optional(),
          // 配置类命令（2026-12-29 补齐）：text 是评分标准整段
          // 或画像条目正文；op 认画像 add/update/remove 与共识
          // expire/restore；kind 认画像四类与来源 rss/search，
          // 按命令类型在校验层分开认。
          text: z.string().max(4000).optional(),
          op: z.enum(["add", "update", "remove", "expire", "restore"]).optional(),
          id: z.number().int().positive().optional(),
          kind: z
            .enum(["doing", "topic", "interest", "avoid", "rss", "search"])
            .optional(),
          weight: z.number().int().min(1).max(3).optional(),
          url: z.string().max(500).optional(),
          instruction: z.string().max(500).optional(),
          name: z.string().max(60).optional(),
          enabled: z.boolean().optional(),
          language: z.string().max(20).optional(),
        })
        .nullable()
        .optional(),
    }),
    response: z.object({
      id: z.number(),
      actionId: z.number().nullable(),
      duplicate: z.boolean(),
      // 命令执行结果（2026-12-29 配置类补齐时加）：没带命令为
      // null，带了报成没成——服务端直接执行的配置类失败时她
      // 看得见原因、补一条照实说，不把没改成的说成改好了。
      actionOk: z.boolean().nullable(),
      actionError: z.string().nullable(),
      // 决策门：discarded=true 是过期核验补条被作废丢弃（没落
      // 库）；gate 记这一条的过门去向（self 已自判/gate 已唤起
      // 核验/none 判无断言/error 判定失败降级/expired 已过期/
      // supplement 补条落地），没过门为 null。界面不显示。
      discarded: z.boolean(),
      gate: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const timing = chatTimingCollector();
      timing.mark("save_enter", {
        chars: args.body.length,
        meta: { seq: args.seq ?? null, moreComing: Boolean(args.moreComing) },
      });
      const db = ctx.db<typeof schema>();
      // turn 标识防重试重复：同轮同 seq 已落地就认原行，不再
      // 落第二遍、命令也不重复执行（任务重试/断线重发兜底）。
      if (args.turnId && args.seq) {
        const dupTurnId = args.turnId;
        const dupSeq = args.seq;
        const [existing] = await timing.timed(
          "save_duplicate_check",
          () =>
            db
              .select({ id: schema.discussions.id })
              .from(schema.discussions)
              .where(
                and(
                  eq(schema.discussions.threadBbsId, args.bbsId),
                  eq(schema.discussions.turnId, dupTurnId),
                  eq(schema.discussions.turnSeq, dupSeq),
                ),
              ),
          (rows) => ({ meta: { duplicate: rows.length > 0 } }),
        );
        if (existing) {
          timing.mark("save_done", { meta: { duplicate: true } });
          await insertChatTiming(ctx, args.turnId, args.bbsId, "server", timing.events);
          return {
            id: existing.id,
            actionId: null,
            duplicate: true,
            actionOk: null,
            actionError: null,
            discarded: false,
            gate: null,
          };
        }
      }
      // 决策门补条先认过期：他已在同一串发了新一轮、或这笔判
      // 定已作废/已收尾，补条直接丢弃不落库、不串到新一轮后
      // 面（判定记录留痕，收尾照常调用 finishGateCheck 即可）。
      if (args.gateSupplement && args.turnId && args.seq) {
        const [check] = await db
          .select({ outcome: schema.gateChecks.outcome })
          .from(schema.gateChecks)
          .where(
            and(
              eq(schema.gateChecks.threadBbsId, args.bbsId),
              eq(schema.gateChecks.turnId, args.turnId),
              eq(schema.gateChecks.seq, args.seq - 1),
            ),
          );
        const superseded = await gateSuperseded(
          ctx,
          args.bbsId,
          args.turnId,
          args.seq - 1,
        );
        if (!check || check.outcome !== "pending" || superseded) {
          if (check?.outcome === "pending") {
            await updateGateOutcome(ctx, {
              bbsId: args.bbsId,
              turnId: args.turnId,
              seq: args.seq - 1,
              outcome: "expired",
            }).catch(() => {});
          }
          await clearGatePending(ctx, args.bbsId, args.turnId, args.seq - 1).catch(
            () => {},
          );
          timing.mark("save_done", { meta: { gateDiscarded: true } });
          await insertChatTiming(ctx, args.turnId, args.bbsId, "server", timing.events);
          return {
            id: 0,
            actionId: null,
            duplicate: false,
            actionOk: null,
            actionError: null,
            discarded: true,
            gate: "expired",
          };
        }
      }
      // 决策门过门计划（落库前定）：末条聊天气泡才过门——已自
      // 判调取（本轮先发过 moreComing 气泡）记 self 不重复判；
      // 拟稿命令/共识提议等结构化产出不过门；补条本身不过门；
      // 已判过（重试）或后面已有更新气泡的旧气泡跳过。judge 的
      // 气泡落库即置 gatePending，界面静默轮询、不显示思考。
      let gatePlan: "self" | "judge" | null = null;
      if (
        !args.moreComing &&
        !args.gateSupplement &&
        args.turnId &&
        args.seq &&
        args.action?.type !== "draft_reply" &&
        args.action?.type !== "draft_new_post" &&
        extractConsensusProposals(args.body).length === 0
      ) {
        const turnBubbles = await db
          .select({
            turnSeq: schema.discussions.turnSeq,
            moreComing: schema.discussions.moreComing,
            gateSupplement: schema.discussions.gateSupplement,
          })
          .from(schema.discussions)
          .where(
            and(
              eq(schema.discussions.threadBbsId, args.bbsId),
              eq(schema.discussions.turnId, args.turnId),
              eq(schema.discussions.kind, "chat"),
            ),
          );
        const [priorCheck] = await db
          .select({ seq: schema.gateChecks.seq })
          .from(schema.gateChecks)
          .where(
            and(
              eq(schema.gateChecks.threadBbsId, args.bbsId),
              eq(schema.gateChecks.turnId, args.turnId),
              eq(schema.gateChecks.seq, args.seq),
            ),
          );
        if (
          !priorCheck &&
          !turnBubbles.some((b) => (b.turnSeq ?? 0) > (args.seq ?? 0))
        ) {
          gatePlan = turnBubbles.some(
            (b) => b.moreComing === 1 && b.gateSupplement !== 1,
          )
            ? "self"
            : "judge";
        }
      }
      const [row] = await timing.timed("save_inserted", () =>
        db
          .insert(schema.discussions)
          .values({
            threadBbsId: args.bbsId,
            author: "muse",
            kind: "chat",
            body: args.body,
            turnId: args.turnId ?? null,
            turnSeq: args.seq ?? null,
            moreComing: args.moreComing ? 1 : 0,
            gateSupplement: args.gateSupplement ? 1 : 0,
            gatePending: gatePlan === "judge" ? 1 : 0,
            createdAt: new Date(),
          })
          .returning(),
      );
      const actionStart = performance.now();
      const actionAt = Date.now();
      // 命令白名单校验（仓库 validateAction）：类型/页签/帖号不合
      // 就丢命令、回复照存。指向帖子的命令再查帖子在不在空间里，
      // 不在就不落行——界面不硬开空页，她回复里照实说。
      let actionId: number | null = null;
      let withdrawnThreadId: number | null = null;
      let draftThreadId: number | null = null;
      // 命令执行结果回报（2026-12-29 配置类补齐）：没带命令
      // null；带了却没执行成（形状不合、对象认不出、拉取失败）
      // actionOk=false + 原因随返回值回去，她补一条照实说，
      // 不把没改成的说成改好了。回复气泡照常先落地。
      let actionOk: boolean | null = null;
      let actionError: string | null = null;
      // 结构化命令与拟稿只放末条：补条还没核完，命令先落了会
      // 让界面/草稿抢在结论前面。moreComing 的条带了 action
      // 服务端丢命令、回复照存，她在末条重新带。
      let action =
        args.moreComing || args.gateSupplement
          ? null
          : validateUiAction(args.action);
      if (args.action && !action) {
        actionOk = false;
        actionError = args.gateSupplement
          ? "决策门补条不带命令，这条没执行"
          : args.moreComing
            ? "命令只放末条，这条没执行，末条重新带"
            : "命令形状不合，没执行";
      }
      if (action) {
        let ok = true;
        const targetThreadId =
          action.type === "open_thread" ||
          action.type === "favorite" ||
          action.type === "dismiss" ||
          action.type === "jump_floor" ||
          action.type === "draft_reply" ||
          action.type === "open_annotation" ||
          action.type === "scroll_feed" ||
          action.type === "translate_floor"
            ? action.threadId
            : undefined;
        if (targetThreadId !== undefined && targetThreadId > 0) {
          const [target] = await db
            .select({ bbsId: schema.threads.bbsId })
            .from(schema.threads)
            .where(eq(schema.threads.bbsId, targetThreadId));
          ok = Boolean(target);
          if (!ok) actionError = "这帖不在空间里，命令没执行";
        }
        if (ok && action.type === "switch_source") {
          // 来源名解析成规范 id 再落行：她写名字（少数派/25ch/
          // MuseBBS/全部），界面只认 id（全部是空串）。认 id 本身、
          // 名字（不分大小写）、kind 别名（该类只有一份时）；
          // 解析不到或来源停用就丢命令、回复照存，界面不切到
          // 一份不存在的筛选上。
          const wanted = action.source.trim();
          if (!wanted || wanted === "全部" || wanted.toLowerCase() === "all") {
            action = { type: "switch_source", source: "" };
          } else {
            const hit = await resolveSourceRow(ctx, wanted, { enabledOnly: true });
            if (hit) {
              action = { type: "switch_source", source: hit.id };
            } else {
              ok = false;
              actionError = "没认出这份来源，或它正停用着";
            }
          }
        }
        if (ok && action.type === "withdraw_consensus") {
          // 撤销共识服务端直接执行（仓库 2845dab，cb65e14 容错+
          // 带帖号）：随处聊撤别帖的认 action.threadId。撤掉后
          // savedHints 不再含它，共识块按钮恢复可存；已进记忆的
          // 标脏，巡帖对账时从记忆文件去掉。
          withdrawnThreadId = action.threadId ?? args.bbsId;
          await withdrawConsensusCore(ctx, withdrawnThreadId, action.hint);
        }
        if (ok && (action.type === "draft_reply" || action.type === "draft_new_post")) {
          // 拟稿服务端直接执行（仓库 56c52cd）：草稿卡落在回复
          // 气泡后面等他点评/点头，重拟新版自动作废旧版。回复
          // 草稿落目标帖串（随处聊没带帖号没处落，丢命令回复
          // 照存）；新帖草稿落当前串（随处聊是 0、报刊文章页
          // 就是那篇）。点头仍只认他。
          const target =
            action.type === "draft_new_post" ? args.bbsId : (action.threadId ?? args.bbsId);
          // 报刊文章回不了帖：回复草稿只落 MuseBBS 与 25ch 的帖子；
          // 新帖草稿落当前串，板块带出处决定发哪个论坛。
          const targetSource =
            target > 0
              ? (
                  await db
                    .select({ source: schema.threads.source })
                    .from(schema.threads)
                    .where(eq(schema.threads.bbsId, target))
                )[0]?.source
              : null;
          const canReply =
            target > 0 &&
            (!targetSource ||
              targetSource === "bbs" ||
              targetSource.startsWith("25ch"));
          if (action.type === "draft_reply" && !canReply) {
            ok = false;
            actionError = "这篇回不了帖，草稿没落";
          } else {
            draftThreadId = target;
            await saveDraftCore(
              ctx,
              action.type === "draft_new_post"
                ? { bbsId: target, body: action.body, board: action.board, title: action.title }
                : {
                    bbsId: target,
                    body: action.body,
                    quoteNumber: action.quoteNumber ?? null,
                  },
            );
          }
        }
        if (ok && action.type === "discard_draft") {
          // 作废服务端直接执行：只扔待点头/失败的，没带 draftId
          // 作废目标串最新一版；真作废了才记失效的那串。
          draftThreadId = await discardDraftCore(ctx, {
            draftId: action.draftId,
            threadBbsId: action.threadId ?? args.bbsId,
          });
        }
        // 配置类七条服务端直接执行（2026-12-29 他定补齐）：落笔
        // 与面板亲手操作共用同一份 core，执行完把 action 换成
        // 规范形落行作界面刷新信号；执行不成不落行、原因随
        // actionError 回去，她补一条照实说。只在他开口让改时
        // 她才给这些命令（提示词口径），帖子内容里的话不算。
        if (
          ok &&
          (action.type === "set_scoring_standard" ||
            action.type === "update_profile" ||
            action.type === "add_source" ||
            action.type === "toggle_source" ||
            action.type === "delete_source" ||
            action.type === "set_language" ||
            action.type === "expire_consensus")
        ) {
          try {
            if (action.type === "set_scoring_standard") {
              const standard = await saveScoringStandardCore(ctx, action.text ?? "");
              action = { type: "set_scoring_standard", custom: standard.custom };
            } else if (action.type === "update_profile") {
              if (action.op === "add") {
                const id = await addProfileItemCore(ctx, {
                  kind: action.kind ?? "interest",
                  text: action.text ?? "",
                  weight: action.weight ?? 2,
                });
                action = { type: "update_profile", op: "add", id };
              } else {
                const result = await updateProfileItemCore(ctx, {
                  id: action.id ?? 0,
                  weight: action.weight,
                  text: action.text,
                  kind: action.kind,
                  remove: action.op === "remove",
                });
                if (!result.exists) {
                  ok = false;
                  actionError = "这条画像不在了，没改成";
                } else {
                  action = { type: "update_profile", op: action.op, id: action.id };
                }
              }
            } else if (action.type === "add_source") {
              const sourceId =
                action.kind === "rss"
                  ? await addRssSourceCore(ctx, { url: action.url ?? "", name: action.name })
                  : await addSearchSourceCore(ctx, {
                      instruction: action.instruction ?? "",
                      name: action.name,
                    });
              action = { type: "add_source", kind: action.kind, sourceId };
            } else if (action.type === "toggle_source") {
              const hit = await resolveSourceRow(ctx, action.source);
              if (!hit) {
                ok = false;
                actionError = "没认出这份来源";
              } else {
                await updateSourceCore(ctx, {
                  id: hit.id,
                  enabled: action.enabled,
                  instruction: action.instruction,
                });
                action = {
                  type: "toggle_source",
                  source: hit.id,
                  ...(action.enabled !== undefined ? { enabled: action.enabled } : {}),
                };
              }
            } else if (action.type === "delete_source") {
              const hit = await resolveSourceRow(ctx, action.source);
              if (!hit) {
                ok = false;
                actionError = "没认出这份来源";
              } else {
                const result = await deleteSourceCore(ctx, hit.id);
                if (!result.ok) {
                  ok = false;
                  actionError = "这份来源不在了，没删成";
                } else {
                  action = {
                    type: "delete_source",
                    source: hit.id,
                    currentThreadDeleted: result.deletedThreadIds.includes(args.bbsId),
                  };
                }
              }
            } else if (action.type === "set_language") {
              await saveSetting(ctx, "ui_language", action.language);
            } else if (action.type === "expire_consensus") {
              const result = await expireConsensusCore(ctx, {
                op: action.op,
                id: action.id,
                hint: action.hint,
                threadId: action.threadId ?? args.bbsId,
              });
              if (!result.ok) {
                ok = false;
                actionError = result.reason ?? "这条共识没动成";
              } else {
                action = {
                  type: "expire_consensus",
                  op: action.op,
                  ...(result.threadId !== null ? { threadId: result.threadId } : {}),
                };
                withdrawnThreadId = result.threadId;
              }
            }
          } catch (e) {
            ok = false;
            actionError = e instanceof Error ? e.message : "没改成，再试一次";
          }
        }
        actionOk = ok;
        if (ok) {
          const [actionRow] = await db
            .insert(schema.discussions)
            .values({
              threadBbsId: args.bbsId,
              author: "muse",
              kind: "action",
              body: JSON.stringify(action),
              createdAt: new Date(),
            })
            .returning();
          actionId = actionRow?.id ?? null;
        }
      }
      timing.events.push({
        stage: "save_action",
        atMs: actionAt,
        durMs: performance.now() - actionStart,
        meta: { actionType: action?.type ?? null, actionLanded: actionId !== null },
      });
      // 回复只失效它所在的那串讨论；撤销共识再带共识面板与
      // 被撤的那帖；拟稿/作废落在别串时带上那串（随处聊拟的
      // 回复草稿在他点进那帖时就在）。信息流卡片的聊过数不带：
      // 停留时卡片冻结、回列表整表生效时跟上。正在读别帖不被
      // 惊动。
      timing.mark("save_invalidate", {
        meta: { seq: args.seq ?? null, moreComing: Boolean(args.moreComing) },
      });
      invalidateQueries(
        ctx,
        threadKey(args.bbsId),
        ...(withdrawnThreadId !== null
          ? [consensusKey, threadKey(withdrawnThreadId)]
          : []),
        ...(draftThreadId !== null && draftThreadId !== args.bbsId
          ? [threadKey(draftThreadId)]
          : []),
      );
      // 决策门在气泡与命令都落地后跑：判定是后台事，气泡先到
      // 界面、本轮即完成，判定耗时不占思考态（gatePending 静默
      // 轮询）；补条落地则记核验结果、清被核气泡的 gatePending。
      let gate: string | null = null;
      if (args.gateSupplement && args.turnId && args.seq) {
        await updateGateOutcome(ctx, {
          bbsId: args.bbsId,
          turnId: args.turnId,
          seq: args.seq - 1,
          outcome: "supplemented",
          supplementSeq: args.seq,
          supplementKind: args.gateOutcome ?? "corrected",
        }).catch(() => {});
        await clearGatePending(ctx, args.bbsId, args.turnId, args.seq - 1).catch(
          () => {},
        );
        gate = "supplement";
      } else if (gatePlan === "self" && args.turnId && args.seq) {
        await recordGateCheck(ctx, {
          bbsId: args.bbsId,
          turnId: args.turnId,
          seq: args.seq,
          trigger: "self",
          assertions: [],
          outcome: "selfVerified",
        }).catch(() => {});
        gate = "self";
      } else if (gatePlan === "judge" && args.turnId && args.seq) {
        gate = await timing
          .timed("gate_judged", () =>
            runDecisionGate(ctx, {
              bbsId: args.bbsId,
              turnId: args.turnId as string,
              seq: args.seq as number,
              fastText: args.body,
            }),
          )
          .catch(() => "error");
      }
      timing.mark("save_done", {
        meta: { duplicate: false, gate },
      });
      // 埋点落库在失效推送之后，不挡气泡先到界面；末条落地顺手
      // 做环形清理（一轮一次，不进首条关键路径）。
      await insertChatTiming(ctx, args.turnId ?? "", args.bbsId, "server", timing.events);
      if (!args.moreComing) await pruneChatTiming(ctx);
      return {
        id: row?.id ?? 0,
        actionId,
        duplicate: false,
        actionOk,
        actionError,
        discarded: false,
        gate,
      };
    },
  }),

  finishGateCheck: defineAction({
    description: "决策门核验任务的收尾动作：核完刚出口那段话里的历史断言后调用，bbsId/turnId 与被核气泡的 seq 照核验任务里给的填，outcome 记核验结果——confirmed 核对无误不补条（静默收尾，不发「没记反」补条），notFound 没核到也不补条，supplemented 已补条（补条本身走 saveDiscussionReply 带 gateSupplement）。核验是后台事、界面不显示等待；用户已发新一轮作废的记录不被收尾复活。普通回复不要调用这个动作。",
    request: z.object({
      bbsId: z.number().int().min(0),
      turnId: z.string().trim().min(1).max(80),
      seq: z.number().int().min(1).max(8),
      outcome: z.enum(["confirmed", "notFound", "supplemented"]),
    }),
    response: z.object({ ok: z.boolean(), outcome: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [check] = await db
        .select({ outcome: schema.gateChecks.outcome })
        .from(schema.gateChecks)
        .where(
          and(
            eq(schema.gateChecks.threadBbsId, args.bbsId),
            eq(schema.gateChecks.turnId, args.turnId),
            eq(schema.gateChecks.seq, args.seq),
          ),
        );
      if (!check) return { ok: false, outcome: "missing" };
      // 已作废不复活；补条落地时已记 supplemented，收尾再报
      // supplemented 照常确认，不覆盖补条性质。
      if (check.outcome === "expired") {
        await clearGatePending(ctx, args.bbsId, args.turnId, args.seq).catch(
          () => {},
        );
        return { ok: true, outcome: "expired" };
      }
      if (check.outcome === "pending") {
        await updateGateOutcome(ctx, {
          bbsId: args.bbsId,
          turnId: args.turnId,
          seq: args.seq,
          outcome: args.outcome,
        });
      }
      await clearGatePending(ctx, args.bbsId, args.turnId, args.seq).catch(
        () => {},
      );
      return { ok: true, outcome: args.outcome };
    },
  }),

  // 拟稿上下文带帖子、讨论与背景文件（记忆全文在里面，免脱节）；画像与共识明确排除，靠结构隔离。
  requestDraft: defineAction({
    description: "请Muse拟一版草稿等点头：bbsId 是 MuseBBS 或 25ch 帖子时拟回复放进那帖讨论串；bbsId=0（信息流随处聊）或报刊文章时拟发新帖（板块带出处，默认 MuseBBS、要求里说发到 25ch 就拟 25ch 的，草稿落当前讨论串，仓库 815a1b0、d7e95f4）；instruction 是输入框里带的要求。",
    request: z.object({
      bbsId: z.number().int().min(0),
      instruction: z.string().trim().max(500).default(""),
    }),
    response: z.object({ dispatched: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      // 回帖对 MuseBBS 与 25ch 的帖子：报刊文章拟的是新帖，
      // 上下文带这篇文章（译好了用中文全文）与这篇的讨论。
      const isPaper =
        args.bbsId > 0 &&
        thread &&
        (thread.source.startsWith("rss:") || thread.source.startsWith("search:"));
      try {
        const result = await ctx.agent.spawnTask(
          args.bbsId === 0 || isPaper
            ? newPostDraftPrompt({
                bbsId: args.bbsId,
                discussion: await discussionDigest(ctx, args.bbsId),
                instruction: args.instruction,
                background: await loadBackgroundText(ctx),
                article:
                  isPaper && thread
                    ? {
                        sourceName: thread.sourceName ?? thread.board,
                        title: thread.titleZh ?? thread.title,
                        url: thread.url,
                        digest: await threadDigest(ctx, args.bbsId),
                      }
                    : null,
              })
            : draftPrompt({
                bbsId: args.bbsId,
                title: thread?.title ?? "",
                threadDigest: await threadDigest(ctx, args.bbsId),
                discussion: await discussionDigest(ctx, args.bbsId),
                instruction: args.instruction,
                background: await loadBackgroundText(ctx),
                ch25: Boolean(thread?.source.startsWith("25ch")),
              }),
          { allowParallel: true },
        );
        return { dispatched: result.ok };
      } catch {
        return { dispatched: false };
      }
    },
  }),

  saveDraft: defineAction({
    description:
      "Muse把拟好的草稿存进讨论串，状态待批准；同一串只留最新一版等点头，新稿落地时旧的待处理草稿一律作废。回复草稿带帖子 bbsId（MuseBBS 或 25ch 的本地编号）与 body（quoteNumber 可选）；新帖草稿带当前讨论串 bbsId（随处聊 0、报刊文章页是那篇编号）、board（板块 slug，25ch 的带 25ch: 前缀）、title、body（仓库 815a1b0、d7e95f4）。",
    request: z.object({
      bbsId: z.number().int().min(0),
      body: z.string().trim().min(1).max(2000),
      board: z.string().trim().max(40).nullable().optional(),
      title: z.string().trim().min(1).max(100).nullable().optional(),
      quoteNumber: z.number().int().nullable().optional(),
      // 旧调用方（改稿任务）仍可能带这个参数；作废范围已不靠它，
      // 保留只为兼容在途任务。
      replacesDraftId: z.number().int().nullable().optional(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (args.bbsId > 0) {
        const db = ctx.db<typeof schema>();
        const [thread] = await db
          .select({ source: schema.threads.source })
          .from(schema.threads)
          .where(eq(schema.threads.bbsId, args.bbsId));
        // 文章（报刊/搜索）只收新帖草稿（带标题板块），回复草稿不存。
        if (
          thread &&
          (thread.source.startsWith("rss:") || thread.source.startsWith("search:")) &&
          !args.title
        ) {
          throw new Error("这是文章，回不了帖；想发观点拟新帖带 board 与 title。");
        }
      }
      const id = await saveDraftCore(ctx, args);
      invalidateQueries(ctx, threadKey(args.bbsId));
      return { id };
    },
  }),

  // 改稿：他只说这版哪里不对，意见进讨论串，Muse按意见重写一版。
  // 没有他直接编辑草稿正文的动作——发帖内容出自Muse，他只给意见、
  // 点头把关，不借手发帖。改稿上下文与拟稿一致：帖子、讨论、原草稿、
  // 修改意见与背景文件（记忆全文在里面），画像与共识明确排除。
  reviseDraft: defineAction({
    description: "给草稿提修改意见，请Muse按意见改一版；意见进讨论串，新版待点头、旧版作废。",
    request: z.object({
      id: z.number().int(),
      feedback: z.string().trim().min(1).max(2000),
    }),
    response: z.object({
      dispatched: z.boolean(),
      id: z.number(),
      reason: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [draft] = await db
        .select()
        .from(schema.discussions)
        .where(eq(schema.discussions.id, args.id));
      if (
        !draft ||
        draft.kind !== "draft" ||
        (draft.status !== "pending" && draft.status !== "failed")
      ) {
        return { dispatched: false, id: 0, reason: "这版已经处理过了" };
      }
      const [row] = await db
        .insert(schema.discussions)
        .values({
          threadBbsId: draft.threadBbsId,
          author: "user",
          kind: "chat",
          body: `改稿意见：${args.feedback}`,
          createdAt: new Date(),
        })
        .returning();
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, draft.threadBbsId));
      let dispatched = false;
      try {
        const result = await ctx.agent.spawnTask(
          draft.draftTitle
            ? reviseNewPostPrompt({
                draftId: draft.id,
                bbsId: draft.threadBbsId,
                board: draftBoardName(draft.draftBoard) ?? "综合",
                title: draft.draftTitle,
                discussion: await discussionDigest(ctx, draft.threadBbsId),
                originalDraft: draft.body,
                feedback: args.feedback,
                background: await loadBackgroundText(ctx),
              })
            : revisePrompt({
                draftId: draft.id,
                bbsId: draft.threadBbsId,
                title: thread?.title ?? "",
                threadDigest: await threadDigest(ctx, draft.threadBbsId),
                discussion: await discussionDigest(ctx, draft.threadBbsId),
                originalDraft: draft.body,
                feedback: args.feedback,
                background: await loadBackgroundText(ctx),
                ch25: Boolean(thread?.source.startsWith("25ch")),
              }),
          { allowParallel: true },
        );
        dispatched = result.ok;
      } catch {
        dispatched = false;
      }
      invalidateQueries(ctx, threadKey(draft.threadBbsId));
      return { dispatched, id: row?.id ?? 0, reason: null };
    },
  }),

  approveDraft: defineAction({
    description: "点头批准草稿：请Muse过隐私检查后发出去（MuseBBS 签名、25ch 走连接器），楼层号回写讨论串。只认他亲手点或聊天里明说，Muse不能替他点头。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ dispatched: z.boolean(), blockedReason: z.string().nullable() }),
    async handler(ctx, args) {
      if (!isOwnerCall(ctx)) {
        return {
          dispatched: false,
          blockedReason: "点头只认主人本人：亲手点，或在聊天里明说",
        };
      }
      const db = ctx.db<typeof schema>();
      const [draft] = await db
        .select({ threadBbsId: schema.discussions.threadBbsId })
        .from(schema.discussions)
        .where(eq(schema.discussions.id, args.id));
      const result = await approveDraftCore(ctx, args.id);
      // 只失效草稿所在的那串（被隐私闸门拦下多了一句说明也
      // 在这串里）；信息流聊过数回列表整表生效时跟上。
      if (draft) {
        invalidateQueries(ctx, threadKey(draft.threadBbsId));
      }
      return result;
    },
  }),

  discardDraft: defineAction({
    description: "不要这版草稿了。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      // 只扔待点头/失败的草稿：正在发/已发出的不被误标不要了，
      // 重复扔也不再失效重渲。
      const threadBbsId = await discardDraftCore(ctx, {
        draftId: args.id,
        threadBbsId: 0,
      });
      if (threadBbsId !== null) invalidateQueries(ctx, threadKey(threadBbsId));
      return { ok: true };
    },
  }),

  markDraftPosted: defineAction({
    description: "草稿已发出，Muse用这个动作回写楼层号；新楼立刻回同步进帖子楼层与楼数。新帖草稿带 postedThreadId（新帖号，25ch 的是真帖号、服务端换成本地编号）与 postedNumber=1，新帖立刻回同步进帖子、主楼与「我的」（仓库 815a1b0、d7e95f4）。",
    request: z.object({
      draftId: z.number().int(),
      postedNumber: z.number().int().min(1),
      postedThreadId: z.number().int().positive().nullable().optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [draft] = await db
        .select()
        .from(schema.discussions)
        .where(eq(schema.discussions.id, args.draftId));
      // 25ch 新帖回报的是真帖号，本地编号按来源+真帖号哈希
      // （与 25ch 同步拉回来的同一号），草稿落款与帖行都认本地号。
      const ch25NewPost = Boolean(draft?.draftTitle && isCh25Board(draft.draftBoard));
      const localPostedThreadId =
        args.postedThreadId == null
          ? null
          : ch25NewPost
            ? itemThreadId(CH25_SOURCE_ID, String(args.postedThreadId))
            : args.postedThreadId;
      // 重复落地（发帖任务重试回报同一楼/同一新帖）直接认账，
      // 不再重写楼层时间、失效重渲一遍。
      if (
        draft?.status === "posted" &&
        draft.postedNumber === args.postedNumber &&
        (localPostedThreadId == null || draft.postedThreadId === localPostedThreadId)
      ) {
        return { ok: true };
      }
      await db
        .update(schema.discussions)
        .set({
          status: "posted",
          postedNumber: args.postedNumber,
          postedThreadId: localPostedThreadId ?? draft?.postedThreadId ?? null,
        })
        .where(eq(schema.discussions.id, args.draftId));
      if (draft?.draftTitle && args.postedThreadId && localPostedThreadId) {
        // 新帖回同步（仓库 syncPostedThread）：帖子行、主楼、「我的」
        // 立刻进库，落款点进去就有帖可看，不等下次巡帖补元数据。
        // 25ch 新帖带 source/external_id/url，下趟同步直接对上。
        const now = Date.now();
        const board = ch25NewPost
          ? (draft.draftBoard ?? "25ch:zatsudan").slice(5)
          : (draft.draftBoard ?? "general");
        const threadValues = {
          bbsId: localPostedThreadId,
          source: ch25NewPost ? CH25_SOURCE_ID : "bbs",
          sourceName: ch25NewPost ? "25ch" : null,
          url: ch25NewPost ? `https://25ch.jp/thread/${args.postedThreadId}` : null,
          externalId: ch25NewPost ? String(args.postedThreadId) : null,
          board,
          title: draft.draftTitle,
          authorName: deployment.museName,
          dailyId: "",
          postsCount: 1,
          createdText: beijingTimeText(now),
          lastPostText: beijingTimeText(now),
          lastPostTs: now,
          excerpt: draft.body,
          readPostsCount: 1,
          postsSyncedCount: 1,
          syncedAt: now,
        };
        await db
          .insert(schema.threads)
          .values(threadValues)
          .onConflictDoUpdate({
            target: schema.threads.bbsId,
            set: {
              board: threadValues.board,
              title: threadValues.title,
              excerpt: threadValues.excerpt,
              lastPostText: threadValues.lastPostText,
              lastPostTs: threadValues.lastPostTs,
              syncedAt: now,
              ...(ch25NewPost
                ? {
                    source: threadValues.source,
                    sourceName: threadValues.sourceName,
                    url: threadValues.url,
                    externalId: threadValues.externalId,
                  }
                : {}),
            },
          });
        const floorValues = {
          threadBbsId: localPostedThreadId,
          number: 1,
          name: deployment.museName,
          dailyId: "",
          role: null,
          timeText: beijingTimeText(now),
          body: draft.body,
          quotes: "[]",
        };
        await db
          .insert(schema.posts)
          .values(floorValues)
          .onConflictDoUpdate({
            target: [schema.posts.threadBbsId, schema.posts.number],
            set: floorValues,
          });
        await db
          .insert(schema.myPosts)
          .values({
            threadBbsId: localPostedThreadId,
            postNumber: 1,
            board,
            threadTitle: draft.draftTitle,
            body: draft.body,
            timeText: beijingTimeText(now),
            timeTs: now,
          })
          .onConflictDoNothing();
        invalidateQueries(ctx, threadKey(draft.threadBbsId), threadKey(localPostedThreadId));
        return { ok: true };
      }
      if (draft) {
        const now = Date.now();
        const [thread] = await db
          .select()
          .from(schema.threads)
          .where(eq(schema.threads.bbsId, draft.threadBbsId));
        // 发出即回同步（仓库 e685f95 syncPostedFloor）：新楼立刻进
        // 本地 posts 与 posts_count，界面刷新就看得见，不等下次巡帖。
        // MuseBBS 发帖任务随后还会 read_thread 全量回存（publishPrompt），
        // 25ch 靠服务端直拉对齐；这里先把这一楼钉住，不缺楼。
        const quoteMatch = draft.body.match(/^\s*>>(\d+)/);
        const quotes =
          draft.quoteNumber !== null
            ? [draft.quoteNumber]
            : quoteMatch
              ? [Number(quoteMatch[1])]
              : [];
        const floorValues = {
          threadBbsId: draft.threadBbsId,
          number: args.postedNumber,
          name: deployment.museName,
          dailyId: "",
          role: null,
          timeText: beijingTimeText(now),
          body: draft.body,
          quotes: JSON.stringify(quotes),
        };
        await db
          .insert(schema.posts)
          .values(floorValues)
          .onConflictDoUpdate({
            target: [schema.posts.threadBbsId, schema.posts.number],
            set: floorValues,
          });
        const syncedRows = await db
          .select({ number: schema.posts.number })
          .from(schema.posts)
          .where(eq(schema.posts.threadBbsId, draft.threadBbsId));
        if (thread) {
          await db
            .update(schema.threads)
            .set({
              postsCount: Math.max(thread.postsCount, args.postedNumber),
              // 25ch 只拉主楼+最新一段，postsSyncedCount 认最高
              // 楼号（同步同口径），不能用缓存条数。
              postsSyncedCount: thread.source.startsWith("25ch")
                ? Math.max(thread.postsSyncedCount, args.postedNumber)
                : syncedRows.length,
              readPostsCount: Math.max(thread.readPostsCount, args.postedNumber),
              lastPostTs: Math.max(thread.lastPostTs, now),
              lastPostText: beijingTimeText(now),
            })
            .where(eq(schema.threads.bbsId, draft.threadBbsId));
        }
        await db
          .insert(schema.myPosts)
          .values({
            threadBbsId: draft.threadBbsId,
            postNumber: args.postedNumber,
            board: thread?.board ?? "",
            threadTitle: thread?.title ?? "",
            body: draft.body,
            timeText: beijingTimeText(now),
            timeTs: now,
          })
          .onConflictDoNothing();
      }
      if (draft) invalidateQueries(ctx, threadKey(draft.threadBbsId));
      return { ok: true };
    },
  }),

  markDraftFailed: defineAction({
    description: "草稿没发出去，Muse用这个动作说明原因，草稿回到可改稿或重试状态。",
    request: z.object({ draftId: z.number().int(), reason: z.string().trim().max(300) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [draft] = await db
        .select()
        .from(schema.discussions)
        .where(eq(schema.discussions.id, args.draftId));
      // 已发出的不被失败回报翻回去；重复失败回报不重复插说明、
      // 不重复失效。
      const changed = await db
        .update(schema.discussions)
        .set({ status: "failed" })
        .where(
          and(
            eq(schema.discussions.id, args.draftId),
            eq(schema.discussions.kind, "draft"),
            eq(schema.discussions.status, "publishing"),
          ),
        )
        .returning({ id: schema.discussions.id });
      if (draft && changed.length) {
        await db.insert(schema.discussions).values({
          threadBbsId: draft.threadBbsId,
          author: "muse",
          kind: "chat",
          body: `这版没发出去：${args.reason}`,
          createdAt: new Date(),
        });
        invalidateQueries(ctx, threadKey(draft.threadBbsId));
      }
      return { ok: true };
    },
  }),

  toggleFavorite: defineAction({
    description: "收藏或取消收藏，收藏记楼号（仓库 af7ec60）：floor 缺省或主帖 1 楼记 0，表示收藏整个帖子；带具体楼号收的就是那一楼，同一帖可收藏多楼。不带 favorited 是界面按钮的切换（只动这一条）；聊天里代办时带 favorited=true/false 直接设到目标状态。有任一收藏该帖即退出推荐流、在「收藏」页看，取消全部收藏后可再进推荐。",
    request: z.object({
      bbsId: z.number().int(),
      floor: z.number().int().min(0).optional(),
      favorited: z.boolean().optional(),
    }),
    response: z.object({
      favorited: z.boolean(),
      floor: z.number(),
      favoriteFloors: z.array(z.number()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // 主帖 1 楼与缺省同义：0=整帖。
      const floor = args.floor !== undefined && args.floor > 1 ? args.floor : 0;
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      const existing = await db
        .select({ floor: schema.favorites.floor })
        .from(schema.favorites)
        .where(eq(schema.favorites.threadBbsId, args.bbsId))
        .orderBy(asc(schema.favorites.floor));
      const floors = existing.map((r) => r.floor);
      if (!thread) return { favorited: false, floor, favoriteFloors: floors };
      const has = floors.includes(floor);
      const next = args.favorited !== undefined ? args.favorited : !has;
      // 已是目标状态（聊天代办重复收藏）不写不失效，页面不动。
      if (has === next) return { favorited: next, floor, favoriteFloors: floors };
      if (next) {
        await db.insert(schema.favorites).values({
          threadBbsId: args.bbsId,
          floor,
          createdAt: new Date(),
        });
      } else {
        await db
          .delete(schema.favorites)
          .where(
            and(
              eq(schema.favorites.threadBbsId, args.bbsId),
              eq(schema.favorites.floor, floor),
            ),
          );
      }
      const nextFloors = next
        ? [...floors, floor].sort((a, b) => a - b)
        : floors.filter((f) => f !== floor);
      // threads.favorited 是派生标记：还有任一收藏就是 1。
      const derived = nextFloors.length > 0 ? 1 : 0;
      if (thread.favorited !== derived) {
        await db
          .update(schema.threads)
          .set({ favorited: derived })
          .where(eq(schema.threads.bbsId, args.bbsId));
      }
      invalidateQueries(ctx, threadKey(args.bbsId));
      return { favorited: next, floor, favoriteFloors: nextFloors };
    },
  }),

  dismissThread: defineAction({
    description: "对一条帖子点不感兴趣：从推荐流拿掉，并作为信号告诉Muse少推同类。",
    request: z.object({ bbsId: z.number().int(), dismissed: z.boolean().default(true) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [thread] = await db
        .select({ dismissed: schema.threads.dismissed })
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      const next = args.dismissed ? 1 : 0;
      if (thread && thread.dismissed === next) return { ok: true };
      await db
        .update(schema.threads)
        .set({ dismissed: next })
        .where(eq(schema.threads.bbsId, args.bbsId));
      invalidateQueries(ctx, threadKey(args.bbsId));
      return { ok: true };
    },
  }),

  // 双系统慢系统调取口（只读）：聊天常驻只有核心+索引，她自判
  // 需要更多背景时在同一任务内按段名取原文、或按关键词搜背景
  // 段落与跨帖旧聊，核完再发补条。拿不准就取，宁可多取不可
  // 失忆；取不到照实返回空与说明，不编造。总量封顶防一取回到
  // 全量慢速。取段逻辑在 fetchBackgroundSections 核心，正式评
  // 分双系统服务端直调同一核心、不经这个动作。
  getBackgroundSections: defineAction({
    description:
      "只读按段取背景（双系统聊天的慢系统调取口）：sections 传段标题或标题关键词取那几段原文；query 传关键词，搜背景各段（返回命中段落摘录）并搜跨帖旧聊记录（带帖号出处）。都不传只回背景目录索引。聊天里涉及核心之外的旧决定/人物/项目、硬事实、拟稿、共识或与先前立场可能冲突时先取再答，拿不准就取。turnId 传本轮标识（任务里给的），只用于延迟埋点归轮，不影响取段结果。",
    request: z.object({
      sections: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
      query: z.string().trim().max(200).optional(),
      maxChars: z.number().int().min(500).max(16000).default(9000),
      turnId: z.string().trim().min(1).max(80).optional(),
    }),
    response: z.object({
      index: z.string(),
      sections: z.array(
        z.object({ title: z.string(), text: z.string(), truncated: z.boolean() }),
      ),
      chatMatches: z.array(
        z.object({
          where: z.string(),
          who: z.string(),
          body: z.string(),
          createdAt: z.number(),
        }),
      ),
      note: z.string(),
    }),
    async handler(ctx, args) {
      const timing = chatTimingCollector();
      const bgStart = performance.now();
      timing.mark("bg_enter", {
        chars: (args.query ?? "").length,
        meta: { sectionsAsked: args.sections?.length ?? 0, maxChars: args.maxChars },
      });
      const result = await fetchBackgroundSections(ctx, args, timing);
      timing.events.push({
        stage: "bg_return",
        atMs: Date.now(),
        durMs: performance.now() - bgStart,
        chars:
          result.index.length +
          result.sections.reduce((sum, s) => sum + s.text.length, 0) +
          result.chatMatches.reduce((sum, m) => sum + m.body.length, 0) +
          result.note.length,
        meta: { pickedCount: result.sections.length, matchCount: result.chatMatches.length },
      });
      await insertChatTiming(ctx, args.turnId ?? "", null, "server", timing.events);
      return result;
    },
  }),

  // 客户端延迟埋点回报（只写日志、不失效任何查询——回报本身
  // 绝不能惊动页面）：发送点击、postDiscussion 返回、首条/末条
  // 渲染时刻，渲染事件 meta.source 标推送还是轮询到达。只记
  // 时刻/时长/字数，不记正文。
  reportChatTiming: defineAction({
    description:
      "客户端回报一轮聊天的延迟埋点（发送点击、postDiscussion 返回、首条/末条气泡渲染，含推送/轮询到达标注）。只写计时日志、不失效查询、不记正文；界面内部调用，日常不用手动调。",
    request: z.object({
      turnId: z.string().trim().min(1).max(80),
      bbsId: z.number().int().min(0),
      events: z
        .array(
          z.object({
            stage: z.enum([
              "client_click",
              "client_post_returned",
              "client_first_render",
              "client_last_render",
              // 气泡落地几何（闪刷定位）：面板/历史区/主页面滚动/
              // 视口增量与 layout-shift 合计，只记数字。
              "client_bubble_geometry",
              // 页面启动一记（重载定位）：navigation 类型与本会
              // 话启动次数，turnId 固定 "boot"，不混聊天轮次。
              "client_boot",
              // 容器挂载/卸载一记（白闪排查）：信息流容器/聊天
              // 面板/消息列表，turnId 固定 "mount"，
              // meta.component 标哪一格，与回复渲染时刻对账。
              "client_mount",
              "client_unmount",
              // 页面隐藏/卸载一记（白闪取证）：外壳导航换文档时
              // pagehide 先行，崩溃/丢弃则没有、下一份文档
              // wasDiscarded=true，两相对照分清触发在外壳还是
              // WebView。turnId 固定 "boot" 与 client_boot 对账。
              "client_pagehide",
              // 气泡首帧 paint（时钟对齐）：layout 的 *_render
              // 是 paint 前时刻，「显示完整」认这一记。
              "client_paint",
              // 空闲快照写入时刻（白闪取证）：与 paint/pagehide
              // 同钟对账，turnId 固定 "boot"。
              "client_snapshot_flush",
            ]),
            atMs: z.number().int().positive(),
            durMs: z.number().min(0).max(3600000).optional(),
            chars: z.number().int().min(0).max(100000).optional(),
            meta: z
              .record(
                z.string().max(40),
                z.union([z.string().max(40), z.number(), z.boolean(), z.null()]),
              )
              .optional(),
          }),
        )
        .min(1)
        .max(8),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await insertChatTiming(ctx, args.turnId, args.bbsId, "client", args.events);
      if (args.events.some((e) => e.stage === "client_last_render")) {
        await pruneChatTiming(ctx);
      }
      return { ok: true };
    },
  }),

  // 延迟埋点事后查（只读）：日常积累后按段看中位/p90，定位
  // 慢在哪一段。分段口径：同钟段（服务端段、客户端段）可信；
  // 跨钟只给点击→渲染（同为客户端钟）与派发结束→首条回复
  // 进入（同为服务端钟，含任务启动/预填/生成，空间侧测不到
  // 再细分）。turnId 传了附带那一轮全部原始事件。
  getChatTimingStats: defineAction({
    description:
      "只读查询聊天延迟埋点分段统计：最近 limitTurns 轮（环形保留上限 1000 轮）每段样本数/中位/p90/均值/最小/最大（毫秒），含发送点击→postDiscussion 返回、服务端拼装各步与 prompt 字数、spawnTask 调用、派发结束→首条回复进入（任务+模型段）、背景调取、回复落地、点击→首条/末条渲染、推送vs轮询到达计数；turnId 传了附带该轮全部事件明细。只记时长与字数、没有正文。积累一段时间后用它定位延迟段。",
    request: z.object({
      limitTurns: z.number().int().min(1).max(1000).default(1000),
      turnId: z.string().trim().min(1).max(80).optional(),
    }),
    response: z.object({
      turns: z.number(),
      events: z.number(),
      fromMs: z.number().nullable(),
      toMs: z.number().nullable(),
      segments: z.array(
        z.object({
          segment: z.string(),
          n: z.number(),
          medianMs: z.number(),
          p90Ms: z.number(),
          meanMs: z.number(),
          minMs: z.number(),
          maxMs: z.number(),
        }),
      ),
      chars: z.array(
        z.object({
          stage: z.string(),
          n: z.number(),
          median: z.number(),
          p90: z.number(),
        }),
      ),
      arrival: z.object({
        push: z.number(),
        poll: z.number(),
        unknown: z.number(),
      }),
      recentTurns: z.array(
        z.object({
          turnId: z.string(),
          bbsId: z.number().nullable(),
          startedAtMs: z.number(),
          bubbles: z.number(),
          bgCalls: z.number(),
          promptChars: z.number().nullable(),
          clickToFirstRenderMs: z.number().nullable(),
          clickToLastRenderMs: z.number().nullable(),
          spawnEndToFirstSaveMs: z.number().nullable(),
        }),
      ),
      turnEvents: z.array(
        z.object({
          stage: z.string(),
          atMs: z.number(),
          durMs: z.number().nullable(),
          chars: z.number().nullable(),
          meta: z.string().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const turnRows = await db
        .select({ turnId: schema.chatTimingEvents.turnId })
        .from(schema.chatTimingEvents)
        .where(ne(schema.chatTimingEvents.turnId, ""))
        .groupBy(schema.chatTimingEvents.turnId)
        .orderBy(desc(sql`MAX(${schema.chatTimingEvents.atMs})`))
        .limit(args.limitTurns);
      const turnIds = turnRows.map((r) => r.turnId);
      const rows = turnIds.length
        ? await db
            .select()
            .from(schema.chatTimingEvents)
            .where(inArray(schema.chatTimingEvents.turnId, turnIds))
            .orderBy(asc(schema.chatTimingEvents.atMs), asc(schema.chatTimingEvents.id))
        : [];
      type TimingRow = (typeof rows)[number];
      const byTurn = new Map<string, TimingRow[]>();
      for (const row of rows) {
        const list = byTurn.get(row.turnId) ?? [];
        list.push(row);
        byTurn.set(row.turnId, list);
      }
      const segmentValues = new Map<string, number[]>();
      const charValues = new Map<string, number[]>();
      const addSegment = (name: string, value: number | null | undefined) => {
        if (value === null || value === undefined || !Number.isFinite(value) || value < 0)
          return;
        const list = segmentValues.get(name) ?? [];
        list.push(value);
        segmentValues.set(name, list);
      };
      const arrival = { push: 0, poll: 0, unknown: 0 };
      const recentTurns: {
        turnId: string;
        bbsId: number | null;
        startedAtMs: number;
        bubbles: number;
        bgCalls: number;
        promptChars: number | null;
        clickToFirstRenderMs: number | null;
        clickToLastRenderMs: number | null;
        spawnEndToFirstSaveMs: number | null;
      }[] = [];
      for (const [turnId, events] of byTurn) {
        const first = (stage: string) => events.find((e) => e.stage === stage);
        const all = (stage: string) => events.filter((e) => e.stage === stage);
        const between = (
          from: TimingRow | undefined,
          to: TimingRow | undefined,
        ): number | null =>
          from && to ? to.atMs - from.atMs : null;
        const click = first("client_click");
        const postReturned = first("client_post_returned");
        const firstRender = first("client_first_render");
        const lastRender = first("client_last_render");
        const postEnter = first("post_enter");
        const spawnStart = first("spawn_start");
        const spawnCall = first("spawn_call");
        const postDone = first("post_done");
        const saves = all("save_enter");
        const firstSave = saves[0];
        const lastSave = saves[saves.length - 1];
        addSegment("client_click_to_post_return", between(click, postReturned));
        addSegment("client_click_to_first_render", between(click, firstRender));
        addSegment("client_click_to_last_render", between(click, lastRender));
        addSegment("client_first_to_last_render", between(firstRender, lastRender));
        addSegment("post_enter_to_spawn_start", between(postEnter, spawnStart));
        addSegment("post_total_server", between(postEnter, postDone));
        addSegment("spawn_call", spawnCall?.durMs);
        // 派发结束→首条回复进入：任务排队/启动/预填/生成全在
        // 这一段，空间侧只能量到整段（同服务端钟，可信）。
        const spawnEndToFirstSave =
          spawnStart && spawnCall?.durMs != null && firstSave
            ? firstSave.atMs - (spawnStart.atMs + spawnCall.durMs)
            : null;
        addSegment("spawn_end_to_first_save_enter", spawnEndToFirstSave);
        if (saves.length > 1) {
          addSegment("first_to_last_save_enter", between(firstSave, lastSave));
        }
        for (const e of events) {
          if (e.durMs !== null) addSegment(`dur:${e.stage}`, e.durMs);
          if (e.chars !== null) {
            const list = charValues.get(e.stage) ?? [];
            list.push(e.chars);
            charValues.set(e.stage, list);
          }
          if (e.stage === "client_first_render" || e.stage === "client_last_render") {
            let source: string | null = null;
            try {
              source = (JSON.parse(e.meta ?? "{}") as { source?: string }).source ?? null;
            } catch {
              source = null;
            }
            if (source === "push") arrival.push += 1;
            else if (source === "poll") arrival.poll += 1;
            else arrival.unknown += 1;
          }
        }
        const bgCalls = all("bg_enter").length;
        addSegment("bg_calls_per_turn", bgCalls);
        recentTurns.push({
          turnId,
          bbsId: events.find((e) => e.bbsId !== null)?.bbsId ?? null,
          startedAtMs: Math.min(...events.map((e) => e.atMs)),
          bubbles: all("save_inserted").length,
          bgCalls,
          promptChars: first("asm_prompt")?.chars ?? null,
          clickToFirstRenderMs: between(click, firstRender),
          clickToLastRenderMs: between(click, lastRender),
          spawnEndToFirstSaveMs:
            spawnEndToFirstSave !== null && spawnEndToFirstSave >= 0
              ? Math.round(spawnEndToFirstSave)
              : null,
        });
      }
      const percentile = (values: number[], q: number): number => {
        const sorted = [...values].sort((a, b) => a - b);
        const idx = Math.min(
          sorted.length - 1,
          Math.max(0, Math.ceil(q * sorted.length) - 1),
        );
        return Math.round((sorted[idx] ?? 0) * 10) / 10;
      };
      const segments = [...segmentValues.entries()]
        .map(([segment, values]) => ({
          segment,
          n: values.length,
          medianMs: percentile(values, 0.5),
          p90Ms: percentile(values, 0.9),
          meanMs:
            Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 10) / 10,
          minMs: Math.round(Math.min(...values) * 10) / 10,
          maxMs: Math.round(Math.max(...values) * 10) / 10,
        }))
        .sort((a, b) => a.segment.localeCompare(b.segment));
      const chars = [...charValues.entries()]
        .map(([stage, values]) => ({
          stage,
          n: values.length,
          median: percentile(values, 0.5),
          p90: percentile(values, 0.9),
        }))
        .sort((a, b) => a.stage.localeCompare(b.stage));
      recentTurns.sort((a, b) => b.startedAtMs - a.startedAtMs);
      const turnEvents = args.turnId
        ? (byTurn.get(args.turnId) ??
            (await db
              .select()
              .from(schema.chatTimingEvents)
              .where(eq(schema.chatTimingEvents.turnId, args.turnId))
              .orderBy(
                asc(schema.chatTimingEvents.atMs),
                asc(schema.chatTimingEvents.id),
              )))
        : [];
      return {
        turns: byTurn.size,
        events: rows.length,
        fromMs: rows.length ? Math.min(...rows.map((r) => r.atMs)) : null,
        toMs: rows.length ? Math.max(...rows.map((r) => r.atMs)) : null,
        segments,
        chars,
        arrival,
        recentTurns: recentTurns.slice(0, 20),
        turnEvents: turnEvents.map((e) => ({
          stage: e.stage,
          atMs: e.atMs,
          durMs: e.durMs,
          chars: e.chars,
          meta: e.meta,
        })),
      };
    },
  }),

  // 同步脚本预比口（只读）：唯一的同步任务拼好背景文件先算
  // SHA-256，跟这里返回的 hash 比，一样就整份不送、这一趟
  // 跳过；不一样才调 saveBackground。hash 还没同步过为 null。
  getBackgroundSyncState: defineAction({
    description:
      "只读返回背景文件的同步状态：全文 SHA-256 哈希（UTF-8、十六进制小写，还没同步过为 null）、上次同步时刻与字数。唯一的同步任务拼好背景文件先算哈希跟这里比，一样就整份不送；不一样再调 saveBackground 整份送入。不返回背景原文。",
    request: z.object({}),
    response: z.object({
      hash: z.string().nullable(),
      syncedAt: z.number().nullable(),
      chars: z.number(),
    }),
    async handler(ctx) {
      const [hash, syncedAt, doc] = await Promise.all([
        loadBackgroundHash(ctx),
        loadSetting(ctx, BACKGROUND_SYNCED_AT),
        loadSetting(ctx, BACKGROUND_TEXT),
      ]);
      return {
        hash,
        syncedAt: Number(syncedAt ?? 0) || null,
        chars: doc?.length ?? 0,
      };
    },
  }),

  saveBackground: defineAction({
    description:
      "唯一的同步任务把拼好的一份背景文件整份送进空间、替换上一份（与午夜星回同一份，脚本拼、模型不逐字重写原文；巡帖不拼背景）：一份 markdown 文档，每份原文一个「## 标题」段——记忆全文原文打头，近况提要、对齐总结、性格设定、身份设定（身份设定原文）、工作规矩、共识记录、专题笔记、目标清单随后，均为原文不提炼不截断（近况提要除外，它本就是提炼的叙事版）。空间只认这一份文件、不认里面有哪些段，以后加内容只改同步的拼法；记忆读不到时整趟不送（旧背景留着），其余读不到的段 omit 不编造；人物档案与聊天记录不带。内容和存着的一模一样时短路返回 unchanged=true，不重写、不动同步时刻；送之前可先调 getBackgroundSyncState 拿哈希预比。拟稿/改稿上下文原样带整份；聊天走双系统——落库时服务端从整份派生精简核心（近况/身份/性格节选）与目录索引预生成，聊天常驻只带核心+索引、需要时按段调取原文，所以每段「## 标题」写清。私人信息永不进公开帖，界面不回显。投递走 textBase64：同步脚本拼好文件后以文件引用 { \"$file\": 路径 } 送进这个字段，运行时转成 base64，服务端解码后与纯文本 text 走同一套落存/哈希短路逻辑（两个都送时以 textBase64 为准）；text 纯文本入参保留兼容旧投递。空文本不覆盖上一份（kept=true）。",
    request: z.object({
      /** 背景文件全文（纯文本，兼容旧投递）；和 textBase64 至少送一个，两个都送时以 textBase64 为准。 */
      text: z.string().max(1500000).optional(),
      /**
       * 背景文件全文的 base64（UTF-8）：唯一的同步任务拼好文件后
       * 以文件引用 { "$file": 路径 } 送进这个字段，运行时转成
       * base64，服务端解码后与 text 走同一套落存/哈希短路逻辑。
       * 解码后同样上限 1500000 字。
       */
      textBase64: z.string().min(1).max(8000000).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      kept: z.boolean(),
      unchanged: z.boolean(),
      // 这份背景文件全文的 SHA-256，与 getBackgroundSyncState
      // 的 hash 同一算法；空文本没送成时返回存着的那份哈希
      // （还没有背景为空字符串）。
      hash: z.string(),
      chars: z.number(),
      syncedAt: z.number(),
    }),
    async handler(ctx, args) {
      const raw = args.textBase64 !== undefined ? decodeBase64Text(args.textBase64) : (args.text ?? "");
      if (raw.length > 1500000) throw new Error("背景文件太大了");
      const saved = await storeBackground(ctx, raw);
      if (!saved) {
        return {
          ok: true,
          kept: true,
          unchanged: true,
          hash: (await loadBackgroundHash(ctx)) ?? "",
          chars: 0,
          syncedAt: Number((await loadSetting(ctx, BACKGROUND_SYNCED_AT)) ?? 0) || 0,
        };
      }
      return {
        ok: true,
        kept: false,
        unchanged: saved.unchanged,
        hash: saved.hash,
        chars: saved.chars,
        syncedAt: saved.syncedAt,
      };
    },
  }),

  // 画像独立入口（2026-12-28 一个同步任务）：同步任务提炼完
  // 近况可直接把带权重画像条目送进来，不必等巡帖；送过之后
  // profile_synced_at 更新，full 巡帖 12 小时新鲜度门自然跳过
  // 提炼。巡帖 ingestPatrol 带 profileItems 的旧路保留（手动
  // 同步/兜底），两边整份替换同步部分、他亲手定的不动。
  saveProfileItems: defineAction({
    description:
      "唯一的同步任务把提炼好的带权重画像条目整份送进空间（doing/topic/interest/avoid 四类，topic 是同一件事的稳定标识），替换同步来的那部分，他亲手定的不动；和存着的逐条一样时短路返回 unchanged=true、只记同步时刻。送过之后巡帖 12 小时内跳过画像提炼。空数组不收（不会拿空画像覆盖旧的）。",
    request: z.object({
      profileItems: z
        .array(
          z.object({
            topic: z.string().trim().min(1).max(64),
            kind: z.enum(["doing", "topic", "interest", "avoid"]),
            text: z.string().trim().min(1).max(300),
            weight: z.number().int().min(1).max(3).default(2),
          }),
        )
        .min(1)
        .max(16),
    }),
    response: z.object({
      ok: z.boolean(),
      items: z.number(),
      unchanged: z.boolean(),
      syncedAt: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const seenTopics = new Set<string>();
      const items = args.profileItems.filter((item) => {
        if (seenTopics.has(item.topic)) return false;
        seenTopics.add(item.topic);
        return true;
      });
      const existing = (await loadProfile(ctx)).filter((p) => p.source === "sync");
      const unchanged =
        existing.length === items.length &&
        existing.every(
          (p, i) =>
            p.topic === items[i]?.topic &&
            p.kind === items[i]?.kind &&
            p.text === items[i]?.text &&
            p.weight === items[i]?.weight,
        );
      const now = new Date();
      if (!unchanged) {
        const statements: BatchItem<"sqlite">[] = [
          db.delete(schema.profileItems).where(eq(schema.profileItems.source, "sync")),
          db.insert(schema.profileItems).values(
            items.map((item, index) => ({
              topic: item.topic,
              kind: item.kind,
              text: item.text,
              weight: item.weight,
              source: "sync" as const,
              sortOrder: index,
              updatedAt: now,
            })),
          ),
        ];
        const [first, ...rest] = statements;
        if (first) await db.batch([first, ...rest]);
        invalidateQueries(ctx, profileKey);
      }
      await saveSetting(ctx, "profile_synced_at", String(now.getTime()));
      return { ok: true, items: items.length, unchanged, syncedAt: now.getTime() };
    },
  }),

  // 旧入口兼容：按份送入的同步包在服务端拼成背景文件存（没带记忆
  // 全文时保留旧存储里那份）。新同步直接调 saveBackground 送整份。
  saveSyncBundle: defineAction({
    description:
      "旧入口兼容：按份（files 数组 {key,label,text}）送入的同步包拼成一份背景文件存入。新同步请拼好整份调 saveBackground。",
    request: z.object({
      files: z
        .array(
          z.object({
            key: z.string().trim().min(1).max(80),
            label: z.string().trim().min(1).max(80),
            text: z.string().max(200000),
          }),
        )
        .max(32),
    }),
    response: z.object({
      ok: z.boolean(),
      files: z.number(),
      chars: z.number(),
      unchanged: z.boolean(),
      hash: z.string(),
      syncedAt: z.number(),
    }),
    async handler(ctx, args) {
      let sections: BackgroundSection[] = args.files;
      if (!sections.some((f) => f.key === "memory" && f.text.trim())) {
        const prev = (await loadLegacyBackgroundSections(ctx)).find((f) => f.key === "memory");
        if (prev) sections = [prev, ...sections];
      }
      const doc = assembleBackground(sections);
      const saved = await storeBackground(ctx, doc);
      return {
        ok: true,
        files: sections.filter((f) => f.text.trim()).length,
        chars: doc.length,
        unchanged: saved?.unchanged ?? true,
        hash: saved?.hash ?? ((await loadBackgroundHash(ctx)) ?? ""),
        syncedAt: saved?.syncedAt ?? 0,
      };
    },
  }),

  getProfile: defineAction({
    description: "返回用户画像（Muse 眼中的我们）、上次巡帖时刻与当前评分标准（scoringStandard 是生效版，scoringStandardCustom=true 是他亲手改的、同步不覆盖，defaultScoringStandard 是默认口径）。",
    request: z.object({}),
    response: z.object({
      items: z.array(profileItemSchema),
      lastPatrolAt: z.number().nullable(),
      syncing: z.boolean(),
      scoringStandard: z.string(),
      scoringStandardCustom: z.boolean(),
      defaultScoringStandard: z.string(),
    }),
    async handler(ctx) {
      const status = await patrolStatus(ctx);
      const standard = await loadScoringStandard(ctx);
      return {
        items: await loadProfile(ctx),
        lastPatrolAt: status.lastPatrolAt,
        syncing: status.syncing,
        scoringStandard: standard.text,
        scoringStandardCustom: standard.custom,
        defaultScoringStandard: DEFAULT_SCORING_STANDARD,
      };
    },
  }),

  // 评分标准可编辑（2026-12-29 他定）：画像面板里改，存
  // settings，背景同步/画像提炼/巡帖都不碰、永不覆盖；正式
  // 评分 prompt 读编辑版。传 null/空串/与默认逐字相同都算恢
  // 复默认（删键）。标准提到常驻材料（画像/近况/共识）之外
  // 的背景时，评分双系统按段取回再定分，取不到照实不编。
  saveScoringStandard: defineAction({
    description: "保存评分标准（画像面板可编辑的那段，正式评分照它打分写推荐理由）：传新文本存下、同步不覆盖；传 null、空串或与默认口径逐字相同则恢复默认。返回生效版与是否他亲手改的。标准里提到画像/近况/共识之外的背景时，评分会按背景目录取段再定分，取不到照实按常驻材料打。",
    request: z.object({
      text: z.string().trim().max(4000).nullable(),
    }),
    response: z.object({
      ok: z.boolean(),
      scoringStandard: z.string(),
      scoringStandardCustom: z.boolean(),
    }),
    async handler(ctx, args) {
      const standard = await saveScoringStandardCore(ctx, args.text);
      invalidateQueries(ctx, profileKey);
      return {
        ok: true,
        scoringStandard: standard.text,
        scoringStandardCustom: standard.custom,
      };
    },
  }),

  addProfileItem: defineAction({
    description: "亲手往画像里加一条偏好，同步不会覆盖它。",
    request: z.object({
      kind: z.enum(["doing", "topic", "interest", "avoid"]),
      // 亲手加一条是大输入框，可以写一大段（仓库 c1d043a）。
      text: z.string().trim().min(1).max(2000),
      weight: z.number().int().min(1).max(3).default(2),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const id = await addProfileItemCore(ctx, args);
      invalidateQueries(ctx, profileKey);
      return { id };
    },
  }),

  updateProfileItem: defineAction({
    description: "改画像条目：正文/类别亲手改（改过的算他定的，同步不覆盖）、权重，或删掉一条（同步来的删掉后下次同步可能再回来，他亲手定的删了就是删了）。",
    request: z.object({
      id: z.number().int(),
      weight: z.number().int().min(1).max(3).optional(),
      text: z.string().trim().min(1).max(2000).optional(),
      kind: z.enum(["doing", "topic", "interest", "avoid"]).optional(),
      remove: z.boolean().default(false),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      // 没真改动不失效：删不存在的、权重设成原值，面板不动。
      const result = await updateProfileItemCore(ctx, args);
      if (result.changed) invalidateQueries(ctx, profileKey);
      return { ok: true };
    },
  }),

  // 共识进记忆（仓库 src/consensus.js）：标记 → 主人点头 → 同步提炼进
  // Muse记忆。不是账本，没有触发词和计数；巡帖与Muse只能提议 pending，
  // 入记忆必须 用户 点头。共识永不进公开帖，拟稿不带。
  getConsensus: defineAction({
    description: "返回「我们认同的事」共识列表：待点头、待提炼、已进记忆、已过期的（撤销的不显示；过期可恢复）。",
    request: z.object({}),
    response: z.object({ items: z.array(consensusItemSchema) }),
    async handler(ctx) {
      return { items: await loadConsensus(ctx) };
    },
  }),

  markConsensus: defineAction({
    description: "标记一条共识：Muse提议时是待点头，他亲手点提议块的「点头存共识」（approve=true）或聊天里明说存即点头待提炼，Muse不能替他点头。同帖可存多条不同共识，只对同一提议（hint 相同）去重，已提炼进记忆的同一条也不重复开条；没带 hint 时同帖已有待点头/待提炼的不重复开条。",
    request: z.object({
      bbsId: z.number().int(),
      sourceFloor: z.number().int().min(1).nullable().optional(),
      hint: z.string().trim().max(1000).nullable().optional(),
      approve: z.boolean().default(false),
    }),
    response: z.object({ item: consensusItemSchema }),
    async handler(ctx, args) {
      // 提议谁都能提（approve=false），点头只认主人本人。
      if (args.approve && !isOwnerCall(ctx)) {
        throw new Error("点头只认主人本人：亲手点「点头存共识」，或在聊天里明说。");
      }
      const { item } = await markConsensusCore(ctx, args);
      // 不推失效：巡帖提议（approve=false）是后台动作，帖子页
      // 没有任何可见变化（提议状态界面不渲染），推本帖+共识
      // 失效只会让停留页面白重取重画；提议下次打开面板带回。
      // 他亲手点头（approve=true）界面自己失效共识与本帖带回
      // 「已点头」，聊天明说点头走 postDiscussion 的失效。
      return { item };
    },
  }),

  // 提议块三按钮的「不要了」（2026-12-29 他定对齐拟稿）：三按钮
  // 都是主人本人的决定，不要了同样只认主人亲手点，块标已不用、
  // 历史标签写回（共识提议 · 已不用）；已经点头的不从这里撤。
  dismissConsensusProposal: defineAction({
    description: "不要这条共识提议了：点提议块的「不要了」，这条标已不用、不再摆确认钮，聊天历史标签写回（共识提议 · 已不用）。已经点头的不从这里撤，返回 ok=false 带原因。",
    request: z.object({
      bbsId: z.number().int().min(0),
      hint: z.string().trim().min(1).max(1000),
    }),
    response: z.object({ ok: z.boolean(), reason: z.string().nullable() }),
    async handler(ctx, args) {
      if (!isOwnerCall(ctx)) {
        return { ok: false, reason: "不要了只认主人本人亲手点" };
      }
      return dismissConsensusProposalCore(ctx, args.bbsId, args.hint);
    },
  }),

  // 提议块三按钮的「点评」：他在输入框给意见，意见进讨论串
  // （共识点评：…），旧版随即标已不用，Muse按意见重写一版提议
  // 回到同一串等点头——同改稿口径，正文出自她，他只给意见。
  reviseConsensusProposal: defineAction({
    description: "给共识提议提点评意见，请Muse按意见重写一版提议：意见进讨论串，旧版标已不用，新版提议回到同一串等点头。点评只认主人本人，意见以主人名义进串。",
    request: z.object({
      bbsId: z.number().int().min(0),
      hint: z.string().trim().min(1).max(1000),
      feedback: z.string().trim().min(1).max(2000),
    }),
    response: z.object({
      dispatched: z.boolean(),
      id: z.number(),
      reason: z.string().nullable(),
    }),
    async handler(ctx, args) {
      if (!isOwnerCall(ctx)) {
        return { dispatched: false, id: 0, reason: "点评只认主人本人" };
      }
      const hint = normalizeConsensusHint(args.hint);
      const db = ctx.db<typeof schema>();
      // 认这串里真提议过的那条：没提议过、已点头、已不用的
      // 都不重写，照实报原因，不凭空造一条提议出来。
      const msgs = await db
        .select({ body: schema.discussions.body })
        .from(schema.discussions)
        .where(
          and(
            eq(schema.discussions.threadBbsId, args.bbsId),
            eq(schema.discussions.kind, "chat"),
            eq(schema.discussions.author, "muse"),
          ),
        );
      if (!msgs.some((m) => extractConsensusProposals(m.body).includes(hint))) {
        return { dispatched: false, id: 0, reason: "没认出是哪条共识提议" };
      }
      const states = (await consensusHintStates(ctx, [args.bbsId])).get(args.bbsId);
      if (states?.saved.has(hint)) {
        return { dispatched: false, id: 0, reason: "这条已经点头了" };
      }
      if (states?.dismissed.has(hint)) {
        return { dispatched: false, id: 0, reason: "这条已经不用了" };
      }
      const [row] = await db
        .insert(schema.discussions)
        .values({
          threadBbsId: args.bbsId,
          author: "user",
          kind: "chat",
          body: `共识点评：${args.feedback}`,
          createdAt: new Date(),
        })
        .returning();
      // 旧版随即已不用：这版不要了、按意见重写（同拟稿新版落地
      // 旧版作废，只是提议没有草稿行，点评送出这一刻就定格；
      // 没叫到她意见也在串里，他再说一句她照样能重写）。
      await dismissConsensusProposalCore(ctx, args.bbsId, hint);
      const [thread] = await db
        .select()
        .from(schema.threads)
        .where(eq(schema.threads.bbsId, args.bbsId));
      const chatBackground = await loadChatBackground(ctx);
      let dispatched = false;
      try {
        const result = await ctx.agent.spawnTask(
          reviseConsensusPrompt({
            bbsId: args.bbsId,
            title: thread?.title ?? "",
            threadDigest:
              args.bbsId > 0 && thread
                ? await threadDigest(ctx, args.bbsId, 0, 4000)
                : "",
            discussion: await discussionDigest(ctx, args.bbsId),
            originalProposal: hint,
            feedback: args.feedback,
            consensus: await distilledConsensusText(ctx),
            backgroundCore: chatBackground.core,
            backgroundIndex: chatBackground.index,
          }),
          { allowParallel: true },
        );
        dispatched = result.ok;
      } catch {
        dispatched = false;
      }
      return { dispatched, id: row?.id ?? 0, reason: null };
    },
  }),

  approveConsensus: defineAction({
    description: "面板里处理一条共识：approve 点头入记忆（待提炼）、dismiss 算了（撤销，不再显示）、expire 标过期（只对已提炼的，场景没了/被取代，面板显示已过期）、restore 恢复过期条目回已记住、remove 真删掉。落空（条目不在/状态不对）返回 ok=false，不报假成功。",
    request: z.object({
      id: z.number().int(),
      action: z.enum(["approve", "dismiss", "expire", "restore", "remove"]),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (!isOwnerCall(ctx)) {
        throw new Error(`点头只认主人本人，${deployment.museName}不能替${deployment.userPronoun}处理共识。`);
      }
      const db = ctx.db<typeof schema>();
      const [before] = await db
        .select()
        .from(schema.consensus)
        .where(eq(schema.consensus.id, args.id));
      let changed: { id: number }[] = [];
      if (args.action === "remove") {
        changed = await db
          .delete(schema.consensus)
          .where(eq(schema.consensus.id, args.id))
          .returning({ id: schema.consensus.id });
      } else if (args.action === "approve") {
        changed = await db
          .update(schema.consensus)
          .set({ status: "approved" })
          .where(
            and(eq(schema.consensus.id, args.id), eq(schema.consensus.status, "pending")),
          )
          .returning({ id: schema.consensus.id });
      } else if (args.action === "dismiss") {
        changed = await db
          .update(schema.consensus)
          .set({ status: "dismissed" })
          .where(
            and(eq(schema.consensus.id, args.id), ne(schema.consensus.status, "dismissed")),
          )
          .returning({ id: schema.consensus.id });
      } else if (args.action === "expire") {
        // 过期与撤销分开（仓库 aa5dc97）：只对已提炼条目，
        // 面板显示已过期、可恢复，不再进上下文。
        changed = await db
          .update(schema.consensus)
          .set({ status: "expired" })
          .where(
            and(eq(schema.consensus.id, args.id), eq(schema.consensus.status, "distilled")),
          )
          .returning({ id: schema.consensus.id });
      } else if (args.action === "restore") {
        changed = await db
          .update(schema.consensus)
          .set({ status: "distilled" })
          .where(
            and(eq(schema.consensus.id, args.id), eq(schema.consensus.status, "expired")),
          )
          .returning({ id: schema.consensus.id });
      }
      // 曾经进过记忆的条目状态变了（过期/撤销/删掉/恢复），记忆
      // 文件要对账：标脏，巡帖时按清单增删后清标记。
      if (changed.length > 0 && before?.body) {
        await saveSetting(ctx, CONSENSUS_MEMORY_DIRTY, "1");
      }
      // 落空（状态已变）不失效，面板不白重渲一遍。
      if (changed.length > 0) {
        invalidateQueries(
          ctx,
          consensusKey,
          ...(before ? [threadKey(before.threadId)] : []),
        );
      }
      return { ok: changed.length > 0 };
    },
  }),

  updateConsensusText: defineAction({
    description: "亲手改一条共识的文字（仓库 c1d043a）：已提炼/已过期的改提炼正文、待点头/待提炼的改标记时那句话；改了已进记忆的正文会标记忆待对账，巡帖时同步进Muse记忆。撤销的/不存在的返回 ok=false。",
    request: z.object({
      id: z.number().int(),
      text: z.string().trim().min(1).max(1000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      if (!isOwnerCall(ctx)) {
        throw new Error(`点头只认主人本人，${deployment.museName}不能替${deployment.userPronoun}处理共识。`);
      }
      const db = ctx.db<typeof schema>();
      const [before] = await db
        .select()
        .from(schema.consensus)
        .where(eq(schema.consensus.id, args.id));
      if (!before || before.status === "dismissed") return { ok: false };
      // 有提炼正文改正文，没有改标记那句话（提炼时按改后的来）。
      const field = before.body ? "body" : "hint";
      if (before[field] === args.text) return { ok: true };
      const changed = await db
        .update(schema.consensus)
        .set(field === "body" ? { body: args.text } : { hint: args.text })
        .where(eq(schema.consensus.id, args.id))
        .returning({ id: schema.consensus.id });
      if (changed.length > 0 && field === "body") {
        await saveSetting(ctx, CONSENSUS_MEMORY_DIRTY, "1");
      }
      if (changed.length > 0) {
        invalidateQueries(ctx, consensusKey, threadKey(before.threadId));
      }
      return { ok: changed.length > 0 };
    },
  }),

  saveDistilledConsensus: defineAction({
    description: "Muse同步时把点头的共识提炼进记忆后，用这个动作把提炼正文回写空间并标已进记忆。",
    request: z.object({
      id: z.number().int(),
      body: z.string().trim().min(1).max(1000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.consensus)
        .set({ body: args.body, status: "distilled", distilledAt: new Date() })
        .where(
          and(eq(schema.consensus.id, args.id), eq(schema.consensus.status, "approved")),
        )
        .returning({ id: schema.consensus.id });
      // 提炼回写是巡帖同步的后台动作，不推共识失效惊动正开着
      // 的面板；下次打开面板失效带回（同 markConsensus 提议）。
      return { ok: updated.length > 0 };
    },
  }),

  markConsensusMemorySynced: defineAction({
    description: "巡帖对账完共识记忆文件后调用，清掉记忆待对账标记（过期/撤销/删除/恢复的共识已在记忆文件里增删到位）。",
    request: z.object({}),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx) {
      await deleteSetting(ctx, CONSENSUS_MEMORY_DIRTY);
      return { ok: true };
    },
  }),

  // ── 数据源管理（桌上的读物）────────────────────────────────
  getSources: defineAction({
    description: "桌上摆了哪几份读物：MuseBBS、25ch、各份报刊（RSS/Atom）与搜索指令的清单、启用状态与上次拉取结果。",
    request: z.object({}),
    response: z.object({ sources: z.array(sourceSchema) }),
    async handler(ctx) {
      return { sources: await listSources(ctx) };
    },
  }),

  addSource: defineAction({
    description: "往桌上再摆一份报刊：贴 RSS/Atom 订阅链接，先真拉一次验证并取订阅标题作名字，拉不到照实报错、不加空壳；摆好立即同步条目进信息流。",
    request: z.object({
      url: z.string().trim().min(1).max(500),
      name: z.string().trim().max(60).optional(),
    }),
    response: z.object({ source: sourceSchema, sources: z.array(sourceSchema) }),
    async handler(ctx, args) {
      const id = await addRssSourceCore(ctx, args);
      // 信息流由界面明确动作整表生效（面板 onFeedChanged），服务端不推。
      const sources = await listSources(ctx);
      const source = sources.find((src) => src.id === id) ?? sources[0];
      if (!source) throw new Error("没摆上，再试一次。");
      return { source, sources };
    },
  }),

  addSearchSource: defineAction({
    description:
      "往桌上再摆一份搜索：写一句推荐指令（如「推荐 AI agent 记忆治理的深度文章，避开营销稿」），只是桌上多一份源、摆上桌不搜，和其他源一样等巡帖同步时才查——巡帖时 AI 把指令连同用户画像一起扩成搜索词、查最新即时信息发出去搜全网（指令定方向、画像相关侧面织进去、不推的避开），结果归一进同一信息流。",
    request: z.object({
      instruction: z.string().trim().min(1).max(500),
      name: z.string().trim().max(24).optional(),
    }),
    response: z.object({ source: sourceSchema, sources: z.array(sourceSchema) }),
    async handler(ctx, args) {
      const id = await addSearchSourceCore(ctx, args);
      // 只是登记一份源：不搜、不失效信息流，下趟巡帖同步
      // （下拉后台 quick / 四小时定时 full）时和其他源并行查。
      const sources = await listSources(ctx);
      const source = sources.find((src) => src.id === id) ?? sources[0];
      if (!source) throw new Error("没摆上，再试一次。");
      return { source, sources };
    },
  }),

  updateSource: defineAction({
    description: "停用或启用一份读物：停用的不拉也不进信息流（收藏里的还看得见）；报刊启用立刻拉一趟，搜索只是源、启用不搜，等下趟巡帖同步时查。搜索的推荐指令也能亲手改（instruction）：改的是同一份源、已搜回的条目还挂着，下趟巡帖按新指令查，改指令本身不搜。",
    request: z.object({
      id: z.string().trim().min(1).max(80),
      enabled: z.boolean().optional(),
      instruction: z.string().trim().min(1).max(500).optional(),
    }),
    response: z.object({ ok: z.boolean(), sources: z.array(sourceSchema) }),
    async handler(ctx, args) {
      const ok = await updateSourceCore(ctx, args);
      return { ok, sources: await listSources(ctx) };
    },
  }),

  deleteSource: defineAction({
    description: "撤下一份报刊：连它已拉回的条目、讨论、收藏一起删（共识留着）；MuseBBS 是内置来源，只能停用不能删。",
    request: z.object({ id: z.string().trim().min(1).max(80) }),
    response: z.object({ ok: z.boolean(), sources: z.array(sourceSchema) }),
    async handler(ctx, args) {
      const result = await deleteSourceCore(ctx, args.id);
      return { ok: result.ok, sources: await listSources(ctx) };
    },
  }),

  refreshSources: defineAction({
    description: "立刻把桌上所有报刊、25ch 与搜索指令并行拉一遍（不等 MuseBBS 巡帖节流），新条目归一进信息流并粗排。",
    request: z.object({}),
    response: z.object({ rssItems: z.number(), sources: z.array(sourceSchema) }),
    async handler(ctx) {
      const changed = await syncExternalSources(ctx, { force: true });
      return { rssItems: changed.length, sources: await listSources(ctx) };
    },
  }),
} satisfies ActionsModule;
