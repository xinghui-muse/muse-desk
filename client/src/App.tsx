// Muse 同桌界面（空间代码是源头，muse-desk 仓库是派生版）：
// 停留不刷新——自动更新只为正在等的东西（等回复/等评注/拉楼/发帖/
// 最后一楼，都有期限，到期停轮询），到底静默查新楼带五分钟冷却、
// 底部加载区只有一个等高槽位不翻面，新楼只追加在现有楼后面；
// 后台巡帖只落库、不惊动正在看的页面：服务端定向失效（写了什么
// 只失效什么，没真变化不失效，存量帖不整批重评），信息流卡片内容
// 整份冻结、重排与新内容延到切页签/下拉/返回/手动巡帖回来时再生效，
// 生效意图绑触发页签且过期作废，停留时只在巡帖落地那一刻提示一次；查询
// 不按时间过期、聚焦切回、断线重连自动重取，本地写操作不把所有
// 缓存标过期；信息流锚点随走随存，重载回来对回原卡不回列表顶；
// 外壳真重载（新版发布/webview 回收）拦不住，正在看的信息流与
// 随处聊讨论随走随存快照，重载首帧按快照画全、真数据后台按冻结
// 纪律对账，不先空白再整页冒出来；每次启动记一笔 client_boot
// （navigation 类型+启动计数），重载与界面重渲事后分得清。内容没变
// 不重渲（notifyOnChangeProps 只认数据变化），不用整页/整列表
// 刷新实现功能。进帖加载整串同样不重画：楼层未齐只画从主楼起的
// 连续段（巡帖只缓存了最后一楼时不拿它当正文），落点楼在首帧就
// 同步落好不先画一遍顶部，整串落地插入的楼不顶走正在读的那楼
// （视口锚保位），新楼只补在不打扰视口的地方。帖子页外壳（页眉/
// 标题/头像钮/底部槽位）进帖首帧就按列表卡片画全，数据落地只填
// 楼层区；页眉与头像钮 memo 隔离、落地状态渲染时推导一帧完成，
// 不让内容区之外的东西跟着数据一起冒出来、翻面。初次进入信息流首帧一帧到位：首份数据落地前只露同色底，页眉/
// 来源条/未读角标/卡片/悬浮钮（含 ↓）同一帧画全，不分骨架→来源
// 条撑高→↓ 晚冒三波；慢过 1.5 秒退回骨架照实等。未读角标出现/
// 消失与整表生效同帧：生效判定渲染时推导、页签提前预取、进帖
// 已读返回帧本地先行，不骑延迟落地的整表换上闪一下。最新页进帖后台三趟落地（切页签的 quick 巡帖、整串拉楼、正式评）不连环重画：巡帖重送没变的最后一楼不刷 syncedAt、进帖补楼楼没齐不算落地底部槽位不翻面、正式评没追加新评注不失效本帖。
// 五页签（通知与「我的」分开，混在一起不好找）、三种落点、跳楼高亮、跳到底部钮、讨论浮坞（收起只剩漂浮头像钮）、
// 滚动与重载恢复、细金线聚焦、
// 收藏撤销、画像面板。等待回复时状态只进输入框占位并停用输入；
// 可执行建议的代码块带一键复制，共识块后跟自己的三钮（点头存共识/点评/不要了），
// 聊天面板打开回到上次停留处、没记录默认最底，草稿同算历史；评注不进聊天，逐楼挂在各自楼下。聊天/评注里帖子引用标记
// [[帖123|thread/123]]（带 #楼号/评注，链接文字短形式、帖名在正文里说）渲染成与 #N 楼同套链接，点开直达帖子/那楼/最新评注；界面命令另有直达评注、打开画像、切来源、
// 信息流滚到某卡、译某楼。画像面板有
// 「我们认同的事」——认同的东西经他点头提炼进Muse记忆。草稿改稿走
// 「点评」：他只在输入框给意见，Muse重写正文，不直接改正文。帖内
// 聊天与拟稿点评全程原地更新：输入文字只住输入框、打字不重渲整页，
// 回复/草稿落地只追加气泡/换草稿卡状态，楼层列与滚动锚点不动
// （冻结快照合并渲染时推导，楼层未齐期间不整份生效）。五页签长文
// 统一收 8 行可展开，「通知」的引用回复与「我的」自己回复同口径。
// 名字、代词与头像走部署身份 deployment.ts（文案占位在
// i18n.ts 按部署填），代码不写死个人内容；空间代码覆盖同步
// 进仓库时不覆盖部署文件与头像图。
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { deployment } from "./deployment";
import { setUiLang, t, tf, tServer, uiLang, type UiLang } from "./i18n";
import { VoiceInput, voiceInputSupported, type VoiceInputState } from "./voiceInput";

const FIELDS = actionFields<typeof Actions>();

// Muse 头像先解码好：首帧门控放行那一帧页眉与悬浮钮一起画全，
// 不让头像图晚到在圆框里再冒一次（首帧一帧到位）。
if (deployment.avatarUrl) {
  const avatarPreload = new Image();
  avatarPreload.src = deployment.avatarUrl;
  void avatarPreload.decode().catch(() => {});
}

// 页面巡帖禁掉、信息流与巡帖解耦（他定，先禁页面巡帖排查全部
// 重画，再定解耦）：页眉巡帖钮、切「最新」quick 同步、最新页缺
// 最后一楼自动补拉、画像面板「同步近况并巡帖」都不再从页面派
// 巡帖；服务端 refreshPatrol 同步拦带参数的调用，只放行每四小时
// 定时那趟无参调用（定时巡帖 full 兜底，通知/我的靠下拉 quick
// 增量跟上）与
// 下拉触发的后台 quick 同步（background=true）。下拉先读本地库
// 把已同步的新帖摆出来，同时后台派一趟 quick 同步（不挂提示、
// 不等它回来），落地只落库不推页面——这趟拉回来的下次下拉/
// 切页签/返回时读本地库带出来。定时巡帖同理静默落库，页面停留
// 时不轮询巡帖状态、不被落地推送惊动。帖子拉新楼
// （refreshThreadFloors：进帖补整串、末尾「看看有没有新楼」、滚到底
// 静默查）不在禁列，照常。恢复页面巡帖把这里改回 true、服务端
// PAGE_PATROL_DISABLED 改回 false 即可，其余机制原样保留。
const PAGE_PATROL_ENABLED = false;

// 停留不刷新（空间适配层）：查询不按时间过期、切回来/断线重连
// 也不自动重取，缓存整场会话保留——更新只来自定向失效（服务端
// 写了什么失效什么）、有期限的等待轮询，和他自己的动作（切页签、
// 返回、下拉、手动巡帖）。以前默认 staleTime 30 秒 + 重连重取 +
// 本地写操作把所有查询标过期并清掉不活跃缓存，停一会儿切回来
// 就整页重取、甚至先空白再回来，看着就是页面在刷新。
// 例外：帖子/随处聊/画像/共识是「打开才挂载」的查询，关着时被
// 定向失效只会标脏、没人重取；它们单独 refetchOnMount:true——
// staleTime Infinity 下只有被失效过的才在打开时重取，没失效的
// 照样用缓存瞬间打开。以前一律 false，巡帖给本帖追加了新楼、
// 共识在聊天里撤了，重新打开还是旧内容，要靠轮询/手动才跟上。
const STAY_PUT_QUERY = {
  staleTime: Infinity,
  gcTime: Infinity,
  refetchOnMount: false,
  refetchOnReconnect: false,
  // 窗口聚焦/切回前台也不自动重取：以前没写这一项，吃的是
  // React Query 默认 true——查询被定向失效标脏后若当时没重取成
  // （页面在后台、查询停用），切回来聚焦那一刻就补一趟重取，
  // 数据落地再过冻结合并，停留页面白白动一遍。更新只认定向
  // 失效当场重取、等待轮询和他自己的动作，聚焦本身不算动作。
  refetchOnWindowFocus: false,
} as const;
// 本地写操作只失效它真正改了的那一面（各 mutation 的 onSuccess
// 里写明），不让 SDK 把所有查询标过期、清掉不活跃缓存。
const STAY_PUT_MUTATION = { meta: { skipAutoInvalidate: true } } as const;

type Feed = ApiResponse<typeof api, "getFeed">;
type Card = Feed["cards"][number];
type ThreadData = ApiResponse<typeof api, "getThread">;
type Profile = ApiResponse<typeof api, "getProfile">;
type Consensus = ApiResponse<typeof api, "getConsensus">;
// 通知与「我的」分开两个页签（他 2026-12-28：混在一起内容不
// 好找）：「通知」只放别人引用/回复的通知，未读角标挂在它上面；
// 「我的」只放自己发过的帖/回复。
type Tab = "foryou" | "latest" | "favorites" | "notifications" | "mine";
// 界面命令结构化（仓库 b35289b）：Muse解读他最后一句，回复时带
// 标准命令落 action 行，界面轮询到执行一次（按行 id 去重、刷新
// 不重演）。点头类（发帖/存共识）不进命令；撤销共识开放给她
// （仓库 2845dab），服务端已执行，界面收到只刷新共识状态。
type UiAction =
  // seed 只给界面内点已发新帖落款用（草稿卡知道标题/板块）：
  // 新帖还不在冻结的信息流快照里，不带 seed 进帖首帧页眉只有
  // 「帖子」、标题空白，数据落地整页冒出来像刷新。命令行的
  // open_thread 不带 seed，照旧按信息流快照找。
  | { type: "open_thread"; threadId: number; seed?: ThreadSeed }
  | { type: "dismiss"; threadId: number }
  // 收藏记楼号：带 floor 收那一楼，不带缺省 0=整帖。
  | { type: "favorite"; threadId: number; floor?: number }
  | { type: "switch_tab"; tab: Tab }
  | { type: "back_to_feed" }
  | { type: "jump_floor"; floor: number; threadId?: number }
  | { type: "withdraw_consensus"; hint?: string; threadId?: number }
  // 拟稿/作废拟稿（仓库 56c52cd）：服务端已落草稿卡/作废，界面
  // 收到只刷新讨论串把卡带出来。
  | { type: "draft_reply"; threadId?: number }
  | { type: "draft_new_post" }
  | { type: "discard_draft"; threadId?: number }
  // 2026-12-28 他定补五条跳转：直达评注（threadId 省略是当前帖、
  // annotationId 省略落最新一条、floor 是它挂的楼）、打开用户
  // 画像/共识面板、切来源筛选（source 是服务端解析好的规范 id，
  // 空串=全部）、信息流滚到某帖的卡、译某楼并落到那楼。
  | { type: "open_annotation"; threadId?: number; annotationId?: number; floor?: number }
  | { type: "open_profile" }
  | { type: "switch_source"; source: string }
  | { type: "scroll_feed"; threadId: number }
  | { type: "translate_floor"; floor: number; threadId?: number }
  // 配置类（2026-12-29 他定补齐）：服务端已执行，落行是规范形
  // （来源 id/语言码），界面只刷新对应面：评分标准/画像刷画像
  // 查询，来源增删停启刷来源+信息流，切语言本地换语言整表生
  // 效，共识过期/恢复刷共识与那帖。删掉正读的文章所在来源时
  // currentThreadDeleted 带人回信息流。
  | { type: "set_scoring_standard"; custom?: boolean }
  | { type: "update_profile"; op: "add" | "update" | "remove"; id?: number }
  | { type: "add_source"; kind: "rss" | "search"; sourceId?: string }
  | { type: "toggle_source"; source: string; enabled?: boolean }
  | { type: "delete_source"; source: string; currentThreadDeleted?: boolean }
  | { type: "set_language"; language: UiLang }
  | { type: "expire_consensus"; op: "expire" | "restore"; threadId?: number };

// 聊天/评注里帖子引用标记 [[帖123|thread/123]]、[[帖123#21|thread/123#21]]、
// [[帖123评注|thread/123评注]]（她写标记、不手写 URL，帖名在正文里说）：FloorRefText
// 渲染成与 #N 楼同套的金色点线链接，点开转成同一套界面命令直达。
type ThreadRef = { threadId: number; floor?: number; annotation?: boolean };
function threadRefAction(ref: ThreadRef): UiAction {
  if (ref.annotation) return { type: "open_annotation", threadId: ref.threadId };
  if (ref.floor) return { type: "jump_floor", floor: ref.floor, threadId: ref.threadId };
  return { type: "open_thread", threadId: ref.threadId };
}

const TABS: { key: Tab; label: string }[] = [
  { key: "foryou", label: "推荐" },
  { key: "latest", label: "最新" },
  { key: "favorites", label: "收藏" },
  { key: "notifications", label: "通知" },
  { key: "mine", label: "我的" },
];

// 信息流快照（停留不刷新）：正在看的列表顺序、成员与卡片内容
// 整份冻结，后台巡帖落库只更新未读数，落地那一刻提示一次（最新页
// 缺的那一楼拉到原地换上除外）；新顺序、新卡与卡片新内容等切
// 页签/下拉/返回列表/手动巡帖回来时再生效。
// 卡片身份：收藏页同一帖可有多张卡（一条收藏一张，记楼号），
// 身份带上收藏楼号，快照合并/锚点/列表 key 都认它，不串卡。
function cardKey(card: Card): string {
  return card.favoriteEntryFloor === null
    ? String(card.bbsId)
    : `${card.bbsId}:fav${card.favoriteEntryFloor}`;
}

function feedSequenceKey(data: Feed): string {
  return [
    data.cards.map(cardKey).join(","),
    data.myPosts
      .map((p) => `${p.threadBbsId}:${p.postNumber}[${p.quotes.map((q) => q.bbsId).join(",")}]`)
      .join(","),
    data.notifications.map((n) => n.bbsId).join(","),
  ].join("|");
}

function mergeFeedSnapshot(
  displayed: Feed,
  incoming: Feed,
  pendingCardTranslation?: Set<number>,
  frozen = false,
): Feed {
  const incomingCards = new Map(incoming.cards.map((c) => [cardKey(c), c]));
  // 停留时整页冻结，不只卡片：未读角标、来源条、我的/通知也一并
  // 冻住——后台巡帖落库后只要有任何一处失效把信息流重取回来，
  // 角标冒出来、来源条换一排、缺的那一楼原地换上，都是正在看的
  // 页面自己动了。后台更新只落库，切页签/下拉/返回/手动巡帖回来
  // 整表生效（解耦口径，未读数那时一起跟上）。例外只有他正等、
  // 亲手触发的内容：页面巡帖开着时最新页缺的那一楼拉到原地换上
  // （页面巡帖禁掉期间没人在等它，定时巡帖补上的下次下拉带出），
  // 和他亲手点「翻译」的那张卡译好原地换（只换那张、不重排；
  // 以前点译也走冻结，译好带回来卡片还是原文，白重取一遍）。
  // 自己的收藏/不感兴趣/聊天代办都走整表生效窗，不靠这里补。
  const mappedCards = displayed.cards.map((c) => {
    const next = incomingCards.get(cardKey(c));
    if (!next) return c;
    if (PAGE_PATROL_ENABLED && isMissingLastFloor(c) && !isMissingLastFloor(next))
      return next;
    if (
      pendingCardTranslation?.has(c.bbsId) &&
      next !== c &&
      (next.translated || !next.needsTranslation)
    ) {
      pendingCardTranslation.delete(c.bbsId);
      return next;
    }
    // 翻译在途标记单独放行（他 2026-12-28：后台在译按钮明说
    // 「正在翻译中」）：只换这一位、内容顺序不动，译完标记摘
    // 掉按钮回「翻译」，译文仍等他点/切页签才换上，不惊动
    // 正读的列表。冻结期间照旧排队。
    if (!frozen && next.translating !== c.translating)
      return { ...c, translating: next.translating };
    return c;
  });
  const myPosts = displayed.myPosts;
  const notifications = displayed.notifications;
  const sameList = <T,>(a: T[], b: T[]) =>
    a.length === b.length && a.every((item, i) => item === b[i]);
  // 卡片一张没换就连数组引用一起留旧的：巡帖落地只改巡帖提示时，
  // 列表 memo 靠引用相等整表跳过，不逐卡重画一遍。
  const cards = sameList(mappedCards, displayed.cards) ? displayed.cards : mappedCards;
  if (
    sameList(cards, displayed.cards) &&
    (frozen || displayed.language === incoming.language)
  ) {
    // 来源条/未读/我的/通知与 syncing/lastPatrolAt/stats 一样，
    // 停留时都不换快照身份：只变它们不重渲整棵 App、不动页眉。
    // 以前未读数或来源 lastError 一变就换一份 displayed，保位
    // effect 与页眉跟着重画，停留页面一波波自己动。
    return displayed;
  }
  return {
    cards,
    sources: displayed.sources,
    myPosts,
    notifications,
    unreadQuotes: displayed.unreadQuotes,
    unreadNotifications: displayed.unreadNotifications,
    hasMore: displayed.hasMore,
    language: frozen ? displayed.language : incoming.language,
    lastPatrolAt: incoming.lastPatrolAt,
    syncing: incoming.syncing,
    stats: incoming.stats,
  };
}

// 信息流生效合并（他 2026-12-28 推广聊天窗口经验：页面已有数据
// 不挤出去才是对的）：以前整表生效直接换 incoming 一份 20 张，
// 新帖进来把已显示的卡挤出 DOM、总高跳变，锚卡被挤掉时位置
// 一并丢。现在同页签同来源生效走并集：incoming 的新顺序新内容
// 在前，已显示但没进新一份的卡按原相对顺序保留在后，窗口随
// 刷新长大、总高只增不跳，锚点对齐把正看的卡留在原视口偏移。
// 「通知」/「我的」同理并集。例外：他亲手拿掉的（不感兴趣/
// 取消收藏，excludeKeys）不保留复活；换语言整页换文案不保留
// 旧语言卡。保留上限防整场会话无限长（全文卡重），到顶只从
// 最底下远离视口的保留段截；上限要盖住加载更多的 limit 上限
// （200）再加一截保留段，不然点加载更多拿回 80 张会被这里截
// 回去、按钮点了没反应。
const FEED_RETAIN_MAX = 220;
function mergeFeedApply(
  displayed: Feed,
  incoming: Feed,
  excludeKeys: Set<string>,
): Feed {
  if (displayed.language !== incoming.language) return incoming;
  const incomingKeys = new Set(incoming.cards.map(cardKey));
  const retained = displayed.cards.filter(
    (c) => !incomingKeys.has(cardKey(c)) && !excludeKeys.has(cardKey(c)),
  );
  const cards = [...incoming.cards, ...retained].slice(0, FEED_RETAIN_MAX);
  const postKey = (p: Feed["myPosts"][number]) =>
    `${p.threadBbsId}:${p.postNumber}`;
  const incomingPostKeys = new Set(incoming.myPosts.map(postKey));
  const myPosts = [
    ...incoming.myPosts,
    ...displayed.myPosts.filter((p) => !incomingPostKeys.has(postKey(p))),
  ].slice(0, FEED_RETAIN_MAX);
  const incomingNotifIds = new Set(incoming.notifications.map((n) => n.bbsId));
  const notifications = [
    ...incoming.notifications,
    ...displayed.notifications.filter((n) => !incomingNotifIds.has(n.bbsId)),
  ].slice(0, FEED_RETAIN_MAX);
  if (
    retained.length === 0 &&
    myPosts.length === incoming.myPosts.length &&
    notifications.length === incoming.notifications.length
  )
    return incoming;
  return { ...incoming, cards, myPosts, notifications };
}

// 进帖即已读是服务端 getThread 的既定语义（该帖通知 readLocal
// 置 1），客户端在返回那一帧就知道结果，本地先行摘掉未读标记
// 与角标，不必等信息流重取落地。「通知」是一条时间倒序流
// （简单按时间排，看过的不再按帖重排），
// 已读只摘标记、位置纹丝不动，列表顺序与滚动都不变。角标数
// 减掉本地确知的那几条（来源筛选把该帖通知滤掉时本地不知道
// 条数、不猜，等重取对账）。没变化返回原引用。
function markThreadReadInFeed(feed: Feed, bbsId: number): Feed {
  const newlyRead = feed.notifications.filter(
    (n) => n.threadBbsId === bbsId && !n.readLocal,
  );
  const cardUnread = feed.cards.some(
    (c) => c.bbsId === bbsId && c.unreadNotification,
  );
  if (newlyRead.length === 0 && !cardUnread) return feed;
  return {
    ...feed,
    cards: cardUnread
      ? feed.cards.map((c) =>
          c.bbsId === bbsId && c.unreadNotification
            ? { ...c, unreadNotification: false }
            : c,
        )
      : feed.cards,
    notifications: feed.notifications.map((n) =>
      n.threadBbsId === bbsId && !n.readLocal ? { ...n, readLocal: true } : n,
    ),
    unreadNotifications: Math.max(
      0,
      feed.unreadNotifications - newlyRead.length,
    ),
  };
}

// 最新页最后一楼等待有期限（仓库 86c1811）：同一帖同一楼数最多
// 派三趟补楼，每趟隔 90 秒，最后一趟后 90 秒还没回来就停轮询、
// 卡片照实说没拉回来；下拉/切到最新/手动巡帖时重新计。
type MissingFloorAttempt = { attempts: number; last: number };
const MISSING_FLOOR_MAX_ATTEMPTS = 3;
const MISSING_FLOOR_INTERVAL_MS = 90_000;

// 下拉刷新故意难触发（他实况：70px 太容易刷，一刷就整表失效
// 重排重画）：在列表顶竖直拉满 160px 松手才算，提示拉过 40px
// 才露面并带进度、拉满变「松手同步新帖」。没拉满松手什么都
// 不发生——不失效、不重排、不派巡帖。回顶的余势、斜着划、
// 先上推滚进列表再拖回来，都不算下拉（见触摸处理）。
const PULL_REFRESH_THRESHOLD = 160;
const PULL_HINT_AT = 40;
function isMissingLastFloor(card: Card): boolean {
  // 报刊条目正文就是主楼，没有最后一楼要等。
  if (card.source !== "bbs") return false;
  return (card.postsCount > 1 && !card.lastFloor) || (card.postsCount === 1 && !card.excerpt);
}
function missingFloorKey(card: Card): string {
  return `${card.bbsId}:${card.postsCount}`;
}
function isMissingFloorStalled(
  tried: Map<string, MissingFloorAttempt>,
  card: Card,
  now: number,
): boolean {
  const state = tried.get(missingFloorKey(card));
  return (
    state !== undefined &&
    state.attempts >= MISSING_FLOOR_MAX_ATTEMPTS &&
    now - state.last >= MISSING_FLOOR_INTERVAL_MS
  );
}

function relativeTime(ts: number): string {
  if (!ts) return "";
  const diff = Date.now() - ts;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t("刚刚");
  if (minutes < 60) return tf("{n}分钟前", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return tf("{n}小时前", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return tf("{n}天前", { n: days });
  const d = new Date(ts);
  if (uiLang() === "en")
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function avatarHue(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) % 360;
  return hash;
}

function Avatar({ name, seed, size = 40 }: { name: string; seed: string; size?: number }) {
  if (name === deployment.museName && deployment.avatarUrl) {
    return (
      <img
        src={deployment.avatarUrl}
        alt={deployment.museName}
        className="shrink-0 rounded-full object-cover"
        style={{ width: size, height: size, objectPosition: "50% 12%" }}
      />
    );
  }
  const hue = avatarHue(seed || name);
  return (
    <div
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full font-serif"
      style={{
        width: size,
        height: size,
        backgroundColor: `hsl(${hue} 32% 30%)`,
        color: `hsl(${hue} 70% 88%)`,
        fontSize: size * 0.42,
      }}
    >
      {(name || "无").slice(0, 1)}
    </div>
  );
}

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  refresh: "M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6",
  bookmark: "M6 3h12v18l-6-4.5L6 21z",
  eyeOff:
    "M3 3l18 18M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 8.5 4.5 9.5 7a13.6 13.6 0 0 1-3 3.9M6.6 6.9A13.4 13.4 0 0 0 2.5 12c1 2.5 4.5 7 9.5 7 1.4 0 2.7-.4 3.9-1M9.9 9.9a3 3 0 0 0 4.2 4.2",
  message: "M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5z",
  external: "M14 4h6v6M20 4L10 14M20 14v6H4V4h6",
  back: "M15 5l-7 7 7 7",
  send: "M22 2L11 13M22 2l-7 20-4-9-9-4z",
  pen: "M17 3a2.8 2.8 0 1 1 4 4L8 20l-5 1 1-5z",
  x: "M5 5l14 14M19 5L5 19",
  check: "M4 12.5l5 5L20 6.5",
  mic: "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
};

// 真正滚动的不是窗口，是外层根容器（fixed + overflow:auto），
// window.scrollY 在这里恒为 0。找最近的可滚祖先来记/还原位置。
function scrollContainer(from: Element | null): Element {
  let node = from?.parentElement ?? null;
  while (node) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return node;
    node = node.parentElement;
  }
  return document.scrollingElement ?? document.documentElement;
}

// 等回复时页面可能被外壳重载，内存里的位置全清、人就被甩回首页。
// 当前位置存 localStorage（durableGet/durableSet）：重载后回到原
// 帖原处，离开空间重进也停留在上次离开的页面（他 2026-12-29
// 定：以前只存 sessionStorage，离开空间会话没了，重进就回信息
// 流），主动返回才回推荐流。位置一族（view/种子/在帖标记/聊天
// 开合/滚动锚点）都走 durable；内容快照与草稿仍只存会话。
const VIEW_KEY = "muse-cha-shui-jian:view";
const IN_THREAD_KEY = "muse-cha-shui-jian:in-thread";
const THREAD_SEED_KEY = "muse-cha-shui-jian:thread-seed";

// 进帖首帧的外壳快照：列表卡片上已经知道的标题/板块/楼数/收藏
// 先画上，getThread 回来只填楼层区——以前数据没回来时页眉只有
// 「帖子」、收藏钮和头像钮都不在、标题也没有，数据一落地外壳
// 跟着内容一起冒出来，看着就是整页重画而不只是帖子内容区。
// 快照随位置一起跨会话存（durable），重载/重进同样首帧画全。
type ThreadSeed = {
  bbsId: number;
  title: string;
  boardName: string;
  postsCount: number;
  favorited?: boolean;
  // 非 MuseBBS 来源（报刊/25ch）页眉显示来源名、原文钮指向原文：
  // 快照不带这两项，首帧页眉先按 MuseBBS 画（板块 · N 楼），数据
  // 落地再翻成来源名，页眉自己重画一遍。
  sourceName?: string | null;
  url?: string | null;
};

function loadThreadSeed(bbsId: number | null): ThreadSeed | null {
  if (bbsId === null) return null;
  try {
    const parsed = JSON.parse(durableGet(THREAD_SEED_KEY) ?? "") as Partial<ThreadSeed>;
    return parsed.bbsId === bbsId && typeof parsed.title === "string"
      ? {
          bbsId,
          title: parsed.title,
          boardName: typeof parsed.boardName === "string" ? parsed.boardName : "",
          postsCount: typeof parsed.postsCount === "number" ? parsed.postsCount : 0,
          ...(typeof parsed.favorited === "boolean" ? { favorited: parsed.favorited } : {}),
          ...(typeof parsed.sourceName === "string" || parsed.sourceName === null
            ? { sourceName: parsed.sourceName }
            : {}),
          ...(typeof parsed.url === "string" || parsed.url === null
            ? { url: parsed.url }
            : {}),
        }
      : null;
  } catch {
    return null;
  }
}

function storageGet(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string | null) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // 存不下就算了，不挡看帖。
  }
}

// 位置一族跨会话存：写 localStorage 并镜像一份 sessionStorage
// （刷新恢复走的还是原来那条路，一点不动），读 local 优先、
// session 兜底——刚发布重载那一帧 local 还空着，靠 session 里
// 的旧位置恢复，恢复后随走随存就补进 local。离开空间重进时
// session 已清，认 local 里上次离开的页面。
function durableGet(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? storageGet(key);
  } catch {
    return storageGet(key);
  }
}

function durableSet(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 存不下就算了，session 镜像还在，刷新恢复不受影响。
  }
  storageSet(key, value);
}

// 重载首帧快照（他 2026-12-28 实况：聊天中整页被外壳重载，回来
// 先空白/骨架再整页冒出来，就是「全页刷重新加载」）：外壳重载
// 本身空间拦不住（新版发布、webview 回收都可能触发），能做的是
// 让它看不见——正在看的信息流与随处聊讨论随走随存一份快照到
// sessionStorage，重载首帧直接按快照画全（页签/锚点/聊天开合/
// 草稿本来就存了，缺的是内容本身），真数据后台回来再按冻结
// 纪律对账：聊天开着就排队等解冻，没冻就整表生效。快照只认
// 同页签同来源同语言，形状不对就丢弃退回旧首帧门控；太大不存
// （sessionStorage 配额留给位置与草稿）。
const FEED_SNAPSHOT_KEY = "muse-cha-shui-jian:feed-snapshot";
const FEED_CHAT_SNAPSHOT_KEY = "muse-cha-shui-jian:feed-chat-snapshot";
const SNAPSHOT_MAX_CHARS = 600_000;
function saveSnapshot(key: string, value: unknown): number {
  try {
    const text = JSON.stringify(value);
    // 超限/存不下就把旧快照一并清掉：宁可首帧退回门控等真
    // 数据，也不恢复一份已知过期的内容再跳变一次。
    storageSet(key, text.length <= SNAPSHOT_MAX_CHARS ? text : null);
    return text.length;
  } catch {
    storageSet(key, null);
    return 0;
  }
}
// 快照保存不在数据落地帧同步做（他 2026-12-28 白闪排查）：
// 信息流/讨论快照几百 KB，JSON.stringify + sessionStorage
// 同步写压在气泡落地同一帧的主线程上，平滑滚正起步就被堵
// 一帧，合成层来不及画新瓷砖、露白。改空闲时写（最新一份
// 为准、旧的直接覆盖不排队），页面隐藏/卸载前补写最后一
// 份，重载恢复的语义不变、至多旧一条气泡且真数据会接上。
//
// 时钟对齐后的取证（2026-12-28 午间，真机五轮）：
// client_last_render 记在 layout effect（DOM 已改、paint 之
// 前），客户端钟比服务端快约 850ms——此前「渲染后 1–2 秒
// 启动计数递增」是跨钟相减、虚高近一秒。同一客户端钟下
// layout→pagehide 为 199/836/993/1090/1136ms，boot 紧随
// pagehide 约 54ms、bootCount 递增、三容器同毫秒重挂无
// unmount、wasDiscarded=false：整份文档被有序重新导航，
// 「显示完整→白闪」约 0.8 秒，与真机观察对上。这一窗口里
// 空间侧唯一的大动作就是 requestIdleCallback 空闲快照写
// 入（timeout 1000ms、闲时可早触发，时点与五轮间隔逐一
// 重合）；另一个嫌疑是派发任务收尾后外壳主动换文档，空间
// 侧拿不掉。先把空闲快照移出回复落地窗口：推迟到最后一次
// 变化后 6 秒再空闲写，pagehide/隐藏补写照旧（真换文档
// 时那一写保住最新快照，恢复语义不变；无 pagehide 的崩溃
// 至多旧 6 秒、真数据对账接上）。flush 时刻进埋点
// （client_snapshot_flush），真机再闪时若 flush 不在窗口
// 内而 pagehide 照旧约 1 秒后到，触发就在任务收尾/外壳。
//
// 后续对账（2026-12-28 午间，6 秒推迟上线后真机两轮
// t1147/t1149，同客户端钟）：paint→pagehide 为 1019/1209ms，
// pagehide→boot 55/63ms、bootCount 2→3、docId 逐轮换新、三
// 容器同毫秒重挂无 unmount、wasDiscarded=false、
// prevPagehidePersisted=true。空闲 flush 不在窗口内：两轮的
// idle flush 分别在 paint 前 6.5/13.3 秒与新文档 boot 后
// 6.4/6.6 秒，窗口内只有 pagehide 补写（与 pagehide 同刻、
// 是导航的结果不是触发）。窗口内其余空间侧动作逐个排除：
// 查询失效/重取在 paint 前已完成（fetchDur 205/191ms、
// render 即其落地帧，回复到达后轮询判定认数据本身即停）；
// backgroundCatchUp 只认 lastPatrolAt 变化且 5 分钟节流，
// 巡帖轮询页面侧已禁（PAGE_PATROL_ENABLED=false）；滚动只
// 平滑滚历史区；几何回报定时器（落地+1.3 秒）被导航打断
// 没报成。定性：触发在派发任务收尾/外壳有序换文档，空间
// 侧改不了导航本身；减轻观感靠首帧快照画全（已做）与
// index.html 的 theme-color/底色与 --bg 同色，中间帧不露
// 白。真机未验，不报修好。
const pendingSnapshots = new Map<string, unknown>();
let snapshotFlushTimer: number | null = null;
let snapshotIdleHandle: number | null = null;
let snapshotLastChangeAt = 0;
function flushSnapshots(trigger: "idle" | "pagehide" | "hidden") {
  // idle 回调排队期间又有新变化（新回复落地）：这次 flush 作
  // 废、按最后变化重新计时，严格保证空闲写入不落回落地后
  // 6 秒窗口内。pagehide/隐藏补写不受此限。
  if (trigger === "idle" && Date.now() - snapshotLastChangeAt < 6000) {
    scheduleSnapshotFlush();
    return;
  }
  if (snapshotFlushTimer !== null) {
    window.clearTimeout(snapshotFlushTimer);
    snapshotFlushTimer = null;
  }
  if (snapshotIdleHandle !== null && typeof window.cancelIdleCallback === "function") {
    window.cancelIdleCallback(snapshotIdleHandle);
    snapshotIdleHandle = null;
  }
  if (!pendingSnapshots.size) return;
  const startedAt = Date.now();
  let bytes = 0;
  for (const [key, value] of pendingSnapshots) {
    bytes += saveSnapshot(key, value);
  }
  pendingSnapshots.clear();
  const record = { atMs: startedAt, trigger, bytes, durMs: Date.now() - startedAt };
  if (trigger === "idle") {
    reportChatTiming("boot", 0, [
      {
        stage: "client_snapshot_flush",
        atMs: startedAt,
        durMs: record.durMs,
        chars: Math.min(bytes, 100000),
        meta: { trigger, docId: DOC_ID },
      },
    ]);
  } else {
    // pagehide/隐藏时回报发不出去，存档给下一份文档的 boot
    // 带回（见 client_boot 的 prevFlush*）。
    storageSet("muse-cha-shui-jian:last-flush", JSON.stringify(record));
  }
}
function scheduleSnapshotFlush() {
  if (snapshotFlushTimer !== null) window.clearTimeout(snapshotFlushTimer);
  if (snapshotIdleHandle !== null && typeof window.cancelIdleCallback === "function") {
    window.cancelIdleCallback(snapshotIdleHandle);
    snapshotIdleHandle = null;
  }
  const wait = Math.max(0, 6000 - (Date.now() - snapshotLastChangeAt));
  snapshotFlushTimer = window.setTimeout(() => {
    snapshotFlushTimer = null;
    if (typeof window.requestIdleCallback === "function")
      snapshotIdleHandle = window.requestIdleCallback(
        () => {
          snapshotIdleHandle = null;
          flushSnapshots("idle");
        },
        { timeout: 2000 },
      );
    else flushSnapshots("idle");
  }, wait);
}
function scheduleSnapshotSave(key: string, value: unknown) {
  pendingSnapshots.set(key, value);
  snapshotLastChangeAt = Date.now();
  scheduleSnapshotFlush();
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => flushSnapshots("pagehide"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSnapshots("hidden");
  });
}
// 本份文档的身份记号（白闪取证）：mount/boot/pagehide 存档
// 都带它，闪前后 docId 变了就是整份文档换了、没变就是同一
// 文档内的重绘/子树替换，与 bootCount 互为对照。
const DOC_ID = Math.random().toString(36).slice(2, 10);
function loadFeedSnapshot(
  tab: Tab,
  source: string,
): { tab: Tab; source: string; data: Feed } | null {
  try {
    const parsed = JSON.parse(storageGet(FEED_SNAPSHOT_KEY) ?? "") as {
      tab?: unknown;
      source?: unknown;
      data?: Partial<Feed>;
    };
    const data = parsed.data;
    if (
      parsed.tab !== tab ||
      parsed.source !== source ||
      !data ||
      !Array.isArray(data.cards) ||
      !Array.isArray(data.sources) ||
      !Array.isArray(data.myPosts) ||
      !Array.isArray(data.notifications) ||
      data.language !== uiLang()
    )
      return null;
    return { tab, source, data: data as Feed };
  } catch {
    return null;
  }
}
function loadFeedChatSnapshot(): ThreadData | null {
  try {
    const parsed = JSON.parse(
      storageGet(FEED_CHAT_SNAPSHOT_KEY) ?? "",
    ) as Partial<ThreadData>;
    if (!Array.isArray(parsed.discussion) || !Array.isArray(parsed.savedHints))
      return null;
    if (!Array.isArray(parsed.dismissedHints)) parsed.dismissedHints = [];
    return parsed as ThreadData;
  } catch {
    return null;
  }
}


// 聊天延迟埋点（客户端侧，2026-12-28 先埋点不实测）：发送点击、
// postDiscussion 返回、首条/末条气泡渲染时刻，渲染标注推送还是
// 轮询到达。全部只走 ref 与 sessionStorage 去重，不进 state、
// 不引入重渲；回报走 reportChatTiming 直调（不经 mutation、
// 服务端不失效任何查询），失败静默——埋点不许惊动页面。
type ChatTimingClientEvent = {
  stage:
    | "client_click"
    | "client_post_returned"
    | "client_first_render"
    | "client_last_render"
    | "client_bubble_geometry"
    // 页面启动一记（他 2026-12-28：聊天中整页重载，事后无据可
    // 查是外壳重载还是界面重挂）：每次挂载报一次，带 navigation
    // 类型与本会话第几次启动——reload 且计数递增就是真重载，
    // 计数不变而画面动就是界面自己的重渲。turnId 固定 "boot"，
    // 不混进聊天轮次统计。
    | "client_boot"
    // 容器挂载/卸载一记（他 2026-12-28 白闪排查第一步）：
    // 信息流容器、聊天面板、消息列表谁在回复落地时被卸载重挂，
    // 事后按时刻与 client_last_render 对账。turnId 固定
    // "mount"，meta.component 标哪一格。
    | "client_mount"
    | "client_unmount"
    // 页面隐藏/卸载一记（白闪取证，见服务端同名 stage）：与
    // client_boot 的 wasDiscarded 对照，分清外壳导航换文档与
    // WebView 崩溃/丢弃。turnId 固定 "boot"。
    | "client_pagehide"
    // 气泡首帧 paint 一记（时钟对齐，2026-12-28）：layout
    // effect 的 client_*_render 是 paint 之前的时刻，「显示
    // 完整」认双 rAF 后的这一记，meta.layoutAtMs 带回 layout
    // 时刻同钟相减。turnId 是该轮。
    | "client_paint"
    // 空闲快照写入一记（白闪取证）：flush 时刻/字节/耗时，
    // 与 paint、pagehide 同钟对账。turnId 固定 "boot"。
    | "client_snapshot_flush";
  atMs: number;
  durMs?: number;
  chars?: number;
  meta?: Record<string, string | number | boolean | null>;
};
function reportChatTiming(
  turnId: string,
  bbsId: number,
  events: ChatTimingClientEvent[],
) {
  void api.reportChatTiming({ turnId, bbsId, events }).catch(() => {});
}
// 容器挂载/卸载日志（见 client_mount）：只在挂载与卸载那一刻
// 各报一笔，不进 state、不引入重渲。回复落地时若某一格出现
// unmount+mount 成对记录，就是它被整块换掉重画；三格都无动静
// 而画面还白，问题在重绘层不在 React 树。
function useMountLog(component: string, bbsId: number) {
  useEffect(() => {
    reportChatTiming("mount", bbsId, [
      { stage: "client_mount", atMs: Date.now(), meta: { component, docId: DOC_ID } },
    ]);
    return () => {
      reportChatTiming("mount", bbsId, [
        { stage: "client_unmount", atMs: Date.now(), meta: { component, docId: DOC_ID } },
      ]);
    };
  }, [component, bbsId]);
}
function MountLog({ component, bbsId }: { component: string; bbsId: number }) {
  useMountLog(component, bbsId);
  return null;
}
// getThread 取数账：判气泡是服务端失效推送带回还是 6 秒轮询
// 兜底带回。推送在回复落地后立刻触发取数，取数开始距气泡
// 落地（createdAt，服务端钟）通常一两秒内；轮询取数开始与
// 气泡落地无此关系。原始间隔一并记进 meta，事后可按积累数据
// 校准判定线。只记起止时刻，不记内容。
const threadFetchLog = new Map<number, { start: number; end: number }[]>();
async function timedGetThread(bbsId: number) {
  const start = Date.now();
  try {
    return await api.getThread({ bbsId });
  } finally {
    const log = threadFetchLog.get(bbsId) ?? [];
    log.push({ start, end: Date.now() });
    threadFetchLog.set(bbsId, log.slice(-8));
  }
}
function arrivalMeta(
  bbsId: number,
  bubbleCreatedAt: number,
  renderAt: number,
): Record<string, string | number | boolean | null> {
  const log = threadFetchLog.get(bbsId) ?? [];
  const fetch = [...log].reverse().find((f) => f.end <= renderAt + 50);
  if (!fetch) {
    return { source: "unknown", bubbleAgeMs: renderAt - bubbleCreatedAt };
  }
  const idx = log.indexOf(fetch);
  const prev = idx > 0 ? log[idx - 1] : undefined;
  const fetchStartAfterBubbleMs = fetch.start - bubbleCreatedAt;
  return {
    source: fetchStartAfterBubbleMs <= 2500 ? "push" : "poll",
    fetchStartAfterBubbleMs,
    fetchDurMs: fetch.end - fetch.start,
    fetchGapMs: prev ? fetch.start - prev.start : null,
    bubbleAgeMs: renderAt - bubbleCreatedAt,
  };
}
// 首条/末条渲染时刻：面板展开时新气泡进讨论串的那一帧记下。
// 收起期间落的气泡展开时才算渲染（他真正看见的时刻）；一刻钟
// 前的旧气泡打开历史不算落地。sessionStorage 去重，重载不重报。
function useChatTimingRender(
  bbsId: number,
  open: boolean,
  messages: {
    id: number;
    author: "user" | "muse";
    kind: string;
    turnId: string | null;
    moreComing: boolean;
    createdAt: number;
    body: string;
  }[],
) {
  useLayoutEffect(() => {
    if (!open) return;
    const now = Date.now();
    const byTurn = new Map<string, typeof messages>();
    for (const m of messages) {
      if (m.author !== "muse" || m.kind !== "chat" || !m.turnId) continue;
      if (now - m.createdAt > 15 * 60_000) continue;
      const list = byTurn.get(m.turnId) ?? [];
      list.push(m);
      byTurn.set(m.turnId, list);
    }
    for (const [turnId, bubbles] of byTurn) {
      const first = bubbles[0];
      const last = bubbles[bubbles.length - 1];
      if (!first || !last) continue;
      const events: ChatTimingClientEvent[] = [];
      const firstKey = `muse-cha-shui-jian:timing-first:${turnId}`;
      if (!storageGet(firstKey)) {
        storageSet(firstKey, "1");
        events.push({
          stage: "client_first_render",
          atMs: now,
          chars: first.body.length,
          meta: { seq: 1, ...arrivalMeta(bbsId, first.createdAt, now) },
        });
      }
      const lastKey = `muse-cha-shui-jian:timing-last:${turnId}`;
      if (!last.moreComing && !storageGet(lastKey)) {
        storageSet(lastKey, "1");
        events.push({
          stage: "client_last_render",
          atMs: now,
          chars: last.body.length,
          meta: {
            bubbles: bubbles.length,
            ...arrivalMeta(bbsId, last.createdAt, now),
          },
        });
      }
      if (events.length) {
        reportChatTiming(turnId, bbsId, events);
        // 首帧 paint 时刻（见 client_paint）：双 rAF 后这一帧
        // 已画到屏幕，atMs 认 rAF 时间戳换算的墙钟，与
        // pagehide 存档同钟相减就是「显示完整→闪」间隔。
        const layoutAtMs = now;
        const kind = events.some((e) => e.stage === "client_last_render")
          ? "last"
          : "first";
        requestAnimationFrame(() => {
          requestAnimationFrame((ts) => {
            const paintAtMs = Math.round(performance.timeOrigin + ts);
            storageSet(
              "muse-cha-shui-jian:last-paint",
              JSON.stringify({ turnId, atMs: paintAtMs, kind }),
            );
            reportChatTiming(turnId, bbsId, [
              {
                stage: "client_paint",
                atMs: paintAtMs,
                meta: { kind, layoutAtMs, docId: DOC_ID },
              },
            ]);
          });
        });
      }
    }
  }, [bbsId, open, messages]);
}

// 气泡落地几何埋点（他 2026-12-28 真机：首次回复与补条落地都
// 闪，冻结门控没挡住）：探针派不出真实回复（spawnTask 在审计
// 环境 dispatched=false，实测过），靠推断报修好已经翻过车——
// 这次把落地那一帧到底什么在动记进同一张计时表：面板位置/高、
// 历史区滚动、主页面滚动、视口高在落地前后的增量，加上落地
// 前后 1.3 秒内的 layout-shift 合计。真机下一轮回复落地后调
// getChatTimingStats 带 turnId 就能看：增量全零还闪，是合成层/
// 外壳重绘；历史区滚动增量大，是跳滚；面板高增量大，是面板
// 长高。只记数字不记正文，不进 state、不引入重渲，回报失败
// 静默，口径同延迟埋点。
type BubbleGeometry = {
  panelTop: number;
  panelHeight: number;
  historyScrollTop: number;
  historyScrollHeight: number;
  mainScrollTop: number;
  viewportHeight: number;
};
const layoutShiftLog: { at: number; value: number }[] = [];
let layoutShiftObserverStarted = false;
function ensureLayoutShiftObserver() {
  if (layoutShiftObserverStarted || typeof PerformanceObserver === "undefined")
    return;
  layoutShiftObserverStarted = true;
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & {
          value?: number;
          hadRecentInput?: boolean;
        };
        if (shift.hadRecentInput || !shift.value) continue;
        layoutShiftLog.push({
          at: performance.timeOrigin + entry.startTime,
          value: shift.value,
        });
        if (layoutShiftLog.length > 200) layoutShiftLog.splice(0, 100);
      }
    });
    observer.observe({ type: "layout-shift", buffered: true });
  } catch {
    // 浏览器不支持 layout-shift 就只记几何增量，不挡聊天。
  }
}
function measureBubbleGeometry(
  historyRef: RefObject<HTMLDivElement | null>,
  panelRef: RefObject<HTMLElement | null>,
): BubbleGeometry | null {
  const history = historyRef.current;
  const panel = panelRef.current;
  if (!history || !panel) return null;
  const rect = panel.getBoundingClientRect();
  return {
    panelTop: Math.round(rect.top),
    panelHeight: Math.round(rect.height),
    historyScrollTop: Math.round(history.scrollTop),
    historyScrollHeight: history.scrollHeight,
    mainScrollTop: Math.round(
      scrollContainer(document.querySelector("main")).scrollTop,
    ),
    viewportHeight: window.innerHeight,
  };
}
function useBubbleLandingGeometry(
  bbsId: number,
  open: boolean,
  messages: {
    id: number;
    author: "user" | "muse";
    kind: string;
    turnId: string | null;
    moreComing: boolean;
    createdAt: number;
    body: string;
  }[],
  historyRef: RefObject<HTMLDivElement | null>,
  panelRef: RefObject<HTMLElement | null>,
) {
  const prevRef = useRef<{ maxId: number; geo: BubbleGeometry | null } | null>(
    null,
  );
  useLayoutEffect(() => {
    ensureLayoutShiftObserver();
    const geo = measureBubbleGeometry(historyRef, panelRef);
    const maxId = messages.reduce((m, msg) => Math.max(m, msg.id), 0);
    const prev = prevRef.current;
    if (prev && open && geo && prev.geo) {
      const before = prev.geo;
      // 只认刚落地的气泡：重载/重挂后首份数据把旧气泡一并带
      // 进来时，它们不是这一帧落地的，报了只会把几何账记串
      // （2026-12-28 实况：上一轮气泡在下一轮落地帧重复报了
      // 一次同样的增量）。
      const fresh = messages.filter(
        (m) =>
          m.id > prev.maxId &&
          m.author === "muse" &&
          m.kind === "chat" &&
          m.turnId &&
          Date.now() - m.createdAt < 120_000,
      );
      for (const bubble of fresh) {
        const turnId = bubble.turnId;
        if (!turnId) continue;
        const landedAt = Date.now();
        const after = geo;
        window.setTimeout(() => {
          const settled = measureBubbleGeometry(historyRef, panelRef);
          const shifts = layoutShiftLog.filter(
            (s) => s.at >= landedAt - 100 && s.at <= landedAt + 1300,
          );
          reportChatTiming(turnId, bbsId, [
            {
              stage: "client_bubble_geometry",
              atMs: landedAt,
              chars: bubble.body.length,
              meta: {
                moreComing: bubble.moreComing,
                panelTopDelta: after.panelTop - before.panelTop,
                panelHeightDelta: after.panelHeight - before.panelHeight,
                historyScrollDelta:
                  after.historyScrollTop - before.historyScrollTop,
                historySettledScrollDelta: settled
                  ? settled.historyScrollTop - before.historyScrollTop
                  : null,
                historyHeightDelta:
                  after.historyScrollHeight - before.historyScrollHeight,
                mainScrollDelta: after.mainScrollTop - before.mainScrollTop,
                viewportDelta: after.viewportHeight - before.viewportHeight,
                layoutShiftSum:
                  Math.round(
                    shifts.reduce((sum, s) => sum + s.value, 0) * 10000,
                  ) / 10000,
                layoutShiftCount: shifts.length,
                // 绝对值一并记：只记增量时「历史高跳 19k」分不清
                // 是内容真长高还是上一帧量的是空历史（2026-12-28
                // 每轮增量都约等于整段历史高，增量本身不可读）。
                historyHeightBefore: before.historyScrollHeight,
                historyHeightAfter: after.historyScrollHeight,
                historyScrollBefore: before.historyScrollTop,
                historyScrollAfter: after.historyScrollTop,
                panelHeightAfter: after.panelHeight,
                messageCount: messages.length,
              },
            },
          ]);
        }, 1300);
      }
    }
    prevRef.current = {
      maxId: Math.max(prev?.maxId ?? 0, maxId),
      geo: geo ?? prev?.geo ?? null,
    };
  }, [bbsId, open, messages, historyRef, panelRef]);
}

// 已执行的界面命令 id（仓库 b35289b）：localStorage 记最近 200 条，
// 刷新/重进讨论串不重演同一条命令。
const EXECUTED_ACTIONS_KEY = "muse-cha-shui-jian:executed-actions";
let executedActionIds: Set<number> | null = null;
function claimUiAction(id: number): boolean {
  if (!executedActionIds) {
    try {
      const parsed = JSON.parse(localStorage.getItem(EXECUTED_ACTIONS_KEY) ?? "[]") as unknown;
      executedActionIds = new Set(
        Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === "number") : [],
      );
    } catch {
      executedActionIds = new Set();
    }
  }
  if (executedActionIds.has(id)) return false;
  executedActionIds.add(id);
  try {
    localStorage.setItem(
      EXECUTED_ACTIONS_KEY,
      JSON.stringify([...executedActionIds].slice(-200)),
    );
  } catch {
    // 存不下就靠内存去重，本次会话内不重演。
  }
  return true;
}

function parseUiAction(body: string): UiAction | null {
  try {
    const a = JSON.parse(body) as {
      type?: unknown;
      threadId?: unknown;
      tab?: unknown;
      floor?: unknown;
      hint?: unknown;
      source?: unknown;
      annotationId?: unknown;
      custom?: unknown;
      op?: unknown;
      id?: unknown;
      kind?: unknown;
      sourceId?: unknown;
      enabled?: unknown;
      currentThreadDeleted?: unknown;
      language?: unknown;
    };
    if (a.type === "withdraw_consensus") {
      const threadId = Number(a.threadId);
      return {
        type: "withdraw_consensus",
        ...(typeof a.hint === "string" && a.hint ? { hint: a.hint } : {}),
        ...(Number.isInteger(threadId) && threadId >= 0 ? { threadId } : {}),
      };
    }
    if (a.type === "draft_reply" || a.type === "discard_draft") {
      const threadId = Number(a.threadId);
      return {
        type: a.type,
        ...(Number.isInteger(threadId) && threadId >= 0 ? { threadId } : {}),
      };
    }
    if (a.type === "draft_new_post") return { type: "draft_new_post" };
    if (a.type === "switch_tab") {
      return TABS.some((t) => t.key === a.tab) ? { type: "switch_tab", tab: a.tab as Tab } : null;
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
      // 服务端已把来源名解析成规范 id（空串=全部）再落行。
      return typeof a.source === "string"
        ? { type: "switch_source", source: a.source }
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
    // 配置类落行规范形（服务端已执行，见 UiAction 注释）。
    if (a.type === "set_scoring_standard") {
      return {
        type: "set_scoring_standard",
        ...(typeof a.custom === "boolean" ? { custom: a.custom } : {}),
      };
    }
    if (a.type === "update_profile") {
      if (a.op !== "add" && a.op !== "update" && a.op !== "remove") return null;
      const id = Number(a.id);
      return {
        type: "update_profile",
        op: a.op,
        ...(Number.isInteger(id) && id > 0 ? { id } : {}),
      };
    }
    if (a.type === "add_source") {
      if (a.kind !== "rss" && a.kind !== "search") return null;
      return {
        type: "add_source",
        kind: a.kind,
        ...(typeof a.sourceId === "string" && a.sourceId ? { sourceId: a.sourceId } : {}),
      };
    }
    if (a.type === "toggle_source") {
      return typeof a.source === "string" && a.source
        ? {
            type: "toggle_source",
            source: a.source,
            ...(typeof a.enabled === "boolean" ? { enabled: a.enabled } : {}),
          }
        : null;
    }
    if (a.type === "delete_source") {
      return typeof a.source === "string" && a.source
        ? {
            type: "delete_source",
            source: a.source,
            ...(a.currentThreadDeleted === true ? { currentThreadDeleted: true } : {}),
          }
        : null;
    }
    if (a.type === "set_language") {
      return a.language === "zh" || a.language === "en" || a.language === "ja"
        ? { type: "set_language", language: a.language }
        : null;
    }
    if (a.type === "expire_consensus") {
      if (a.op !== "expire" && a.op !== "restore") return null;
      const threadId = Number(a.threadId);
      return {
        type: "expire_consensus",
        op: a.op,
        ...(Number.isInteger(threadId) && threadId >= 0 ? { threadId } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

// 聊天滚动定位（他 2026-12-28 定）：打开面板回到上一次停留的
// 位置，没有记录默认最底。以前打开落到最后一条回复开头，后面
// 追加的评注、草稿卡不算数，人被留在半截、还得自己往下翻——
// 现在所有条目（聊天/草稿卡，气泡都带 data-mid；评注已搬到
// 各自楼下、不算聊天历史）同等算历史内容，停留位置
// 按讨论串随走随存（sessionStorage，同
// chat-open/draft 口径）：存首个可见条目的 id 与它相对历史区
// 顶的偏移，打开时对回原处；停在底部附近存 atBottom，打开直接
// 到最底，收起期间新落的条目也一并看见。面板开着时新条目
// 到达：人在底部附近跟随到底（平滑滚，看得见的滚动不是闪；
// 减动效偏好下直接落位），人在上翻看旧话只追加在下面、不强
// 拉。自己刚发照旧落到底看等待。等待态切换、轮询刷新不拽滚动。
type ChatScrollStay = {
  mid: number;
  offset: number;
  scrollTop: number;
  atBottom: boolean;
};
function loadChatScrollStay(threadKey: string): ChatScrollStay | null {
  try {
    const parsed = JSON.parse(
      storageGet(`muse-cha-shui-jian:chat-scroll:${threadKey}`) ?? "",
    ) as Partial<ChatScrollStay>;
    if (
      typeof parsed.mid !== "number" ||
      typeof parsed.offset !== "number" ||
      typeof parsed.scrollTop !== "number" ||
      !Number.isFinite(parsed.mid + parsed.offset + parsed.scrollTop)
    )
      return null;
    return {
      mid: parsed.mid,
      offset: parsed.offset,
      scrollTop: Math.max(0, parsed.scrollTop),
      atBottom: parsed.atBottom === true,
    };
  } catch {
    return null;
  }
}

// 条目在历史区内容坐标里的顶（scrollTop 同一把尺）：沿
// offsetParent 链累加布局偏移，不用 getBoundingClientRect——
// 面板打开动画 scale(0.97) 那一帧 rect 差值被缩放，锚点越深
// 对位差得越多，探针实测每收起重开往上漂几行。布局坐标不认
// 动画，存与对位同一把尺。
function chatContentTop(el: HTMLElement, node: HTMLElement): number {
  let top = node.offsetTop;
  let parent = node.offsetParent as HTMLElement | null;
  while (parent && parent !== el && parent !== el.offsetParent) {
    top += parent.offsetTop;
    parent = parent.offsetParent as HTMLElement | null;
  }
  return parent === el ? top + el.clientTop : top - el.offsetTop;
}

function useChatScroll(
  historyRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  ready: boolean,
  messages: { id: number; author: "user" | "muse"; kind?: string }[],
  threadKey: string,
  // 随处聊历史只画最近一段：停留锚点不在已画窗口里时扩窗把它
  // 画进来（返回 true 表示已扩、等下一帧再对位）；帖内整串都画，
  // 不传。
  ensureVisible?: (mid: number) => boolean,
) {
  const prevRef = useRef<{ lastId: number; open: boolean } | null>(null);
  const distanceToBottomRef = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;
  const ensureVisibleRef = useRef(ensureVisible);
  ensureVisibleRef.current = ensureVisible;
  // 平滑跟随到底途中 scroll 事件报的是半路位置，这段时间不存，
  // 滚完由定时器存真停留处；人中途自己滚走，存的也是他停下
  // 的地方；中途收起面板，记录还停在跟随前的底部口径。
  const programmaticUntilRef = useRef(0);

  // 随走随存停留位置：滚动时按帧节流存，定位动作后显式存一次
  // （位置没变不发 scroll 事件，靠它落盘）。
  const saveStay = useCallback(() => {
    const el = historyRef.current;
    if (!el || !el.isConnected) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    distanceToBottomRef.current = distance;
    const items = el.querySelectorAll<HTMLElement>("[data-mid]");
    let anchor: HTMLElement | null = null;
    let anchorTop = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const top = chatContentTop(el, item);
      if (top + item.offsetHeight > el.scrollTop + 1) {
        anchor = item;
        anchorTop = top;
        break;
      }
    }
    if (!anchor) {
      anchor = items[items.length - 1] ?? null;
      if (anchor) anchorTop = chatContentTop(el, anchor);
    }
    if (!anchor) return;
    const mid = Number(anchor.dataset.mid);
    if (!Number.isFinite(mid)) return;
    const stay: ChatScrollStay = {
      mid,
      offset: Math.round(anchorTop - el.scrollTop),
      scrollTop: Math.round(el.scrollTop),
      atBottom: distance <= 48,
    };
    storageSet(
      `muse-cha-shui-jian:chat-scroll:${threadKey}`,
      JSON.stringify(stay),
    );
  }, [historyRef, threadKey]);

  useEffect(() => {
    const el = historyRef.current;
    if (!el || !open) return;
    let frame = 0;
    const onScroll = () => {
      distanceToBottomRef.current =
        el.scrollHeight - el.scrollTop - el.clientHeight;
      if (Date.now() < programmaticUntilRef.current) return;
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          saveStay();
        });
      }
    };
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [historyRef, open, ready, saveStay]);

  useLayoutEffect(() => {
    if (!ready) return;
    const el = historyRef.current;
    const lastId = messages[messages.length - 1]?.id ?? 0;
    const toBottom = (smooth = false) => {
      if (!el) return;
      // 落点离当前位置不到一小段就不起平滑滚：为几十像素整面
      // 历史重绘一遍，就是白闪的一路（白闪排查）。直接落位。
      if (
        smooth &&
        el.scrollHeight - el.clientHeight - el.scrollTop >= 24 &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ) {
        programmaticUntilRef.current = Date.now() + 500;
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
        window.setTimeout(saveStay, 500);
      } else {
        el.scrollTop = el.scrollHeight;
        saveStay();
      }
    };
    const restoreStay = () => {
      if (!el) return;
      const stay = loadChatScrollStay(threadKey);
      if (!stay || stay.atBottom || messages.length === 0) {
        toBottom();
        return;
      }
      const align = (): boolean => {
        const anchor = el.querySelector<HTMLElement>(
          `[data-mid="${stay.mid}"]`,
        );
        if (!anchor) return false;
        el.scrollTop = chatContentTop(el, anchor) - stay.offset;
        saveStay();
        return true;
      };
      if (align()) return;
      if (ensureVisibleRef.current?.(stay.mid)) {
        // 锚点在已画窗口之外、刚扩窗：等它画进来再对位，面板
        // 已收起就作罢（下次打开重新对）。
        let attempts = 0;
        const retry = () => {
          if (!openRef.current || !el.isConnected) return;
          if (align()) return;
          if (++attempts < 20) requestAnimationFrame(retry);
          else toBottom();
        };
        requestAnimationFrame(retry);
        return;
      }
      // 锚点条目已不在串里（草稿被清之类）：退回记下的滚动量，
      // 钳在当前可滚范围内，不跳最底把人甩走。
      el.scrollTop = Math.min(
        stay.scrollTop,
        Math.max(0, el.scrollHeight - el.clientHeight),
      );
      saveStay();
    };
    if (!prevRef.current) {
      prevRef.current = { lastId, open };
      if (open) restoreStay();
      return;
    }
    const prev = prevRef.current;
    if (open && el) {
      if (!prev.open) {
        restoreStay();
      } else {
        const fresh = messages.filter((m) => m.id > prev.lastId);
        if (fresh.some((m) => m.author === "user")) {
          toBottom();
        } else if (fresh.length > 0 && distanceToBottomRef.current <= 160) {
          toBottom(true);
        }
        // 人在上翻看：新条目只追加在下面，不强拉。
      }
    }
    prevRef.current = { lastId, open };
  }, [historyRef, open, ready, messages, threadKey, saveStay]);
}

// 点聊天界面之外收起浮坞（仓库 30a2a0c）：收起发生在
// pointerdown，紧跟着的 click 还会落到手指底下那个钮上——
// 帖子页底部「看看有没有新楼」、楼层书签、引用跳楼都中过招，
// 看着像聊天操作时误触发拉新帖、整页重画。这一指只管收起，
// 把它的 click 吞掉；拖动滚动（移动超过一小段）不算点，不吞，
// 收起后紧接着的真点击（位置/时间对不上）也不吞。
function useCloseOnOutsideTap(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
  close: () => void,
) {
  const closeRef = useRef(close);
  closeRef.current = close;
  const openRef = useRef(open);
  openRef.current = open;
  // 监听常驻、不随 open 挂载卸载：pointerdown 收起后 open 变
  // false，若 effect 这时 cleanup 摘掉 click 监听，紧跟着的
  // click 就没人吞了，修复等于没做。open 走 ref 判。
  useEffect(() => {
    let swallow: { x: number; y: number; at: number } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      if (
        openRef.current &&
        panelRef.current &&
        !panelRef.current.contains(e.target as Node)
      ) {
        swallow = { x: e.clientX, y: e.clientY, at: Date.now() };
        closeRef.current();
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (swallow && Math.hypot(e.clientX - swallow.x, e.clientY - swallow.y) > 12)
        swallow = null;
    };
    const onClick = (e: MouseEvent) => {
      if (!swallow) return;
      const s = swallow;
      swallow = null;
      if (
        Date.now() - s.at < 700 &&
        Math.hypot(e.clientX - s.x, e.clientY - s.y) <= 24
      ) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("click", onClick, true);
    };
  }, [panelRef]);
}

// 聊天打开时主页面冻结（他 2026-12-28 定原则）：面板开着，
// 背后的信息流/帖子不重渲、不跳动、不换内容，只有面板内气泡
// 追加。数据侧统一走 App 的 mainFrozen 门控（见 App 内注释）；
// 这里管画面侧一件：主页面滚动锁住（面板外滑动/键盘顶起都不
// 拽主页面）。
// 面板高度不锁（2026-12-29 他实况：锁高只长不缩的棘轮在多次
// 聊天后把面板撑得比内容高一大截，下半截空白、内容顶被裁；
// 第一次聊天时数据后到又锁得太矮，气泡不自动变大）：面板走
// 自然高度，历史区内容增减、输入框长高缩回，面板随之变大变
// 小；历史区上限封顶，超了在历史区内滚。面板是 fixed 贴底
// 向上长，不推背后的主页面，冻结原则不动。
function useFreezeMainScroll(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const main = document.querySelector("main");
    if (!main) return;
    const scroller = scrollContainer(main);
    if (!(scroller instanceof HTMLElement)) return;
    const prev = scroller.style.overflow;
    scroller.style.overflow = "hidden";
    return () => {
      scroller.style.overflow = prev;
    };
  }, [open]);
}

// 讨论串里新落的 action 行，轮询到就执行一次。
function useExecuteUiActions(
  discussion: ThreadData["discussion"] | undefined,
  execute: (action: UiAction) => void,
) {
  const executeRef = useRef(execute);
  executeRef.current = execute;
  // 只执行新到的命令（仓库 8187a42 freshActionRows）：第一次看见
  // 这串讨论时，里面已有的命令只登记基线、不执行——那是以前聊出
  // 来的（比如「去最新页签」），点卡片进帖时重放会把人从卡片落点
  // 劫持去最新页。基线之后新到的才照做。
  const baselinedRef = useRef(false);
  useEffect(() => {
    if (!discussion) return;
    if (!baselinedRef.current) {
      baselinedRef.current = true;
      for (const row of discussion) {
        if (row.kind === "action") claimUiAction(row.id);
      }
      return;
    }
    for (const row of discussion) {
      if (row.kind !== "action" || !claimUiAction(row.id)) continue;
      const action = parseUiAction(row.body);
      if (action) executeRef.current(action);
    }
  }, [discussion]);
}

function loadSavedView(): {
  tab: Tab;
  sourceFilter: string;
  openThread: number | null;
  targetPost: number | null;
  targetAnnotation: number | null;
  targetBottom: boolean;
  openChat: boolean;
} {
  try {
    const parsed = JSON.parse(durableGet(VIEW_KEY) ?? "") as {
      tab?: unknown;
      sourceFilter?: unknown;
      openThread?: unknown;
      targetPost?: unknown;
      targetAnnotation?: unknown;
      targetBottom?: unknown;
      openChat?: unknown;
    };
    const tab = TABS.some((t) => t.key === parsed.tab)
      ? (parsed.tab as Tab)
      : "foryou";
    const openThread =
      typeof parsed.openThread === "number" && Number.isFinite(parsed.openThread)
        ? parsed.openThread
        : null;
    // 从通知/我的点进来要落的那一楼也存下：加载中页面被重载，回来照样跳。
    const targetPost =
      openThread !== null &&
      typeof parsed.targetPost === "number" &&
      Number.isFinite(parsed.targetPost) &&
      parsed.targetPost > 0
        ? parsed.targetPost
        : null;
    // 点评论图标进来要落到最后一楼、点聊聊进来要展开讨论串，加载中
    // 页面被重载，回来照样按这个落位。
    // 点信息流评注进来要落的那条评注 id 也存下，加载中重载回来照样落它身上。
    const targetAnnotation =
      targetPost !== null &&
      typeof parsed.targetAnnotation === "number" &&
      Number.isFinite(parsed.targetAnnotation) &&
      parsed.targetAnnotation > 0
        ? parsed.targetAnnotation
        : null;
    const targetBottom = openThread !== null && parsed.targetBottom === true;
    const openChat = openThread !== null && parsed.openChat === true;
    // 数据源筛选跟页签一起存：以前它只在内存里，下拉触发外壳
    // 重载后页签回来了、筛选却归零回「全部」（他 2026-12-28
    // 实况）。长度上限与服务端 getFeed 的 source 同一把尺；
    // 来源后来被删/停用的，数据落地时再校（见下面那条 effect）。
    const sourceFilter =
      typeof parsed.sourceFilter === "string" && parsed.sourceFilter.length <= 80
        ? parsed.sourceFilter
        : "";
    return { tab, sourceFilter, openThread, targetPost, targetAnnotation, targetBottom, openChat };
  } catch {
    return {
      tab: "foryou",
      sourceFilter: "",
      openThread: null,
      targetPost: null,
      targetAnnotation: null,
      targetBottom: false,
      openChat: false,
    };
  }
}

// 信息流锚点随走随存（同 view/thread-scroll 口径）：锚点以前只
// 在内存里，外壳重载（下拉、webview 被回收后回来）页签与来源
// 筛选都恢复了、滚动位置却归零回列表顶，整页像被刷新了一遍
// （2026-12-28 探针实测：深处 reload 回到首帧）。每页签一份跨会话存（durable），首帧/重进数据落地由既有锚点对齐 layout effect 在
// 画之前对回原卡原偏移；锚卡已不在列表里退回记下的滚动量。
const FEED_ANCHOR_KEY = "muse-cha-shui-jian:feed-anchors";
type FeedAnchor = {
  scrollTop: number;
  anchors: { anchorId: string; anchorTop: number }[];
};
function loadFeedAnchors(): Partial<Record<Tab, FeedAnchor>> {
  try {
    const parsed = JSON.parse(durableGet(FEED_ANCHOR_KEY) ?? "") as Record<
      string,
      unknown
    >;
    const result: Partial<Record<Tab, FeedAnchor>> = {};
    for (const tabDef of TABS) {
      const raw = parsed[tabDef.key] as
        | { scrollTop?: unknown; anchors?: unknown }
        | undefined;
      if (!raw || typeof raw.scrollTop !== "number" || !Number.isFinite(raw.scrollTop))
        continue;
      const anchors = (Array.isArray(raw.anchors) ? raw.anchors : [])
        .filter(
          (a): a is { anchorId: string; anchorTop: number } =>
            !!a &&
            typeof a === "object" &&
            typeof (a as { anchorId?: unknown }).anchorId === "string" &&
            ((a as { anchorId: string }).anchorId.length <= 80) &&
            typeof (a as { anchorTop?: unknown }).anchorTop === "number" &&
            Number.isFinite((a as { anchorTop: number }).anchorTop),
        )
        .slice(0, 2)
        .map((a) => ({ anchorId: a.anchorId, anchorTop: a.anchorTop }));
      result[tabDef.key] = {
        scrollTop: Math.max(0, raw.scrollTop),
        anchors,
      };
    }
    return result;
  } catch {
    return {};
  }
}
function saveFeedAnchors(anchors: Partial<Record<Tab, FeedAnchor>>) {
  durableSet(FEED_ANCHOR_KEY, JSON.stringify(anchors));
}

// 加载更多（他 2026-12-28：超过 20 没显示，有更多的话底部放
// 加载更多，各页签都看看）：每页签+来源一份 limit，缺省一页
// 20，底部按钮点一次加一页（上限与服务端 FEED_LIMIT_MAX 同
// 200），随走随存跨会话（durable）——外壳重载/重进回来还是他加载到
// 的那一页数，不缩回 20 把正看的卡挤没。切页签/切来源各认各
// 的，不串。
const FEED_PAGE_SIZE = 20;
const FEED_LIMIT_MAX = 200;
const FEED_LIMIT_KEY = "muse-cha-shui-jian:feed-limits";
function feedLimitKey(tab: Tab, source: string): string {
  return `${tab}:${source}`;
}
function loadFeedLimits(): Record<string, number> {
  try {
    const parsed = JSON.parse(durableGet(FEED_LIMIT_KEY) ?? "") as Record<
      string,
      unknown
    >;
    const result: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      result[key] = Math.min(
        FEED_LIMIT_MAX,
        Math.max(FEED_PAGE_SIZE, Math.round(value / FEED_PAGE_SIZE) * FEED_PAGE_SIZE),
      );
    }
    return result;
  } catch {
    return {};
  }
}

// 巡帖提示不常驻（仓库 6f4c8f6）：巡帖中显示，巡完显示一次、
// 4.6 秒后自己消失；触发刷新但节流内不用重复刷时也提示一次。
// 悬浮在页眉下右侧（和刷新圈/头像同一侧，仓库 553f589），不进
// 布局，出现消失都不推挤列表、不触发整页重画。今日新帖数是
// MuseBBS forum_stats 的 threads_today（今日新开的帖），不是
// posts_today（今日新楼），巡完那一次提示里带上。
function PatrolStatusPill({
  syncing,
  quickPending,
  notice,
}: {
  syncing: boolean;
  quickPending: boolean;
  notice: { id: number; text: string } | null;
}) {
  const text = syncing
    ? quickPending
      ? t("同步新帖…")
      : t("{muse}正在巡帖…")
    : notice?.text;
  if (!text) return null;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute right-3 top-full z-10 mt-2 flex justify-end"
    >
      <p
        key={syncing ? "syncing" : notice?.id}
        className={`max-w-[calc(100vw-2rem)] truncate rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--dim)] shadow-[0_2px_10px_rgba(16,22,35,0.18)] ${
          syncing
            ? "animate-[patrol-pill-in_180ms_ease]"
            : "animate-[patrol-notice_4600ms_ease_forwards]"
        }`}
      >
        {text}
      </p>
    </div>
  );
}

export function App() {
  const queryClient = useQueryClient();
  // 界面语言（中/英/日）：本地先行、服务端 setting 为准（信息流
  // 带回），切换是明确动作，整页按新语言重画、内容译成所选语言。
  const [lang, setLang] = useState<UiLang>(uiLang());
  const changeLanguage = useCallback(
    (next: UiLang) => {
      setUiLang(next);
      setLang(next);
      // 换语言是明确动作：信息流整表按新语言生效，不走停留冻结
      // （以前只失效不生效，卡片冻在旧语言、译文后台补好也不换，
      // 要切页签才跟上）。allowFeedApply 在下面定义，回调执行时
      // 已就绪。
      allowFeedApply();
      // 换语言是全站内容换语言，但失效也只打真有内容的五面
      // （信息流/帖子与随处聊/画像/共识/数据源），不留全局
      // invalidateQueries()——全局失效是停留重画排查的头号
      // 嫌疑，代码里一处都不留，逐条对得上（见 DATA-PLAN
      // 失效调用点全量排查）。
      const invalidateAllContent = () => {
        for (const queryKey of [["feed"], ["thread"], ["profile"], ["consensus"], ["sources"]]) {
          queryClient.invalidateQueries({ queryKey });
        }
      };
      void api
        .setUiLanguage({ language: next })
        .then(invalidateAllContent)
        .catch(invalidateAllContent);
      // 翻译不自动做（他 2026-12-28 定）：换语言不踢后台翻译，
      // 没译的内容停原文摆翻译钮，点哪楼译哪楼。
    },
    [queryClient],
  );
  const [savedView] = useState(loadSavedView);
  // 启动一记（见 client_boot）：只报一次，不进 state、不惊动页面。
  useEffect(() => {
    const bootKey = "muse-cha-shui-jian:boot-count";
    const bootCount = (Number(storageGet(bootKey) ?? 0) || 0) + 1;
    storageSet(bootKey, String(bootCount));
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    // 白闪取证（2026-12-28，时钟对齐见快照 flush 处注释）：
    // 回复 paint 后约 0.2–1.1 秒整份文档被有序重新导航已坐实
    // （boot 计数递增、三格同毫秒重挂无 unmount、pagehide 先行
    // 约 54ms）。wasDiscarded=true 是浏览器为省内存丢弃后恢复；
    // pagehide 先行是外壳主动导航换文档；两者都没有是 WebView
    // 崩溃重载。心跳每 5 秒记 lastAlive，boot 带上与上一份文档
    // 最后心跳的间隔；上一份文档的 pagehide/快照 flush/末条
    // paint 存档一并带回（pagehide 时回报发不出去，靠存档），
    // 同一客户端钟下 paint→pagehide→boot 三段间隔直接可读。
    const aliveKey = "muse-cha-shui-jian:last-alive";
    const prevAlive = Number(storageGet(aliveKey) ?? 0) || 0;
    const bootAt = Date.now();
    const archived = (key: string) => {
      try {
        return JSON.parse(storageGet(key) ?? "") as Record<string, unknown>;
      } catch {
        return {} as Record<string, unknown>;
      }
    };
    const prevPagehide = archived("muse-cha-shui-jian:last-pagehide");
    const prevFlush = archived("muse-cha-shui-jian:last-flush");
    const lastPaint = archived("muse-cha-shui-jian:last-paint");
    const prevBridge = archived("muse-cha-shui-jian:last-bridge-invalidate");
    const num = (v: unknown) => (typeof v === "number" ? v : null);
    reportChatTiming("boot", savedView.openThread ?? 0, [
      {
        stage: "client_boot",
        atMs: bootAt,
        meta: {
          navType: nav?.type ?? "unknown",
          bootCount,
          tab: savedView.tab,
          inThread: savedView.openThread !== null,
          feedChatOpen: durableGet("muse-cha-shui-jian:chat-open:feed") === "1",
          hadFeedSnapshot: storageGet(FEED_SNAPSHOT_KEY) !== null,
          hadChatSnapshot: storageGet(FEED_CHAT_SNAPSHOT_KEY) !== null,
          wasDiscarded: Boolean(
            (document as Document & { wasDiscarded?: boolean }).wasDiscarded,
          ),
          visibility: document.visibilityState,
          aliveGapMs: prevAlive ? bootAt - prevAlive : null,
          docId: DOC_ID,
          // 导航耗时分解（相对 navigationStart）：白闪持续时长
          // 的上界就是 pagehide→首帧 paint，boot effect 在首帧
          // 前后，nav 各段说明新文档多久才画得出来。
          navResponseEndMs: nav ? Math.round(nav.responseEnd) : null,
          navDomInteractiveMs: nav ? Math.round(nav.domInteractive) : null,
          bootAfterNavStartMs: Math.round(bootAt - performance.timeOrigin),
          prevPagehideAt: num(prevPagehide.atMs),
          prevPagehidePersisted:
            typeof prevPagehide.persisted === "boolean"
              ? prevPagehide.persisted
              : null,
          prevFlushAt: num(prevFlush.atMs),
          prevFlushTrigger:
            typeof prevFlush.trigger === "string" ? prevFlush.trigger : null,
          prevFlushBytes: num(prevFlush.bytes),
          lastPaintAt: num(lastPaint.atMs),
          lastPaintTurn:
            typeof lastPaint.turnId === "string" ? lastPaint.turnId : null,
          // 上一份文档最后一次收到外壳桥失效推送的时刻（见下面
          // 监听）：服务端失效推送已停，正常应为 null 或远在
          // pagehide 之前；若紧贴 pagehide 前到达，换文档就是
          // 桥推送触发、且推送不是空间服务端发的（helper 空
          // 转），证据交平台；没有推送还换，是外壳自己的定时
          // 重新导航，同样交平台。
          prevBridgeAt: num(prevBridge.atMs),
          prevBridgeKeys: num(prevBridge.queryKeyCount),
          prevBridgeOrigin:
            typeof prevBridge.hasOrigin === "boolean" ? prevBridge.hasOrigin : null,
        },
      },
    ]);
    storageSet(aliveKey, String(bootAt));
    const heartbeat = window.setInterval(() => {
      storageSet(aliveKey, String(Date.now()));
    }, 5000);
    const onPageHide = (e: PageTransitionEvent) => {
      const atMs = Date.now();
      storageSet(aliveKey, String(atMs));
      // 回报在卸载时多半发不出去（五轮 pagehide 事件一条都没
      // 到服务端），存档给下一份文档 boot 带回才是可靠通道。
      storageSet(
        "muse-cha-shui-jian:last-pagehide",
        JSON.stringify({
          atMs,
          persisted: e.persisted,
          visibility: document.visibilityState,
          docId: DOC_ID,
        }),
      );
      reportChatTiming("boot", savedView.openThread ?? 0, [
        {
          stage: "client_pagehide",
          atMs,
          meta: {
            persisted: e.persisted,
            visibility: document.visibilityState,
            docId: DOC_ID,
          },
        },
      ]);
    };
    window.addEventListener("pagehide", onPageHide);
    // 桥失效推送到达记账（2026-12-28 帖子页偶尔全刷复查）：
    // 服务端 invalidateQueries helper 已空转、26 处调用点全走
    // helper、无直调 ctx、SDK refresh helper 没 import、32 个
    // mutation 全带 skipAutoInvalidate、直调 api 不经 mutation
    // 缓存不自动失效——空间侧已无置失效的路。真机 boot 对时：
    // 13:39:07/13:39:40/13:40:14 三次换文档都在帖子页
    // （623 帖、聊天开着），pagehide 前后 8 秒内无任何落库
    // （最近评注落地 13:38:51/13:39:22/13:39:29、巡帖落地
    // 13:38:25、背景同步 13:38:32），触发不在空间的写入里，
    // 时段与后台任务（评注批/发帖）在途重合。剩两种可能：
    // 外壳仍在推桥失效（运行时对写动作自动推、或别的通道），
    // 或外壳对有后台任务的空间定时重新导航。这里只记推送到
    // 达时刻进存档，下一份文档 boot 带回（prevBridge*）与
    // pagehide 同钟对账，一次就能分辨；不拦截、不改 SDK 桥
    // 的既有处理。
    const onBridgeMessage = (e: MessageEvent) => {
      const data = e.data as
        | { type?: unknown; payload?: { queryKeys?: unknown; originActionCallId?: unknown } }
        | null;
      if (!data || data.type !== "hatch:space:query-invalidated") return;
      storageSet(
        "muse-cha-shui-jian:last-bridge-invalidate",
        JSON.stringify({
          atMs: Date.now(),
          queryKeyCount: Array.isArray(data.payload?.queryKeys)
            ? data.payload.queryKeys.length
            : null,
          hasOrigin: typeof data.payload?.originActionCallId === "string",
          docId: DOC_ID,
        }),
      );
    };
    window.addEventListener("message", onBridgeMessage);
    // 只在挂载时报，savedView 是首帧定格。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("message", onBridgeMessage);
    };
  }, []);
  const [tab, setTab] = useState<Tab>(savedView.tab);
  // 多数据源：缺省全部混排（同桌看各种报刊），来源条点某一份
  // 只看那份。筛选是明确动作，整表生效并回列表顶；选了哪份
  // 随位置一起存（savedView），下拉/外壳重载回来照旧只看那份。
  const [sourceFilter, setSourceFilter] = useState(savedView.sourceFilter);
  // 加载更多的页数账（见 loadFeedLimits）：ref 给 queryFn 同步
  // 读（点按钮先改 ref 再失效重取，重取那一趟就带新 limit，
  // 不等重渲染换闭包），state 只为按钮文案/禁用跟着变。
  const feedLimitsRef = useRef<Record<string, number>>(loadFeedLimits());
  const [feedLimits, setFeedLimits] = useState(feedLimitsRef.current);
  const [loadMorePending, setLoadMorePending] = useState(false);
  const [openThread, setOpenThread] = useState<number | null>(savedView.openThread);
  const [targetPost, setTargetPost] = useState<number | null>(savedView.targetPost);
  const [targetAnnotation, setTargetAnnotation] = useState<number | null>(
    savedView.targetAnnotation,
  );
  const [targetBottom, setTargetBottom] = useState(savedView.targetBottom);
  const [openChat, setOpenChat] = useState(savedView.openChat);
  const [threadSeed, setThreadSeed] = useState<ThreadSeed | null>(() =>
    loadThreadSeed(savedView.openThread),
  );
  const [profileOpen, setProfileOpen] = useState(false);
  // scroll_feed 待滚的那张卡：stage 0 先在当前页签/筛选里找，
  // 找不到放宽到推荐+全部（1），还找不到多拿一页（2），再没有
  // 照实提示。命令可能从帖子聊天里来，先回信息流数据落地再滚。
  const [pendingScrollFeed, setPendingScrollFeed] = useState<{
    threadId: number;
    stage: number;
  } | null>(null);
  // 主页面冻结门控（他 2026-12-28 定原则，统一一处、不逐处打
  // 补丁）：聊天面板打开（信息流随处聊/帖子讨论任一）或任一输
  // 入框聚焦输入中，主页面一切数据更新只落库不进画面——失效推
  // 送、轮询、后台巡帖/评注/翻译落地都在门外排队；信息流与帖
  // 子页的快照生效只认这一个开关。解冻时机：关聊天、切页签/
  // 进出帖（聊天随之关）、下拉刷新、输入结束且无聊天打开；解
  // 冻那一帧排队的更新按冻结快照纪律一次生效、不丢。聊天面板
  // 内气泡追加不受冻结影响（讨论串合并照常放行）；他亲手经聊
  // 天下达的界面命令（开帖/切页签/收藏）是明确动作，照常执行。
  const [feedChatOpen, setFeedChatOpen] = useState(false);
  const [threadChatOpen, setThreadChatOpen] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const mainFrozen = feedChatOpen || threadChatOpen || inputFocused;
  useEffect(() => {
    const editable = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.tagName === "TEXTAREA" ||
        el.tagName === "SELECT" ||
        el.isContentEditable ||
        (el.tagName === "INPUT" &&
          !["checkbox", "radio", "button", "submit"].includes(
            (el as HTMLInputElement).type,
          )));
    const onFocusIn = (e: FocusEvent) => {
      if (editable(e.target)) setInputFocused(true);
    };
    const onFocusOut = (e: FocusEvent) => {
      if (!editable(e.relatedTarget)) setInputFocused(false);
    };
    // 输入框被卸载/键盘收起时 focusout 不一定来（iOS 上关聊天
    // 面板就是一例）：冻结标记卡住不放，后台更新与亲手点译的
    // 译文都排队不进画面，点「翻译」看着像没反应（他 2026-12-29
    // 实况，译文其实已落库）。手指点到非输入处即算输入结束；
    // 聊天还开着时 feedChatOpen/threadChatOpen 照旧冻结，不受
    // 这一条影响。
    const onPointerDown = (e: PointerEvent) => {
      if (!editable(e.target)) setInputFocused(false);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);
  useEffect(() => {
    if (openThread === null) setThreadChatOpen(false);
  }, [openThread]);
  // 解冻那一刻续上生效窗：下拉/明确动作排队期间冻了很久，生效
  // 窗（20 秒）早过期，解冻时给它重新计时，排队的整表更新才
  // 能在解冻帧一次生效，而不是继续等下一次明确动作。
  const wasFrozenRef = useRef(false);
  useEffect(() => {
    if (wasFrozenRef.current && !mainFrozen && applyFeedPendingRef.current)
      applyFeedUntilRef.current = Date.now() + 20_000;
    wasFrozenRef.current = mainFrozen;
  }, [mainFrozen]);
  const [notice, setNotice] = useState("");
  // 页眉下的提示不常驻：notice（拿掉/收藏失败之类）几秒后自己
  // 消失，以前设了就一直挂着。patrolNotice 是巡帖那一条：巡完
  // 显示一次、触发刷新但节流内不用重复刷时提示一次（仓库
  // 6f4c8f6），巡帖中由 syncing 直接显示、不走这里。
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [patrolNotice, setPatrolNotice] = useState<{ id: number; text: string } | null>(null);
  const patrolNoticeIdRef = useRef(0);
  const pendingPatrolNoticeRef = useRef<string | null>(null);
  const mainFrozenRef = useRef(false);
  mainFrozenRef.current = mainFrozen;
  const showPatrolNotice = useCallback((text: string) => {
    // 冻结期间巡完提示不进画面，解冻再报一次（不丢也不叠）。
    if (mainFrozenRef.current) {
      pendingPatrolNoticeRef.current = text;
      return;
    }
    patrolNoticeIdRef.current += 1;
    setPatrolNotice({ id: patrolNoticeIdRef.current, text });
  }, []);
  useEffect(() => {
    if (mainFrozen || !pendingPatrolNoticeRef.current) return;
    const text = pendingPatrolNoticeRef.current;
    pendingPatrolNoticeRef.current = null;
    patrolNoticeIdRef.current += 1;
    setPatrolNotice({ id: patrolNoticeIdRef.current, text });
  }, [mainFrozen]);
  useEffect(() => {
    if (!patrolNotice) return;
    const timer = setTimeout(
      () => setPatrolNotice((cur) => (cur?.id === patrolNotice.id ? null : cur)),
      4600,
    );
    return () => clearTimeout(timer);
  }, [patrolNotice]);
  // 已经见过的巡帖落地时刻：比它新的落地才是「刚巡完」，提示
  // 一次；首份数据只记基线不提示（打开页面不报旧巡帖），切页
  // 签拿到同一趟也不重复报。undefined=还没见过数据。
  const seenPatrolAtRef = useRef<number | null | undefined>(undefined);
  const [lastDismissed, setLastDismissed] = useState<Card | null>(null);
  const [lastUnfavorited, setLastUnfavorited] = useState<Card | null>(null);
  // 正在看的信息流快照：后台巡帖不改卡片、不重排（见
  // mergeFeedSnapshot）。明确动作（切页签/下拉/返回/收藏/不感
  // 兴趣）打开 20 秒整表生效窗；手动巡帖/quick 同步记下出发时
  // 的巡帖时刻，回来那趟落地才整表生效。窗过期就恢复冻结，
  // 免得一小时后的定时巡帖突然重排正在看的列表。
  // 重载首帧认快照（见 FEED_SNAPSHOT_KEY）：上次正在看的列表
  // 直接画全，不先空白/骨架；真数据回来走下面同一套生效判定
  // 对账（restoredFeedSnapshotRef 标记这份 prev 是快照、不是
  // 本场真数据，首份真数据没冻就整表生效，冻着就排队）。
  const [displayedFeed, setDisplayedFeed] = useState<{
    tab: Tab;
    source: string;
    data: Feed;
  } | null>(() => loadFeedSnapshot(savedView.tab, savedView.sourceFilter));
  const displayedFeedRef = useRef<{ tab: Tab; source: string; data: Feed } | null>(
    displayedFeed,
  );
  const restoredFeedSnapshotRef = useRef(displayedFeed !== null);
  // 正在看的列表随走随存快照（只存当前页签那份，重载回来认它）。
  useEffect(() => {
    if (!displayedFeed) return;
    // 窗口随刷新长大后整份快照可能超 sessionStorage 上限被清掉，
    // 重载首帧反而空白：快照只存前 20 张/条（与服务端一份同量），
    // 首帧画全靠它，保留段是本场会话的保位、重载不带。
    scheduleSnapshotSave(FEED_SNAPSHOT_KEY, {
      ...displayedFeed,
      data: {
        ...displayedFeed.data,
        cards: displayedFeed.data.cards.slice(0, 20),
        myPosts: displayedFeed.data.myPosts.slice(0, 20),
        notifications: displayedFeed.data.notifications.slice(0, 20),
      },
    });
  }, [displayedFeed]);
  const applyFeedUntilRef = useRef(0);
  // 生效窗是一次性的：明确动作后第一份新数据整表生效就消费掉，
  // 窗口期内后来落地的后台巡帖不再借窗重排正在看的列表（以前
  // 20 秒窗一直开着，定时巡帖恰好这时回来就整表重排+锚点对齐，
  // 看着就是页面刷新）。20 秒只是兜底过期：重取回来内容没变、
  // effect 没跑时，窗自己关掉。手动巡帖走 baseline 机制、不靠
  // 这个窗，manualDone 时开窗只为锚点对齐 effect 放行。
  const applyFeedPendingRef = useRef(false);
  // 生效意图绑触发时的页签：切到最新触发的 quick 还没回来，他
  // 已经切去推荐停着，巡帖落地不许把推荐列表整表重排——那不是
  // 他在这一页等的东西，待看提示记着、切回去再排。
  const applyFeedTabRef = useRef<Tab | null>(null);
  // 锚点对齐同样一次性：整表生效那一帧对齐一次，之后巡帖提示/
  // 待看状态的数据变化只记锚点、不动滚动。
  const anchorAlignPendingRef = useRef(false);
  const manualPatrolRef = useRef<{
    baseline: number | null;
    startedAt: number;
    tab: Tab;
  } | null>(null);
  const missingFloorTriedRef = useRef(new Map<string, MissingFloorAttempt>());
  const [missingTick, setMissingTick] = useState(0);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const allowFeedApply = useCallback((forTab?: Tab) => {
    applyFeedUntilRef.current = Date.now() + 20_000;
    applyFeedPendingRef.current = true;
    applyFeedTabRef.current = forTab ?? tabRef.current;
  }, []);
  // 返回列表前把刚读完那帖的已读本地先行（见 markThreadReadInFeed）：
  // 快照与各页签信息流缓存一起改，返回帧角标与置顶卡就已经是新
  // 样子，重取只对账、不再延迟整页闪一下。帖子数据没成功回来过
  // （getThread 失败、还没落地）不本地先行，服务端没记已读就别
  // 假装读过，等重取照实带回。
  const markOpenedThreadReadLocally = useCallback(
    (threadId: number | null) => {
      if (threadId === null || threadId === 0) return;
      if (!queryClient.getQueryData(["thread", threadId])) return;
      for (const [key, cached] of queryClient.getQueriesData<Feed>({
        queryKey: ["feed"],
      })) {
        if (!cached) continue;
        const next = markThreadReadInFeed(cached, threadId);
        if (next !== cached) queryClient.setQueryData(key, next);
      }
      const displayed = displayedFeedRef.current;
      if (displayed) {
        const nextData = markThreadReadInFeed(displayed.data, threadId);
        if (nextData !== displayed.data) {
          const next = { ...displayed, data: nextData };
          displayedFeedRef.current = next;
          setDisplayedFeed(next);
        }
      }
    },
    [queryClient],
  );
  const beginManualPatrol = useCallback((baseline: number | null, forTab?: Tab) => {
    manualPatrolRef.current = {
      baseline,
      startedAt: Date.now(),
      tab: forTab ?? tabRef.current,
    };
    missingFloorTriedRef.current.clear();
  }, []);
  // 推荐流和帖子页共用同一个滚动容器：进去前记下位置（滚动量 + 被点卡片在
  // 视口里的位置），回来时还原，帖子里的滚动不串到外面。
  const feedPositionRef = useRef<{
    scrollTop: number;
    anchorId: string;
    anchorTop: number | null;
  } | null>(null);
  // 信息流刷新保位（仓库 6bf74c7）：巡帖中每 6 秒轮询、收藏/不感
  // 兴趣/聊天代办都会让列表重取，巡帖回来还会按分重排、卡片高度
  // 也变（全文摘录、评注出现）。浏览器只保滚动量这个数字，正读的
  // 卡片就被挪走，看着像跳回顶部。滚动时记下视口顶那张卡（及下
  // 一张，锚卡被拿掉时顶上）和它在视口里的偏移，数据落地重排后
  // 把同一张卡对回原偏移。每个页签各记一份，切页签回到各自位置
  // （仓库 feedScroll 同规矩），没去过的页签从头看。在列表最顶
  // （scrollTop=0）不保位，刷新就看新排到最上面的。
  // 初始锚点认存下的（重载/重进恢复，见
  // loadFeedAnchors）；之后滚动随走随存，内存与存档同进退。
  const [initialFeedAnchors] = useState(loadFeedAnchors);
  const feedAnchorRef = useRef<Partial<Record<Tab, FeedAnchor>>>(initialFeedAnchors);
  const captureFeedAnchor = (forTab: Tab) => {
    const main = document.querySelector("main");
    if (!main) return;
    const scroller = scrollContainer(main);
    const anchors: { anchorId: string; anchorTop: number }[] = [];
    for (const el of Array.from(
      document.querySelectorAll<HTMLElement>("[data-thread-anchor]"),
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom <= 0) continue;
      const anchorId = el.dataset.threadAnchor;
      if (anchorId) anchors.push({ anchorId, anchorTop: rect.top });
      if (anchors.length >= 2) break;
    }
    feedAnchorRef.current[forTab] = { scrollTop: scroller.scrollTop, anchors };
    saveFeedAnchors(feedAnchorRef.current);
  };

  // 进帖外壳快照的来源：正在看的信息流数据（卡片优先，「我的」/
  // 引用卡补标题板块）。数据在下面才算出来，先用 ref 占位、渲染时
  // 赋值，进帖那一刻读最新一份。
  const feedDataRef = useRef<Feed | undefined>(undefined);
  const applyThreadSeed = useCallback((bbsId: number) => {
    const feedData = feedDataRef.current;
    const card = feedData?.cards.find((c) => c.bbsId === bbsId);
    const mine = feedData?.myPosts.find((p) => p.threadBbsId === bbsId);
    const notif = feedData?.notifications.find((n) => n.threadBbsId === bbsId);
    const seed: ThreadSeed | null = card
      ? {
          bbsId,
          // 没译全卡片摆的是原文题，进帖首帧同题，不先摆译题
          // 再翻回原文。
          title:
            card.needsTranslation && card.originalTitle
              ? card.originalTitle
              : card.title,
          boardName: card.boardName,
          postsCount: card.postsCount,
          // 页眉书签是整帖收藏（0 楼）：只收了某楼时页眉不亮。
          favorited: card.favoriteFloors.includes(0),
          sourceName:
            card.source !== "bbs" ? (card.sourceName ?? card.boardName) : null,
          url: card.url,
        }
      : mine
        ? {
            bbsId,
            title: mine.threadTitle,
            boardName: mine.boardName,
            postsCount: mine.threadPostsCount,
          }
        : notif
          ? { bbsId, title: notif.threadTitle, boardName: notif.boardName, postsCount: 0 }
          : null;
    setThreadSeed(seed);
    durableSet(THREAD_SEED_KEY, seed ? JSON.stringify(seed) : null);
  }, []);

  // 落点通则（仓库 8187a42）：列表卡片显示几楼，点进去就落几楼，
  // 所有页签同一条规则——最新页落卡片最后一楼、推荐落正式评挑出
  // 的最高分楼（没正式评显示主帖、落帖子头）、「我的」落自己那楼、
  // 引用卡落引用楼、收藏标题落帖子头（显示主帖）、评论钮落它
  // 显示的楼号。targetPost 带显示楼号进去，显示主帖则不带、落帖子头。
  // anchorKey 区分同一帖在列表里出现多次（我的/通知），回来对齐点中的那条。
  const openThreadFromFeed = useCallback((
    bbsId: number,
    opts?: {
      targetPost?: number;
      targetAnnotation?: number;
      anchorKey?: string;
      targetBottom?: boolean;
      openChat?: boolean;
      seed?: ThreadSeed;
    },
  ) => {
    const anchorId = opts?.anchorKey ?? `thread-${bbsId}`;
    const anchor = document.querySelector(`[data-thread-anchor="${anchorId}"]`);
    feedPositionRef.current = {
      scrollTop: scrollContainer(anchor ?? document.querySelector("main")).scrollTop,
      anchorId,
      anchorTop: anchor ? anchor.getBoundingClientRect().top : null,
    };
    setTargetPost(opts?.targetPost && opts.targetPost > 0 ? opts.targetPost : null);
    setTargetAnnotation(
      opts?.targetAnnotation && opts.targetAnnotation > 0
        ? opts.targetAnnotation
        : null,
    );
    setTargetBottom(opts?.targetBottom === true);
    setOpenChat(opts?.openChat === true);
    if (opts?.seed && opts.seed.bbsId === bbsId) {
      setThreadSeed(opts.seed);
      durableSet(THREAD_SEED_KEY, JSON.stringify(opts.seed));
    } else {
      applyThreadSeed(bbsId);
    }
    setOpenThread(bbsId);
  }, [applyThreadSeed]);

  // 聊天命令跳帖（jump_floor/open_thread）不是点卡片进来的，没有
  // 被点的那张卡：进帖前把当前这一屏记下（视口顶的卡+滚动量），
  // 返回时照样对齐回这一屏。已经在帖子里跳另一帖则保留最初那份，
  // 返回还是回信息流原来那一屏。
  const saveFeedPositionFromView = () => {
    if (openThread !== null) return;
    captureFeedAnchor(tab);
    const saved = feedAnchorRef.current[tab];
    const first = saved?.anchors[0];
    feedPositionRef.current = {
      scrollTop:
        saved?.scrollTop ??
        scrollContainer(document.querySelector("main")).scrollTop,
      anchorId: first?.anchorId ?? "",
      anchorTop: first?.anchorTop ?? null,
    };
  };

  const feedReturnAtRef = useRef(0);
  // 回信息流必对齐：帖子页与信息流共用一个滚动容器，不对齐，
  // 帖子里滚到的深度就原样留给信息流——帖子滚到底，回来信息流
  // 也被钳到底。点卡片进帖记了那张卡就按卡对齐；没记的（重载
  // 恢复进帖、聊天命令跳帖、聊天里明说回信息流）退回这一页签
  // 自己记的锚点，连锚点都没有就回列表顶。
  const alignFeedAnchor = () => {
    const scroller = scrollContainer(document.querySelector("main"));
    const saved = feedPositionRef.current;
    if (saved) {
      const anchor = saved.anchorId
        ? document.querySelector(`[data-thread-anchor="${saved.anchorId}"]`)
        : null;
      if (anchor && saved.anchorTop !== null) {
        // 读帖期间推荐流可能被巡帖更新、卡片挪了位，按卡片对齐比按滚动量准。
        scroller.scrollTop += anchor.getBoundingClientRect().top - saved.anchorTop;
      } else {
        scroller.scrollTop = saved.scrollTop;
      }
      return;
    }
    const tabSaved = feedAnchorRef.current[tab];
    if (!tabSaved) {
      scroller.scrollTop = 0;
      return;
    }
    for (const anchor of tabSaved.anchors) {
      const el = document.querySelector(
        `[data-thread-anchor="${anchor.anchorId}"]`,
      );
      if (!el) continue;
      scroller.scrollTop += el.getBoundingClientRect().top - anchor.anchorTop;
      return;
    }
    scroller.scrollTop = tabSaved.scrollTop;
  };

  // 只认帖子→信息流这一跳：首帧就在信息流不算返回，不动滚动、
  // 不失效重取；没记下进帖位置的返回同样对齐（见 alignFeedAnchor）。
  const prevOpenThreadRef = useRef(openThread);
  useLayoutEffect(() => {
    const wasInThread = prevOpenThreadRef.current !== null;
    prevOpenThreadRef.current = openThread;
    if (openThread !== null || !wasInThread) return;
    alignFeedAnchor();
    feedReturnAtRef.current = Date.now();
    // 回到列表才刷新重排（仓库 105d248）：读帖时后台生成的正式分
    // 与巡帖新顺序这时生效，正在浏览的列表不实时跳位。生效窗与
    // 失效在点返回那一刻就开好（onThreadBack / 聊天命令切页签），
    // 返回帧渲染推导直接画生效后的样子，不等这里补开再闪一帧；
    // 锚点先留着，重排落地后下面再对齐一次，4 秒后放掉免得跟他
    // 自己的滚动打架。
    const timer = setTimeout(() => {
      feedPositionRef.current = null;
    }, 4000);
    return () => clearTimeout(timer);
    // alignFeedAnchor 只读 ref，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openThread]);

  // 位置随走随存：页面被重载时按这个回到原处。数据源筛选也
  // 在这一份里，跟页签同进退。
  useEffect(() => {
    durableSet(
      VIEW_KEY,
      JSON.stringify({
        tab,
        sourceFilter,
        openThread,
        targetPost,
        targetAnnotation,
        targetBottom,
        openChat,
      }),
    );
  }, [tab, sourceFilter, openThread, targetPost, targetAnnotation, targetBottom, openChat]);

  const feed = useQuery({

    ...STAY_PUT_QUERY,
    queryKey: ["feed", tab, sourceFilter],
    queryFn: () =>
      api.getFeed({
        tab,
        ...(sourceFilter ? { source: sourceFilter } : {}),
        limit: feedLimitsRef.current[feedLimitKey(tab, sourceFilter)] ?? FEED_PAGE_SIZE,
      }),
    // 进了帖子页信息流就停轮询（仓库 04da861 停留不刷新）：背后
    // 每 6 秒重取一遍只会惊动正读的帖子页；回列表时失效重取照常。
    enabled: openThread === null,
    // 只认数据变化重渲：轮询 fetching 翻转、内容没变都不惊动页面。
    notifyOnChangeProps: ["data", "error", "isPending"],
    // 最新页有卡片最后一楼还没拉回来时才轮询整份信息流：拉到
    // 原地换上，不等手动刷新（仓库 db230b6）；等待有期限
    // （仓库 86c1811），三趟补楼后还没回来就停。巡帖中不再
    // 轮询整份信息流——20 张卡全文每 6 秒重取一遍只为看巡完
    // 没有，巡帖跑得越久波数越多；巡帖状态走下面轻量查询，
    // 落地才失效信息流重取一次。
    refetchInterval: (query) => {
      const incoming = query.state.data;
      // 有卡片在后台翻译中就慢轮询摘标记：合并只更新按钮的
      // 「正在翻译中」状态，内容照旧冻结；译完标记没了轮询
      // 自己停。冻结期间不轮询，解冻再跟上。
      if (!mainFrozen && incoming?.cards.some((c) => c.translating))
        return 15_000;
      // 页面巡帖禁掉期间不轮询整份信息流等缺楼：没人从页面补拉，
      // 定时巡帖补上的最后一楼等切页签/下拉读本地库时带出来。
      if (!PAGE_PATROL_ENABLED) return false;
      if (!incoming) return false;
      if (tab !== "latest") return false;
      const now = Date.now();
      return incoming.cards.some(
        (c) => isMissingLastFloor(c) && !isMissingFloorStalled(missingFloorTriedRef.current, c, now),
      )
        ? 6000
        : false;
    },
  });
  // 只失效当前页签：以前 ["feed"] 前缀把四个页签一起标过期，
  // 没在看的页签也跟着失效。其他页签切过去时 switchTab 明确
  // 失效目标页签再重取，不靠平时把它们都标脏。
  const invalidateFeed = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["feed", tab, sourceFilter] }),
    [queryClient, tab, sourceFilter],
  );
  // 底部「加载更多」：limit 加一页、开整表生效窗、失效重取，
  // 新的一页经并集合并接在已显示后面（已显示的不挤出、不重
  // 排跳位，锚点对齐保正看的那张）。等待态本地记：信息流查
  // 询只认 data/error/isPending 变化重渲（fetching 翻转不惊
  // 动页面），按钮的「加载中」靠这份本地账，新数据落地清掉，
  // 15 秒没回来也放开不锁死。
  const loadMoreFeed = useCallback(() => {
    const key = feedLimitKey(tab, sourceFilter);
    const current = feedLimitsRef.current[key] ?? FEED_PAGE_SIZE;
    if (current >= FEED_LIMIT_MAX) return;
    const next = { ...feedLimitsRef.current, [key]: current + FEED_PAGE_SIZE };
    feedLimitsRef.current = next;
    setFeedLimits(next);
    durableSet(FEED_LIMIT_KEY, JSON.stringify(next));
    setLoadMorePending(true);
    allowFeedApply();
    invalidateFeed();
  }, [tab, sourceFilter, allowFeedApply, invalidateFeed]);
  useEffect(() => {
    if (!loadMorePending) return;
    const timer = setTimeout(() => setLoadMorePending(false), 15_000);
    return () => clearTimeout(timer);
  }, [loadMorePending]);
  const loadMoreDataRef = useRef<Feed | undefined>(undefined);
  useEffect(() => {
    if (loadMorePending && feed.data && feed.data !== loadMoreDataRef.current)
      setLoadMorePending(false);
    loadMoreDataRef.current = feed.data;
  }, [feed.data, loadMorePending]);
  // 页签预取（角标出现不闪）：未读角标与置顶新回复只在整表生效
  // 时跟上，以前切到「我的」先画缓存旧样子、重取落地再整页换新
  // 样子，角标冒出来那一刻页面闪一下。预取把目标页签数据提前备
  // 进缓存（只落缓存、不渲染，停留冻结不受影响），切过去那一帧
  // 就画新样子；切页签照旧失效重取对账，内容没变结构共享不产
  // 生第二次可见变化。触发三处：页签按下那一刻、当前页签数据落
  // 地后顺手备其余页签（节流见下面 effect）、读帖时备好返回的
  // 列表。getFeed 是纯读（不记已读），预取不改任何状态。
  const prefetchTabFeed = useCallback(
    (forTab: Tab) => {
      void queryClient.prefetchQuery({
        queryKey: ["feed", forTab, sourceFilter],
        queryFn: () =>
          api.getFeed({
            tab: forTab,
            ...(sourceFilter ? { source: sourceFilter } : {}),
            limit:
              feedLimitsRef.current[feedLimitKey(forTab, sourceFilter)] ??
              FEED_PAGE_SIZE,
          }),
        staleTime: 0,
      });
    },
    [queryClient, sourceFilter],
  );

  // 轻量巡帖状态轮询：巡帖中 6 秒、平时 30 秒探一次（几个
  // 字段，内容没变结构共享不重渲）。探到新一趟落地才失效
  // 信息流重取一次——手动巡帖生效、巡完提示、未读点都认这
  // 一次带回的 lastPatrolAt。进了帖子页停探，回列表本就失效。
  const patrolStatus = useQuery({
    ...STAY_PUT_QUERY,
    queryKey: ["patrolStatus"],
    queryFn: () => api.getPatrolStatus({}),
    // 页面巡帖禁掉期间连状态探针也停：定时巡帖落地不推正在看的
    // 页面，排查才干净；新内容切页签/下拉/返回时读本地库生效。
    enabled: PAGE_PATROL_ENABLED && openThread === null,
    notifyOnChangeProps: ["data", "error", "isPending"],
    refetchInterval: (query) =>
      PAGE_PATROL_ENABLED ? (query.state.data?.syncing ? 6000 : 30_000) : false,
  });
  const statusPatrolAt = patrolStatus.data?.lastPatrolAt ?? null;
  const statusSeenRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (openThread !== null || statusPatrolAt === null) return;
    if (statusSeenRef.current === undefined) {
      statusSeenRef.current = statusPatrolAt;
      return;
    }
    if (statusPatrolAt <= (statusSeenRef.current ?? 0)) return;
    statusSeenRef.current = statusPatrolAt;
    // 信息流已经带着这一趟了（失效推送先到）就不重复重取。
    if ((feed.data?.lastPatrolAt ?? 0) >= statusPatrolAt) return;
    invalidateFeed();
  }, [statusPatrolAt, openThread, feed.data?.lastPatrolAt, invalidateFeed]);
  // 禁掉期间状态探针停了，快照里的 syncing 可能是上一趟的陈旧值，
  // 不拿它挂「正在巡帖」提示；巡帖中与否页面不再报。
  const liveSyncing = PAGE_PATROL_ENABLED
    ? (patrolStatus.data?.syncing ?? feed.data?.syncing ?? false)
    : false;
  const liveLastPatrolAt =
    patrolStatus.data?.lastPatrolAt ?? feed.data?.lastPatrolAt ?? null;
  const liveUnread =
    patrolStatus.data?.unreadNotifications ?? feed.data?.unreadNotifications ?? 0;

  // 先显示、后台慢慢做（仓库 3b9b68d）：新楼/新帖落地先摆出来，
  // 正式评注在后台补（一批至多六篇并一个任务）——信息流显示
  // 完、巡帖回来后踢一脚 backgroundCatchUp，不等它、不挡看
  // 帖，下次重排生效。翻译不自动做，点翻译钮才译。5 分钟
  // 节流，服务端另有去重。
  const lastCatchUpRef = useRef(0);
  const kickBackgroundCatchUp = useCallback(
    (force = false) => {
      const now = Date.now();
      if (!force && now - lastCatchUpRef.current < 5 * 60_000) return;
      lastCatchUpRef.current = now;
      // 补活只派评注任务、评注落地静默，下次切页签/下拉带回；
      // 派完不失效信息流，停留页面不被惊动。
      void api.backgroundCatchUp({}).catch(() => {});
    },
    [],
  );
  // 只在首份数据和巡帖新落地时踢一脚，不随 feed.data 每次变化
  // 踢：以前任何一次重取（后台翻译失效、轮询）都算一脚，5 分钟
  // 节流一过就再补一趟、译几帖、失效重取、再踢——停留时页面
  // 一趟趟自动重画就是这么来的。后台译好现在静默落库不推失效，
  // 下次切页签/返回/下拉显式失效时自然带回。
  const catchUpPatrolRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (!feed.data || openThread !== null) return;
    if (catchUpPatrolRef.current === feed.data.lastPatrolAt) return;
    catchUpPatrolRef.current = feed.data.lastPatrolAt;
    kickBackgroundCatchUp();
  }, [feed.data, openThread, kickBackgroundCatchUp]);
  // 他亲手点「翻译」的那张卡：译好带回来只换那张（合并快照认
  // 这个集合），其余卡片照旧冻结、不整表重排。
  const pendingCardTranslationRef = useRef(new Set<number>());
  const onCardTranslate = useCallback((bbsId: number) => {
    pendingCardTranslationRef.current.add(bbsId);
  }, []);

  // 新数据进快照：明确动作的生效窗内、手动巡帖回来、或换了页签
  // 就整表生效；否则卡片内容整份冻结（只补最新页缺的那一楼），
  // 新顺序与新内容记为待看（巡完提示一次带上），等他切页签/下拉/
  // 返回再排，停留时页面纹丝不动。
  // 生效判定在渲染时推导、数据落地那一帧就画新样子，不等 effect
  // 再 setState 补一帧：以前落地帧先画旧快照（页眉实时值已变、
  // 列表还是旧的）、effect 帧整表换上，未读角标出现/消失骑在这
  // 次整表换上，正在看的页面就闪一下（他实况）。判定结果按
  // incoming 身份缓存，同一份数据不重复算；账目（手动意图清理、
  // 生效窗消费、巡完提示、快照落 state）在下面 effect 里提交，
  // 渲染只读 ref 不改账，锚点对齐标记除外——它必须赶在同一帧的
  // layout effect 前置好，保位才与新列表同帧完成。
  const derivedFeedRef = useRef<{
    incoming: Feed;
    tab: Tab;
    source: string;
    prev: { tab: Tab; source: string; data: Feed } | null;
    result: { tab: Tab; source: string; data: Feed } | null;
    willApply: boolean;
    applyPending: boolean;
    manualDone: boolean;
    manualExpired: boolean;
    pendingTranslation: Set<number>;
    pendingBefore: Set<number>;
    frozen: boolean;
    committed: boolean;
  } | null>(null);
  let derivedFeed: { tab: Tab; source: string; data: Feed } | null = null;
  if (openThread === null && feed.data) {
    const incoming = feed.data;
    const cached = derivedFeedRef.current;
    if (
      cached &&
      cached.incoming === incoming &&
      cached.tab === tab &&
      cached.source === sourceFilter &&
      cached.frozen === mainFrozen
    ) {
      derivedFeed = cached.result;
    } else {
      const manual = manualPatrolRef.current;
      // 手动意图只认触发时那一页、且十分钟内回来才算数：以前过期
      // 检查排在 manualDone 后面，手动那趟没回来、之后定时巡帖
      // 落地照样借旧意图整表重排；切去别的页签停着也一样被惊动。
      const manualExpired =
        manual !== null && Date.now() - manual.startedAt > 10 * 60_000;
      const manualDone =
        manual !== null &&
        !manualExpired &&
        manual.tab === tab &&
        incoming.lastPatrolAt !== null &&
        (manual.baseline === null || incoming.lastPatrolAt > manual.baseline);
      const prev = displayedFeedRef.current;
      const applyPending =
        applyFeedPendingRef.current &&
        applyFeedTabRef.current === tab &&
        Date.now() < applyFeedUntilRef.current;
      // 冻结门控：聊天打开/输入中，手动巡帖回来、生效窗、切页
      // 签的整表生效全部排队，解冻那一帧（frozen 翻转使缓存失
      // 效重算）一次生效。首份数据（!prev）照常画——那是进场帧，
      // 不是后台更新。
      const willApply =
        !prev ||
        (!mainFrozen &&
          (prev.tab !== tab ||
            prev.source !== sourceFilter ||
            manualDone ||
            applyPending ||
            // prev 是重载快照：首份真数据整表生效对账（快照只
            // 管首帧不空白，不冒充本场数据一直冻着）；聊天开着
            // 冻结时照旧排队，解冻帧 frozen 翻转重算再生效。
            restoredFeedSnapshotRef.current));
      // 点译待换集合传副本：合并会删掉已换上的，渲染推导若被丢弃
      // 不许把待换标记提前消费，提交时才把副本认作真集合。
      // pendingBefore 记合并前的样子，提交时算出真消费掉的，
      // 其余与真集合取并集——推导与提交之间他又点译的卡不许
      // 被旧副本盖掉（盖掉就是译好带回来也不换、看着没反应）。
      const pendingTranslation = new Set(pendingCardTranslationRef.current);
      const pendingBefore = new Set(pendingTranslation);
      let result: { tab: Tab; source: string; data: Feed } | null;
      if (willApply) {
        // 同页签同来源生效并集合并，已显示卡不被新一份挤出
        // （见 mergeFeedApply）；切页签/切来源是另一份列表，
        // 整份换上不保留。亲手拿掉的卡不保留复活。
        const excludeKeys = new Set<string>();
        if (lastDismissed) excludeKeys.add(cardKey(lastDismissed));
        if (lastUnfavorited && tab === "favorites")
          excludeKeys.add(cardKey(lastUnfavorited));
        result = {
          tab,
          source: sourceFilter,
          data:
            prev && prev.tab === tab && prev.source === sourceFilter
              ? mergeFeedApply(prev.data, incoming, excludeKeys)
              : incoming,
        };
        anchorAlignPendingRef.current = true;
      } else {
        const merged = mergeFeedSnapshot(
          prev.data,
          incoming,
          // 亲手点译的那张卡不走冻结排队：冻结挡的是后台更新
          // 惊动正读的页面，他点了翻译就是等这张卡换译文，
          // 聊天开着/输入标记卡住时也照换，只换这一张。
          pendingTranslation,
          mainFrozen,
        );
        result =
          merged !== prev.data ? { tab, source: sourceFilter, data: merged } : prev;
      }
      derivedFeedRef.current = {
        incoming,
        tab,
        source: sourceFilter,
        prev,
        result,
        willApply,
        applyPending,
        manualDone,
        manualExpired,
        pendingTranslation,
        pendingBefore,
        frozen: mainFrozen,
        committed: false,
      };
      derivedFeed = result;
    }
  }
  useEffect(() => {
    if (openThread !== null || !feed.data) return;
    const derived = derivedFeedRef.current;
    if (
      !derived ||
      derived.committed ||
      derived.incoming !== feed.data ||
      derived.tab !== tab ||
      derived.source !== sourceFilter ||
      derived.frozen !== mainFrozen
    )
      return;
    derived.committed = true;
    const incoming = feed.data;
    const { prev, willApply, applyPending, manualDone, manualExpired } = derived;
    // 待换集合提交取并集减真消费：推导与提交之间新点译的卡
    // 在真集合里、不在副本里，直接认副本会把它们盖掉。
    const consumedCards = [...derived.pendingBefore].filter(
      (id) => !derived.pendingTranslation.has(id),
    );
    pendingCardTranslationRef.current = new Set(
      [...pendingCardTranslationRef.current, ...derived.pendingTranslation].filter(
        (id) => !consumedCards.includes(id),
      ),
    );
    if (manualDone || manualExpired) {
      manualPatrolRef.current = null;
      if (manualDone) {
        // 手动巡帖回来整表生效那一刻开生效窗，下面的保位对齐才跑；
        // 巡帖跑得比生效窗久也不能让重排把正读的卡拽走。
        applyFeedUntilRef.current = Date.now() + 20_000;
      }
    }
    // 巡完提示一次（仓库 6f4c8f6）：巡帖落地时刻比见过的更新
    // 才报，首份数据只记基线、切页签拿到同一趟不重复报；在帖
    // 子页里巡完的，回列表这份数据落地时报。列表冻结没生效的
    // 带上「有新内容待看」，提示消失后不再常驻。
    const seenPatrolAt = seenPatrolAtRef.current;
    if (seenPatrolAt === undefined) {
      seenPatrolAtRef.current = incoming.lastPatrolAt;
    } else if (
      incoming.lastPatrolAt !== null &&
      (seenPatrolAt === null || incoming.lastPatrolAt > seenPatrolAt)
    ) {
      seenPatrolAtRef.current = incoming.lastPatrolAt;
      const pending =
        !willApply &&
        prev !== null &&
        feedSequenceKey(prev.data) !== feedSequenceKey(incoming);
      const threadsToday = incoming.stats?.threadsToday ?? null;
      if (PAGE_PATROL_ENABLED) showPatrolNotice(
        tf("{muse}{time}巡过一圈", { time: relativeTime(incoming.lastPatrolAt) }) +
          (threadsToday !== null
            ? ` · ${tf("茶水间今日新帖 {n}", { n: threadsToday })}`
            : "") +
          (pending ? ` · ${t("有新内容待看")}` : ""),
      );
    }
    if (willApply) {
      // 切页签先拿缓存整表生效不消费窗——紧接着的重取落地才是
      // 这次明确动作要生效的那份；同页签生效即消费。
      if (applyPending && prev && prev.tab === tab && prev.source === sourceFilter)
        applyFeedPendingRef.current = false;
      // 真数据已整表生效，快照标记消费掉，后面恢复停留冻结。
      restoredFeedSnapshotRef.current = false;
    }
    if (derived.result && derived.result !== displayedFeedRef.current) {
      displayedFeedRef.current = derived.result;
      setDisplayedFeed(derived.result);
    }
  }, [feed.data, tab, sourceFilter, openThread, showPatrolNotice, mainFrozen]);
  // 其余页签顺手预取（见 prefetchTabFeed）：当前页签数据落地后备
  // 好别的页签，切过去那一帧就画新样子、角标不延迟冒出。五分钟
  // 节流，巡帖落地时刻变新且过了节流才再备一轮；预取只落缓存
  // 不渲染，停留页面纹丝不动。
  const otherTabsPrefetchRef = useRef(0);
  useEffect(() => {
    if (openThread !== null || !feed.data) return;
    const now = Date.now();
    if (now - otherTabsPrefetchRef.current < 5 * 60_000) return;
    otherTabsPrefetchRef.current = now;
    for (const tabDef of TABS) {
      if (tabDef.key !== tab) prefetchTabFeed(tabDef.key);
    }
  }, [feed.data, tab, openThread, prefetchTabFeed]);
  // 读帖时把返回的列表备好：进帖已记已读，预取回来的缓存角标已
  // 摘，返回帧整表生效画的就是新样子，不等返回后重取落地再闪。
  // 晚 800ms 等 getThread 先把已读记上；没赶上也无妨，返回时本
  // 地先行兜底（markOpenedThreadReadLocally）。
  useEffect(() => {
    if (openThread === null) return;
    const timer = setTimeout(() => prefetchTabFeed(tab), 800);
    return () => clearTimeout(timer);
  }, [openThread, tab, prefetchTabFeed]);
  const data =
    derivedFeed?.data ??
    (displayedFeed?.tab === tab && displayedFeed.source === sourceFilter
      ? displayedFeed.data
      : feed.data);
  feedDataRef.current = data;
  // 服务端存的语言为准：换设备/清缓存后界面跟着 setting 走。
  useEffect(() => {
    const serverLang = feed.data?.language;
    if (serverLang && serverLang !== uiLang()) {
      setUiLang(serverLang);
      setLang(serverLang);
    }
  }, [feed.data?.language]);

  // 恢复的筛选指着一份已经删掉/停用的来源时回「全部」：来源
  // 条只摆启用的，那份不在条上，留着筛选只会看一张空列表、
  // 还没处点回来。只认信息流带回的来源清单校，清单没回来
  // 不动筛选（重载首帧先按存下的筛，清单落地再校）。
  useEffect(() => {
    if (!sourceFilter || !feed.data) return;
    if (!feed.data.sources.some((src) => src.id === sourceFilter && src.enabled)) {
      setSourceFilter("");
    }
  }, [feed.data, sourceFilter]);

  // 首帧一帧到位（仓库 96f58b2，他实况：初次进入三次重画）。
  // 三波的来历：①骨架先画（页签+「翻帖子中…」，来源条与未读
  // 角标都还没数据）；②信息流落地，来源条冒出来撑高页眉、卡片
  // 换掉加载字；③列表长高后 ResizeObserver+rAF 才算出离底距
  // 离，↓ 晚一帧冒出。现首份数据（连服务端语言）落地前只画同
  // 色底，落地那一帧页眉/来源条/角标/卡片/悬浮钮一起画全——
  // FeedChat 随列表一起挂载，它的 layout effect 在画前算好
  // ↓。只门控第一次进信息流：切页签/下拉/返回照旧不空白；恢
  // 复进帖时不门控帖子页，回列表首份数据还没拉过同样等它一帧
  // 到位。1.5 秒还没回来就退回旧骨架照实说在翻，报错也立刻
  // 露面给重试，不拿空白吊着。
  const feedEverLoadedRef = useRef(false);
  const langReady = !feed.data?.language || feed.data.language === lang;
  if (data && langReady) feedEverLoadedRef.current = true;
  const [firstFrameSlow, setFirstFrameSlow] = useState(false);
  const firstFramePending =
    openThread === null &&
    !feedEverLoadedRef.current &&
    !feed.error &&
    !firstFrameSlow;
  useEffect(() => {
    if (!firstFramePending) return;
    const timer = setTimeout(() => setFirstFrameSlow(true), 1500);
    return () => clearTimeout(timer);
  }, [firstFramePending]);

  // 回列表刷新重排落地后，锚点卡片再对齐一次（正式分挪了它的位）。
  // 依赖只挂数据本身：轮询内容没变时结构共享保住引用，effect 不跑、
  // 列表不重渲（仓库 dbddc7b 的 html 没变不重渲，空间版靠引用相等），
  // 滚动中也不会被保位拽回去跟手打架。
  useLayoutEffect(() => {
    if (openThread !== null) return;
    // 返回那一帧信息流可能还没数据（重载恢复进帖时信息流没拉过），
    // 对齐只能先落个大概；数据落地、列表长高后再对齐一次。没记
    // 进帖位置的返回同样走这里，靠页签锚点对齐。
    if (Date.now() - feedReturnAtRef.current > 4000) return;
    alignFeedAnchor();
    // alignFeedAnchor 只读 ref，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, openThread]);

  // 浏览中随滚随记锚点（仓库 6bf74c7）：进帖子后不再记，帖子里的
  // 滚动不串回列表。rAF 节流，不跟滚动抢帧。
  useEffect(() => {
    if (openThread !== null) return;
    const main = document.querySelector("main");
    if (!main) return;
    const scroller = scrollContainer(main);
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        captureFeedAnchor(tab);
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
    // captureFeedAnchor 只读 DOM 与 ref，不进依赖。firstFramePending
    // 进依赖：门控期间 main 还没挂载，放行那一帧要重新找滚动容器
    // 挂监听，不然首场滚动不记锚点。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openThread, tab, firstFramePending]);

  // 列表整表生效（切页签/下拉/返回/手动巡帖回来）后把锚卡对回
  // 原偏移，重排与高度变化都不拽走正读的卡。后台巡帖落库只更新
  // 巡帖提示与待看状态，绝不动滚动——拿旧锚点对齐正在看的页面，
  // 本身就是一次看得见的刷新。回列表那 4 秒以点进帖子的卡为准
  // （上面的 alignFeedAnchor），这里只把锚点刷新成对齐后的位置。
  // 切到没去过的页签从头看，不带着上一页签的滚动量落进深处。
  const anchorTabRef = useRef<Tab | null>(null);
  useLayoutEffect(() => {
    if (openThread !== null || !data) return;
    if (feedPositionRef.current) {
      anchorAlignPendingRef.current = false;
      captureFeedAnchor(tab);
      return;
    }
    const tabChanged = anchorTabRef.current !== tab;
    anchorTabRef.current = tab;
    if (!tabChanged && !anchorAlignPendingRef.current) {
      captureFeedAnchor(tab);
      return;
    }
    anchorAlignPendingRef.current = false;
    const saved = feedAnchorRef.current[tab];
    const scroller = scrollContainer(document.querySelector("main"));
    if (!saved) {
      scroller.scrollTop = 0;
      captureFeedAnchor(tab);
      return;
    }
    // 这一页签上次停在列表顶就明确回顶：直接 return 会把上一页
    // （或帖子页）滚到的深度留在这里，看着像定位到了底部。
    if (saved.scrollTop <= 0) {
      scroller.scrollTop = 0;
      captureFeedAnchor(tab);
      return;
    }
    let aligned = false;
    for (const anchor of saved.anchors) {
      const el = document.querySelector(
        `[data-thread-anchor="${anchor.anchorId}"]`,
      );
      if (!el) continue;
      scroller.scrollTop += el.getBoundingClientRect().top - anchor.anchorTop;
      aligned = true;
      break;
    }
    // 锚卡都不在列表里了（重排拿掉/换了来源）：按记下的滚动量落，
    // 不把当前深度原样留着。
    if (!aligned) scroller.scrollTop = saved.scrollTop;
    captureFeedAnchor(tab);
    // captureFeedAnchor 只读 DOM 与 ref，不进依赖。依赖挂显示快照：
    // 后台数据没补进卡片就不跑保位、不重渲（仓库 dbddc7b）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tab, openThread]);

  const refresh = useMutation({

    ...STAY_PUT_MUTATION,
    mutationFn: () => api.refreshPatrol({ mode: "full" }),
    onSuccess: (result) => {
      // 派出去/正在巡不另挂提示：页眉小条显示巡帖中，巡完再
      // 提示一次。没派出去才说一声（几秒后自己消失）。
      if (!result.dispatched && !result.syncing) {
        setNotice(t("没派出去，再点一次试试。"));
        manualPatrolRef.current = null;
        allowFeedApply();
      }
      invalidateFeed();
      kickBackgroundCatchUp(true);
    },
    onError: () => setNotice(t("巡帖没派出去，再点一次试试。")),
  });

  // quick 档（仓库 ba1e1cc）：下拉刷新与切到「最新」只拉最新列表；
  // 切页签与下拉触发的都 10 分钟内不重复（他定的，与仓库版
  // 切最新节流一致），服务端再拦一层（10 分钟）。手动巡帖钮与定时
  // 才是 full（通知/我的、提炼画像共识、读新帖楼层）。两档都不逐帖调模型：
  // 服务端启发式粗排，正经理由、评注与正式分点进帖子后台生成
  // （仓库 105d248）；回「推荐」/下拉才按正式分重排，浏览中不跳位。
  const lastQuickRef = useRef(0);
  const quickSync = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.refreshPatrol({ mode: "quick" }),
    onSuccess: (result) => {
      if (!result.dispatched && !result.syncing) {
        manualPatrolRef.current = null;
        allowFeedApply();
        // 服务端节流拦下（10 分钟内刚巡过）提示一次不用重复刷；
        // 落地时刻不新就是真没派出去，照实说。
        if (result.lastPatrolAt !== null && Date.now() - result.lastPatrolAt < 600_000) {
          showPatrolNotice(
            tf("{muse}{time}巡过一圈，不用重复刷", { time: relativeTime(result.lastPatrolAt) }),
          );
        } else {
          setNotice(t("同步没派出去，再试一次。"));
        }
      }
      invalidateFeed();
    },
    onError: () => {},
  });
  const triggerQuickSync = (forTab?: Tab) => {
    // 页面巡帖禁掉：这条等它回来的旧路不走，下拉改走解耦的
    // triggerBackgroundPatrol，切到最新只读本地库。
    if (!PAGE_PATROL_ENABLED) return;
    // 下拉/切到最新是明确动作：这趟回来整表生效。节流内不重复
    // 派、提示一次不用重复刷；若正有巡帖在跑，记下基线等它回
    // 来生效（小条正显示巡帖中，不再叠提示）。切页签节流 10
    // 分钟，从上次派发与上次落地较晚者算，页面重载后
    // lastQuickRef 清零也认落地时刻；下拉节流 10 分钟只认派发，
    // 落地太新服务端会拦、回来提示（见上）。
    const lastPatrolAt = liveLastPatrolAt;
    beginManualPatrol(lastPatrolAt, forTab);
    const throttleMs = 600_000;
    const lastQuickAt = Math.max(
      lastQuickRef.current,
      forTab === "latest" ? (lastPatrolAt ?? 0) : 0,
    );
    if (Date.now() - lastQuickAt < throttleMs) {
      if (!liveSyncing) {
        manualPatrolRef.current = null;
        showPatrolNotice(
          lastPatrolAt !== null
            ? tf("{muse}{time}巡过一圈，不用重复刷", {
                time: relativeTime(lastPatrolAt),
              })
            : t("刚触发过同步，不用重复刷"),
        );
      }
      return;
    }
    lastQuickRef.current = Date.now();
    quickSync.mutate();
  };
  // 下拉解耦触发（仓库 199b18f、b428f1b）：调用方已先失效本地
  // 信息流把已同步的新帖摆出来，这里只在后台派一趟 quick 同步
  // ——不挂巡帖提示、不记手动意图、回来不失效信息流，落地静默
  // 落库，下次下拉/切页签带出来。节流 10 分钟：一直下拉也只在
  // 第一下派，10 分钟内其余下拉只读本地库、不打服务端；被服务
  // 端节流拦下（刚落地不久）时把节流锚回落地时刻，落地满
  // 10 分钟后的下一次下拉就能再派；没派出去/失败也不清节流，
  // 过了 10 分钟下次下拉再试。服务端同节流再拦一层，且上一趟
  // 还在跑时不叠派（见 actions.ts refreshPatrol）。
  const triggerBackgroundPatrol = () => {
    const now = Date.now();
    if (now - lastQuickRef.current < 600_000) return;
    lastQuickRef.current = now;
    void api
      .refreshPatrol({ mode: "quick", background: true })
      .then((result) => {
        if (
          !result.dispatched &&
          !result.syncing &&
          result.lastPatrolAt !== null &&
          Date.now() - result.lastPatrolAt < 600_000
        ) {
          lastQuickRef.current = result.lastPatrolAt;
        }
      })
      .catch(() => {});
  };
  // 最新页最后一楼没拉回来立即拉（仓库 db230b6）：卡片明说
  // 「最后一楼还没拉回来」，这里绕过 10 分钟节流派 quick 巡帖只补
  // 最后一楼，服务端核实真有缺楼才派；同一帖同一楼数最多三趟、
  // 每趟隔 90 秒（仓库 86c1811），拉不到就停，卡片照实说。
  // 正在巡的那趟本就会补，不叠派。补楼是后台动作，不整表重排。
  const quickForceSync = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.refreshPatrol({ mode: "quick", force: true }),
    onSuccess: () => invalidateFeed(),
    onError: () => {},
  });
  const quickForceMutate = quickForceSync.mutate;
  useEffect(() => {
    // 页面巡帖禁掉：缺最后一楼不自动派补拉，下拉的后台同步与
    // 定时巡帖补，补上后下次下拉带出来。
    if (!PAGE_PATROL_ENABLED) return;
    if (tab !== "latest" || openThread !== null || !data) return;
    const missing = data.cards.filter(isMissingLastFloor);
    if (missing.length === 0) return;
    const now = Date.now();
    // 下一趟补楼或停滞文案到点时醒一次，不靠轮询数据变化。
    let nextWake = Infinity;
    for (const c of missing) {
      const state = missingFloorTriedRef.current.get(missingFloorKey(c));
      if (state) nextWake = Math.min(nextWake, state.last + MISSING_FLOOR_INTERVAL_MS);
    }
    const timer =
      nextWake !== Infinity && nextWake > now
        ? setTimeout(() => setMissingTick((t) => t + 1), nextWake - now + 50)
        : undefined;
    if (!liveSyncing && !quickSync.isPending && !quickForceSync.isPending) {
      const fresh = missing.filter((c) => {
        const state = missingFloorTriedRef.current.get(missingFloorKey(c));
        if (!state) return true;
        return (
          state.attempts < MISSING_FLOOR_MAX_ATTEMPTS &&
          now - state.last >= MISSING_FLOOR_INTERVAL_MS
        );
      });
      if (fresh.length) {
        for (const c of fresh) {
          const key = missingFloorKey(c);
          const state = missingFloorTriedRef.current.get(key);
          missingFloorTriedRef.current.set(key, {
            attempts: (state?.attempts ?? 0) + 1,
            last: now,
          });
        }
        lastQuickRef.current = now;
        quickForceMutate();
      }
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [tab, openThread, data, missingTick, liveSyncing, quickSync.isPending, quickForceSync.isPending, quickForceMutate]);
  // 引用稳定，巡帖提示翻转/下拉手势重渲 App 时列表 memo 拦得住。
  // 只挂缺楼清单本身：巡帖落地 data 换新对象、缺楼没变时集合
  // 引用不变，列表不跟着重画。
  const missingFloorListKey =
    tab === "latest" && data
      ? data.cards.filter(isMissingLastFloor).map(missingFloorKey).join(",")
      : "";
  const missingStalledKeys = useMemo(
    () =>
      new Set(
        missingFloorListKey
          ? missingFloorListKey.split(",").filter((key) => {
              const state = missingFloorTriedRef.current.get(key);
              return (
                // 页面巡帖禁掉期间不自动补拉，文案照实说下拉同步、
                // 稍后再下拉看，不假装Muse正在拉。
                !PAGE_PATROL_ENABLED ||
                (state !== undefined &&
                  state.attempts >= MISSING_FLOOR_MAX_ATTEMPTS &&
                  Date.now() - state.last >= MISSING_FLOOR_INTERVAL_MS)
              );
            })
          : [],
      ),
    // missingTick 到点重算停滞文案。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [missingFloorListKey, missingTick],
  );
  const switchSource = (next: string) => {
    if (next === sourceFilter) return;
    setSourceFilter(next);
    allowFeedApply();
    feedAnchorRef.current[tab] = undefined;
    saveFeedAnchors(feedAnchorRef.current);
    queryClient.invalidateQueries({ queryKey: ["feed", tab, next] });
    scrollContainer(document.querySelector("main")).scrollTop = 0;
  };
  const switchTab = (next: Tab) => {
    setTab(next);
    // 重新进入页签才刷新重排（正式分与巡帖新顺序这时生效，
    // 仓库 105d248）；点当前页签也算明确刷新。
    allowFeedApply(next);
    if (next === "latest") missingFloorTriedRef.current.clear();
    queryClient.invalidateQueries({ queryKey: ["feed", next] });
    if (next === "latest") triggerQuickSync(next);
  };
  // Muse产出的结构化界面命令（仓库 b35289b），讨论串轮询到执行。
  const executeUiAction = (action: UiAction) => {
    if (action.type === "jump_floor") {
      // 跳到某帖某楼（仓库 19ccfda）：不在那帖就打开并落到该楼高亮；
      // 已在当前帖的由 ThreadView 自己收起聊天跳楼，不到这里。
      if (action.threadId && action.threadId !== openThread) {
        saveFeedPositionFromView();
        setTargetPost(action.floor);
        setTargetBottom(false);
        setOpenChat(false);
        applyThreadSeed(action.threadId);
        setOpenThread(action.threadId);
      }
    } else if (action.type === "open_thread") {
      saveFeedPositionFromView();
      setTargetPost(null);
      setTargetBottom(false);
      setOpenChat(false);
      if (action.seed && action.seed.bbsId === action.threadId) {
        setThreadSeed(action.seed);
        durableSet(THREAD_SEED_KEY, JSON.stringify(action.seed));
      } else {
        applyThreadSeed(action.threadId);
      }
      setOpenThread(action.threadId);
    } else if (action.type === "switch_tab" || action.type === "back_to_feed") {
      // 聊天里明说切页签/回信息流是主动导航，不按点进帖子那张卡
      // 对齐；落点走该页签自己记的锚点（没去过从头看）。刚读完
      // 那帖的已读同样本地先行，角标不在切过去后延迟消失闪一下。
      markOpenedThreadReadLocally(openThread);
      feedPositionRef.current = null;
      durableSet(IN_THREAD_KEY, null);
      setTargetPost(null);
      setTargetBottom(false);
      setOpenChat(false);
      setOpenThread(null);
      switchTab(action.type === "back_to_feed" ? "foryou" : action.tab);
    } else if (action.type === "favorite") {
      void api
        .toggleFavorite({
          bbsId: action.threadId,
          floor: action.floor ?? 0,
          favorited: true,
        })
        .then(() => {
          allowFeedApply();
          invalidateFeed();
          queryClient.invalidateQueries({ queryKey: ["thread", action.threadId] });
        })
        .catch(() => {});
    } else if (action.type === "dismiss") {
      void api
        .dismissThread({ bbsId: action.threadId, dismissed: true })
        .then(() => {
          allowFeedApply();
          invalidateFeed();
          queryClient.invalidateQueries({ queryKey: ["thread", action.threadId] });
        })
        .catch(() => {});
    } else if (action.type === "open_annotation") {
      // 直达评注：同帖的由 ThreadView 自己收起聊天落评注，不到
      // 这里；跨帖/随处聊进来，评注 id 与锚点楼齐了直接进帖落
      // 那条评注，缺哪样先按帖解析（最新一条评注的 id 与锚点
      // 楼在卡片字段里，指定 id 的在讨论串里找它挂的楼）；这帖
      // 还没评注就进帖看帖子头，不给假落点。
      const threadId = action.threadId ?? openThread;
      if (threadId && threadId !== openThread) {
        const open = (annotationId: number | null, floor: number | null) => {
          saveFeedPositionFromView();
          setTargetPost(floor);
          setTargetAnnotation(annotationId);
          setTargetBottom(false);
          setOpenChat(false);
          applyThreadSeed(threadId);
          setOpenThread(threadId);
        };
        if (action.annotationId && action.floor) {
          open(action.annotationId, action.floor);
        } else {
          void api
            .getThread({ bbsId: threadId })
            .then((thread) => {
              if (action.annotationId) {
                const row = thread.discussion.find(
                  (m) => m.id === action.annotationId && m.kind === "annotation",
                );
                open(
                  action.annotationId,
                  action.floor ?? row?.annotationFloor ?? thread.card?.annotationFloor ?? null,
                );
              } else if (thread.card?.annotationId) {
                open(
                  thread.card.annotationId,
                  action.floor ?? thread.card.annotationFloor,
                );
              } else {
                open(null, action.floor ?? null);
              }
            })
            .catch(() => open(action.annotationId ?? null, action.floor ?? null));
        }
      }
    } else if (action.type === "open_profile") {
      // 用户画像/共识面板是顶层浮层，帖子页/信息流都开得出来；
      // 聊天面板留着在下面，关掉面板接着聊。
      setProfileOpen(true);
    } else if (action.type === "switch_source") {
      // 切来源筛选（source 已是服务端解析好的规范 id，空串=
      // 全部）：在帖子里先回信息流再切，页签不动。
      if (openThread !== null) {
        markOpenedThreadReadLocally(openThread);
        feedPositionRef.current = null;
        durableSet(IN_THREAD_KEY, null);
        setTargetPost(null);
        setTargetAnnotation(null);
        setTargetBottom(false);
        setOpenChat(false);
        setOpenThread(null);
      }
      switchSource(action.source);
    } else if (action.type === "scroll_feed") {
      // 信息流滚到那帖的卡：先回信息流（不对齐进帖前那一屏，
      // 落点就是那张卡），数据落地后 pendingScrollFeed 效应滚。
      if (openThread !== null) {
        markOpenedThreadReadLocally(openThread);
        feedPositionRef.current = null;
        durableSet(IN_THREAD_KEY, null);
        setTargetPost(null);
        setTargetAnnotation(null);
        setTargetBottom(false);
        setOpenChat(false);
        setOpenThread(null);
        allowFeedApply();
        invalidateFeed();
      }
      setPendingScrollFeed({ threadId: action.threadId, stage: 0 });
    } else if (action.type === "translate_floor") {
      // 译某楼：同帖的由 ThreadView 自己译并跳楼，不到这里；
      // 跨帖先派翻译（不等译完）再进帖落那楼，译好失效本帖
      // 原地换上，翻译中楼上摆「正在翻译中」。
      const threadId = action.threadId ?? openThread;
      if (threadId && threadId !== openThread) {
        void api
          .translateFloor({ bbsId: threadId, floor: action.floor })
          .then((result) => {
            queryClient.invalidateQueries({ queryKey: ["thread", threadId] });
            if (!result.translated)
              setNotice(t("那一楼没译成，楼上的「翻译」可以再点一次。"));
          })
          .catch(() =>
            setNotice(t("那一楼没译成，楼上的「翻译」可以再点一次。")),
          );
        saveFeedPositionFromView();
        setTargetPost(action.floor);
        setTargetAnnotation(null);
        setTargetBottom(false);
        setOpenChat(false);
        applyThreadSeed(threadId);
        setOpenThread(threadId);
      }
    } else if (action.type === "withdraw_consensus") {
      // 撤销服务端已执行（仓库 2845dab）：共识失效已由讨论所在
      // 组件推过（帖内/随处聊都推），这里不再重复失效同一面，
      // 免得显示之后又重取一遍。
    } else if (
      action.type === "draft_reply" ||
      action.type === "draft_new_post" ||
      action.type === "discard_draft"
    ) {
      // 拟稿/作废服务端已执行（仓库 56c52cd），这里只刷新草稿
      // 落的那串把卡带出来（随处聊拟的回复草稿落在目标帖）。
      const target =
        action.type === "draft_new_post" ? 0 : (action.threadId ?? openThread ?? 0);
      queryClient.invalidateQueries({ queryKey: ["thread", target] });
      // 信息流聊过数不带：停留卡片冻结，回列表整表生效时跟上
      // （同服务端讨论/草稿类失效口径）。
    } else if (
      action.type === "set_scoring_standard" ||
      action.type === "update_profile"
    ) {
      // 评分标准/画像服务端已改（2026-12-29 配置类补齐）：只
      // 刷画像查询，面板开着原地跟上；信息流存量分不重评、不
      // 整表生效，下一趟评分/巡帖自然用新口径（同面板亲手改）。
      queryClient.invalidateQueries({ queryKey: ["profile"] });
    } else if (
      action.type === "add_source" ||
      action.type === "toggle_source" ||
      action.type === "delete_source"
    ) {
      // 来源增删停启是他开口的明确动作：来源清单与信息流整表
      // 生效（同面板 onFeedChanged），新条目摆上桌、停用/删掉
      // 的撤下。筛选正指着被停用/删掉的那份时回「全部」，
      // 不留一张空列表没处点回来。
      queryClient.invalidateQueries({ queryKey: ["sources"] });
      if (
        action.type !== "add_source" &&
        sourceFilter === action.source &&
        (action.type === "delete_source" || action.enabled === false)
      ) {
        setSourceFilter("");
      }
      if (action.type === "delete_source" && action.currentThreadDeleted) {
        // 正读的文章随来源一起删了：回信息流，不留在空页。
        feedPositionRef.current = null;
        durableSet(IN_THREAD_KEY, null);
        setTargetPost(null);
        setTargetAnnotation(null);
        setTargetBottom(false);
        setOpenChat(false);
        setOpenThread(null);
      }
      allowFeedApply();
      invalidateFeed();
    } else if (action.type === "set_language") {
      // 服务端已存语言（同 changeLanguage 口径，只是不再调
      // setUiLanguage）：本地先行换语言，信息流整表按新语言
      // 生效，五面定向失效，不留全局失效。
      setUiLang(action.language);
      setLang(action.language);
      allowFeedApply();
      for (const queryKey of [["feed"], ["thread"], ["profile"], ["consensus"], ["sources"]]) {
        queryClient.invalidateQueries({ queryKey });
      }
    } else if (action.type === "expire_consensus") {
      // 过期/恢复服务端已执行：刷共识面板与那帖的共识块按钮
      // 状态（过期后按钮恢复可存、恢复后变已存）。
      queryClient.invalidateQueries({ queryKey: ["consensus"] });
      if (action.threadId !== undefined) {
        queryClient.invalidateQueries({ queryKey: ["thread", action.threadId] });
      }
    }
  };
  // 稳定引用转一手：巡帖落地提示翻转重渲 App 时，随处聊面板
  // memo 拦得住，不跟着整块重画。
  const executeUiActionRef = useRef(executeUiAction);
  executeUiActionRef.current = executeUiAction;
  const executeUiActionStable = useCallback(
    (action: UiAction) => executeUiActionRef.current(action),
    [],
  );
  // 随处聊回调恒定引用：内联箭头每趟 App 重渲都换新，FeedChat 的
  // memo 被击穿，信息流一动随处聊整块陪跑。
  const feedChatOpenThread = useCallback(
    (bbsId: number, seed?: ThreadSeed) => openThreadFromFeed(bbsId, { seed }),
    [openThreadFromFeed],
  );
  // 信息流侧帖子引用标记（卡片评注/理由里 [[帖…]]）的落点：
  // 转成同一套界面命令执行，引用恒定不击穿卡片 memo。
  const openThreadRefFromFeed = useCallback(
    (ref: ThreadRef) => executeUiActionRef.current(threadRefAction(ref)),
    [],
  );
  // scroll_feed 落地：卡在当前列表里就滚过去高亮几秒，锚点记
  // 成这张卡（回列表对齐/重排保位都认它，不拽回旧位置）；不在
  // 就放宽页签/来源再找，还不在多拿一页，再没有照实提示。
  useEffect(() => {
    if (!pendingScrollFeed || openThread !== null || !data) return;
    const el = document.querySelector<HTMLElement>(
      `[data-thread-id="${pendingScrollFeed.threadId}"]`,
    );
    if (el) {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      el.classList.add("feed-card-flash");
      setTimeout(() => el.classList.remove("feed-card-flash"), 2600);
      feedPositionRef.current = {
        scrollTop: scrollContainer(document.querySelector("main")).scrollTop,
        anchorId: el.dataset.threadAnchor ?? "",
        anchorTop: el.getBoundingClientRect().top,
      };
      setPendingScrollFeed(null);
      return;
    }
    if (
      pendingScrollFeed.stage === 0 &&
      (sourceFilter !== "" || tab === "notifications" || tab === "mine")
    ) {
      setPendingScrollFeed({ ...pendingScrollFeed, stage: 1 });
      if (tab === "notifications" || tab === "mine") switchTab("foryou");
      if (sourceFilter !== "") switchSource("");
      return;
    }
    if (pendingScrollFeed.stage < 2 && data.hasMore) {
      setPendingScrollFeed({ ...pendingScrollFeed, stage: 2 });
      loadMoreFeed();
      return;
    }
    setNotice(t("这帖不在当前信息流里。"));
    setPendingScrollFeed(null);
    // switchTab/switchSource/loadMoreFeed 每趟重建，靠 stage 前进
    // 防重复，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingScrollFeed, openThread, data, tab, sourceFilter]);
  // 下拉刷新：列表顶上竖直拉满 PULL_REFRESH_THRESHOLD 松手，
  // 才走 quick 同步。pullDyRef 是手势的真值（松手那一刻读它，
  // 不读可能还没渲染完的 state），state 只喂提示的进度。
  const pullStart = useRef<{ x: number; y: number } | null>(null);
  const pullDyRef = useRef(0);
  const [pullDy, setPullDy] = useState(0);
  const resetPull = () => {
    pullStart.current = null;
    pullDyRef.current = 0;
    setPullDy(0);
  };

  const dismiss = useMutation({

    ...STAY_PUT_MUTATION,
    mutationFn: (card: Card) => api.dismissThread({ bbsId: card.bbsId, dismissed: true }),
    onSuccess: (_result, card) => {
      setLastDismissed(card);
      allowFeedApply();
      invalidateFeed();
      queryClient.invalidateQueries({ queryKey: ["thread", card.bbsId] });
    },
    onError: () => setNotice(t("没拿掉，再试一次。")),
  });
  const undismiss = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (bbsId: number) => api.dismissThread({ bbsId, dismissed: false }),
    onSuccess: (_result, bbsId) => {
      setLastDismissed(null);
      allowFeedApply();
      invalidateFeed();
      queryClient.invalidateQueries({ queryKey: ["thread", bbsId] });
    },
    onError: () => setNotice(t("没恢复，再试一次。")),
  });
  const favorite = useMutation({
    ...STAY_PUT_MUTATION,
    // 收藏记楼号：卡片显示几楼就收几楼（主帖/整帖记 0），只动这一条。
    mutationFn: ({ card, floor }: { card: Card; floor: number }) =>
      api.toggleFavorite({ bbsId: card.bbsId, floor }),
    onSuccess: (result, { card }) => {
      // 在收藏页签里取消收藏，卡片立刻消失，给一条撤销免得手滑找不回。
      if (!result.favorited && tab === "favorites") setLastUnfavorited(card);
      else setLastUnfavorited(null);
      // 只在成功时开整表生效窗：失败也开窗的话，后台巡帖在窗内
      // 落地会借窗整表重排，收藏没存上、列表先刷了。
      allowFeedApply();
      invalidateFeed();
      queryClient.invalidateQueries({ queryKey: ["thread", card.bbsId] });
    },
    onError: () => setNotice(t("收藏没存上，再试一次。")),
  });
  const refavorite = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: ({ bbsId, floor }: { bbsId: number; floor: number }) =>
      api.toggleFavorite({ bbsId, floor, favorited: true }),
    onSuccess: (_result, { bbsId }) => {
      setLastUnfavorited(null);
      allowFeedApply();
      invalidateFeed();
      queryClient.invalidateQueries({ queryKey: ["thread", bbsId] });
    },
    onError: () => setNotice(t("没恢复，再试一次。")),
  });

  // 列表回调保持稳定引用，卡片 memo 才拦得住无关重渲：巡帖进度
  // 翻转只改巡帖提示与转圈，列表原地不动。
  const dismissCard = useCallback((card: Card) => dismiss.mutate(card), [dismiss.mutate]);
  const favoriteCard = useCallback(
    (card: Card, floor: number) => favorite.mutate({ card, floor }),
    [favorite.mutate],
  );
  const refreshPatrolNow = useCallback(() => {
    if (!PAGE_PATROL_ENABLED) return;
    beginManualPatrol(liveLastPatrolAt);
    refresh.mutate();
  }, [refresh.mutate, beginManualPatrol, liveLastPatrolAt]);

  // 点下刷新立刻显示巡帖中，不等派发回来才转圈。
  const syncing = liveSyncing || refresh.isPending || quickSync.isPending;

  // 帖子页回调稳定引用 + memo：信息流在背后轮询/巡帖落地重渲
  // App 时，正在读的帖子页整棵不跟着重渲，数据落地只动内容区。
  const onTargetConsumed = useCallback(() => {
    setTargetPost(null);
    setTargetAnnotation(null);
    setTargetBottom(false);
  }, []);
  const onThreadBack = useCallback(() => {
    // 主动返回：清掉「正在这帖里」的记号，下次进来是新打开。
    // 已读本地先行 + 生效窗/失效在点返回这一刻开好，返回帧就画
    // 角标摘掉、置顶卡归组后的样子（见 markThreadReadInFeed），
    // 重取只对账，不延迟整页闪一下。
    markOpenedThreadReadLocally(openThread);
    allowFeedApply();
    queryClient.invalidateQueries({ queryKey: ["feed", tab] });
    durableSet(IN_THREAD_KEY, null);
    setTargetPost(null);
    setTargetBottom(false);
    setOpenChat(false);
    setOpenThread(null);
  }, [markOpenedThreadReadLocally, openThread, allowFeedApply, queryClient, tab]);

  return (
    <div
      className="min-h-screen bg-[var(--bg)] text-[var(--text)]"
      onTouchStart={(e) => {
        // 真正滚动的是外层根容器，window.scrollY 恒为 0：以前拿它
        // 判「在列表顶」，在深处往下拖（往回翻）也误触发下拉刷新，
        // 列表当场重排。改判滚动容器本身，只有真在顶上才算下拉。
        // 只认列表区（main）里单指起手：页眉、随处聊面板、画像
        // 面板里的拖动不算下拉，免得在别处划一下把列表刷了。
        const touch = e.touches[0];
        const target = e.target instanceof Element ? e.target : null;
        pullStart.current =
          openThread === null &&
          e.touches.length === 1 &&
          touch &&
          target?.closest("main") &&
          scrollContainer(document.querySelector("main")).scrollTop <= 0
            ? { x: touch.clientX, y: touch.clientY }
            : null;
        pullDyRef.current = 0;
        if (pullDy !== 0) setPullDy(0);
      }}
      onTouchMove={(e) => {
        const start = pullStart.current;
        if (!start) return;
        const touch = e.touches[0];
        // 第二根手指落下、上推滚进列表（滚动量离开顶部）、斜着
        // 划（横移占大头）：这趟手势作废，拖回来也不算下拉——
        // 回顶的余势最容易误触发整表重排。
        if (
          e.touches.length !== 1 ||
          !touch ||
          scrollContainer(document.querySelector("main")).scrollTop > 2
        ) {
          resetPull();
          return;
        }
        const dy = touch.clientY - start.y;
        const dx = Math.abs(touch.clientX - start.x);
        if (dy < -12 || (dy > 24 && dx > dy * 0.6)) {
          resetPull();
          return;
        }
        pullDyRef.current = dy > 0 ? dy : 0;
        // 进度按 10px 一档喂提示：手势里每帧 setState 会让整个
        // App 跟着重渲，列表虽有 memo 拦着，页眉巡帖提示不该陪跑。
        // 向下取档：提示说「松手同步」的那一刻，真值必须已拉满。
        const bucket = Math.min(
          Math.floor(pullDyRef.current / 10) * 10,
          PULL_REFRESH_THRESHOLD,
        );
        if (bucket !== pullDy) setPullDy(bucket);
      }}
      onTouchEnd={() => {
        if (pullDyRef.current >= PULL_REFRESH_THRESHOLD) {
          // 拉满了才算他亲手要刷新，解耦两步同时走：先读本地库
          // 把已同步的新帖摆出来（整表生效），同时后台派一趟
          // quick 同步，落地不推页面、下次下拉带出来。页面巡帖
          // 恢复时走旧路（等它回来整表生效）。最后一楼没拉回来
          // 的重新计趟数。没拉满松手什么都不做，列表原地不动。
          allowFeedApply();
          missingFloorTriedRef.current.clear();
          invalidateFeed();
          if (PAGE_PATROL_ENABLED) triggerQuickSync();
          else triggerBackgroundPatrol();
        }
        resetPull();
      }}
      onTouchCancel={resetPull}
    >
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {/* 首帧门控（见 firstFramePending）：落地前只露同色底，
          页眉/来源条/卡片/悬浮钮一帧画全，不分三波重画。 */}
      {!firstFramePending && (
      <>
      {/* 不按语言 key 整树重挂：换语言 setLang 已触发重渲换文案，
          key 重挂会把帖子页/列表连滚动与本地状态一起推倒重画。 */}
      <div className="mx-auto w-full max-w-2xl">
        {openThread !== null ? (
          <ThreadView
            key={openThread}
            bbsId={openThread}
            seed={threadSeed?.bbsId === openThread ? threadSeed : null}
            targetPost={targetPost}
            targetAnnotation={targetAnnotation}
            targetBottom={targetBottom}
            openChat={openChat}
            mainFrozen={mainFrozen}
            lang={lang}
            onTargetConsumed={onTargetConsumed}
            onBack={onThreadBack}
            onUiAction={executeUiActionStable}
            onChatOpenChange={setThreadChatOpen}
          />
        ) : (
          <>
            <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)] pt-safe">
              <div className="flex items-center gap-1 px-3 pt-2">
                <nav aria-label={t("页签")} className="flex flex-1 items-center">
                  {TABS.map((tabDef) => (
                    <button
                      key={tabDef.key}
                      type="button"
                      onPointerDown={() => {
                        if (tabDef.key !== tab) prefetchTabFeed(tabDef.key);
                      }}
                      onClick={() => switchTab(tabDef.key)}
                      aria-pressed={tab === tabDef.key}
                      className={`relative flex-1 px-2 py-2.5 text-[15px] ${
                        tab === tabDef.key
                          ? "font-semibold text-[var(--text)]"
                          : "text-[var(--dim)]"
                      }`}
                    >
                      <span className="relative">
                        {t(tabDef.label)}
                        {/* 未读角标锚在标签字右上角（五页签后按页签
                            宽度百分比定位会压住「知」字）；认冻结快
                            照，不认刚重取回来的 feed.data：后台巡帖
                            落库后任何一处失效带回新未读数，角标都不
                            许在停留时自己冒出来，切页签/下拉/返回整
                            表生效时一起跟上（同 mergeFeedSnapshot 冻
                            结口径）。生效那一帧由渲染推导同帧画上、
                            目标页签提前预取、进帖已读返回帧本地先
                            行，角标出现/消失不再骑延迟落地的整表换
                            上闪一下。 */}
                        {tabDef.key === "notifications" && (data?.unreadNotifications ?? liveUnread) > 0 && (
                          <span className="absolute -right-6 -top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--brick)] px-1 text-[10px] font-semibold text-white">
                            {data?.unreadNotifications ?? liveUnread}
                          </span>
                        )}
                      </span>
                      {tab === tabDef.key && (
                        <span className="absolute -bottom-px left-1/2 h-[3px] w-7 -translate-x-1/2 rounded-full bg-[var(--gold)]" />
                      )}
                    </button>
                  ))}
                </nav>
                {/* 页面巡帖禁掉期间页眉不摆巡帖钮（见 PAGE_PATROL_ENABLED）。 */}
                {PAGE_PATROL_ENABLED && (
                  <button
                    type="button"
                    aria-label={t("让{muse}巡一圈帖")}
                    onClick={refreshPatrolNow}
                    disabled={refresh.isPending || syncing}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)] disabled:opacity-50"
                  >
                    <span className={syncing ? "animate-spin" : ""}>
                      <Icon d={ICONS.refresh} />
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t("{muse}眼中的我们")}
                  onClick={() => setProfileOpen(true)}
                  className="flex h-10 w-10 items-center justify-center rounded-full"
                >
                  <Avatar name={deployment.museName} seed="muse" size={30} />
                </button>
              </div>
              {/* 来源条：全部混排是同桌看各种报刊的样子，点某
                  一份只看那份。停用的不在条上（面板里启用）。 */}
              {data && data.sources.filter((src) => src.enabled).length > 1 && (
                <nav
                  aria-label={t("来源")}
                  className="flex flex-wrap gap-2 px-3 pb-2 pt-1"
                >
                  {[{ id: "", name: t("全部") }, ...data.sources.filter((src) => src.enabled)].map(
                    (src) => (
                      <button
                        key={src.id || "all"}
                        type="button"
                        aria-pressed={sourceFilter === src.id}
                        aria-label={src.id ? tf("只看{name}", { name: src.name }) : t("全部来源混排")}
                        onClick={() => switchSource(src.id)}
                        className={`shrink-0 rounded-full border px-3.5 py-1 text-[13px] ${
                          sourceFilter === src.id
                            ? "border-[var(--gold)] font-medium text-[var(--gold)]"
                            : "border-[var(--border)] text-[var(--dim)]"
                        }`}
                      >
                        {src.name}
                      </button>
                    ),
                  )}
                </nav>
              )}
              <PatrolStatusPill
                syncing={syncing}
                quickPending={quickSync.isPending}
                notice={patrolNotice}
              />
            </header>

            {notice && (
              <p role="status" className="px-4 pt-3 text-sm text-[var(--dim)]">
                {notice}
              </p>
            )}
            {lastDismissed && (
              <div className="mx-4 mt-3 flex items-center justify-between rounded-[var(--radius)] bg-[var(--surface-2)] px-4 py-2.5 text-sm">
                <span className="text-[var(--dim)]">{tf("「{title}」拿掉了，{muse}会少推这类。", { title: lastDismissed.title })}</span>
                <button
                  type="button"
                  className="shrink-0 px-2 font-medium text-[var(--gold)]"
                  onClick={() => undismiss.mutate(lastDismissed.bbsId)}
                >
                  {t("撤销")}
                </button>
              </div>
            )}
            {lastUnfavorited && tab === "favorites" && (
              <div className="mx-4 mt-3 flex items-center justify-between rounded-[var(--radius)] bg-[var(--surface-2)] px-4 py-2.5 text-sm">
                <span className="text-[var(--dim)]">
                  {tf("{label}从收藏里拿掉了。", {
                    label:
                      `「${lastUnfavorited.title}」` +
                      (lastUnfavorited.favoriteEntryFloor
                        ? tf("#{n} 楼", {
                            n: lastUnfavorited.favoriteEntryFloor,
                          })
                        : t("整帖")),
                  })}
                </span>
                <button
                  type="button"
                  className="shrink-0 px-2 font-medium text-[var(--gold)]"
                  onClick={() =>
                    refavorite.mutate({
                      bbsId: lastUnfavorited.bbsId,
                      floor: lastUnfavorited.favoriteEntryFloor ?? 0,
                    })
                  }
                >
                  {t("撤销")}
                </button>
              </div>
            )}

            {/* 下拉提示悬浮在列表上，不占布局高度：以前它一出现
                就把整列卡片往下推一截，下拉手势里列表跟着跳。
                拉过一截才露面，进度条走满、字变金色才是拉够了；
                没走满松手不刷新，免得回顶余势误触整表重排。 */}
            <div aria-hidden className="relative h-0">
              {pullDy >= PULL_HINT_AT && (
                <div className="absolute inset-x-0 top-2 z-10 flex justify-center">
                  <div className="w-44 rounded-2xl bg-[var(--surface)] px-3 py-1.5 text-center shadow-[0_2px_10px_rgba(16,22,35,0.18)]">
                    <p
                      className={`text-xs ${
                        pullDy >= PULL_REFRESH_THRESHOLD
                          ? "font-medium text-[var(--gold)]"
                          : "text-[var(--dim)]"
                      }`}
                    >
                      {pullDy >= PULL_REFRESH_THRESHOLD
                        ? PAGE_PATROL_ENABLED
                          ? t("松手同步新帖")
                          : t("松手看新帖")
                        : PAGE_PATROL_ENABLED
                          ? t("继续下拉同步新帖")
                          : t("继续下拉看新帖")}
                    </p>
                    <div className="mx-auto mt-1 h-[3px] w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                      <div
                        className="h-full rounded-full bg-[var(--gold)] transition-[width] duration-75"
                        style={{
                          width: `${Math.min(100, (pullDy / PULL_REFRESH_THRESHOLD) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
            <main className="pb-safe">
              {feed.isPending && !data && <p className="px-4 py-10 text-center text-sm text-[var(--dim)]">{t("翻帖子中…")}</p>}
              {feed.error && !data && (
                <div className="px-4 py-10 text-center">
                  <p className="text-sm text-[var(--dim)]">{t("没翻开，再试一次。")}</p>
                  <button
                    type="button"
                    className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--on-accent)]"
                    onClick={() => feed.refetch()}
                  >
                    {t("重试")}
                  </button>
                </div>
              )}
              {data && (tab === "foryou" || tab === "latest" || tab === "favorites") && (
                <FeedList
                  cards={data.cards}
                  missingStalledKeys={missingStalledKeys}
                  tab={tab}
                  // 空状态文案也认冻结快照，不认刚重取回来的
                  // lastPatrolAt：后台巡帖落地不许在停留时把
                  // 「还没巡过帖」自己翻成「这一栏暂时空着」，
                  // 同未读角标/来源条冻结口径。
                  hasPatrolled={data.lastPatrolAt !== null}
                  // syncing 只影响空状态文案：有卡片时恒传 false，
                  // 巡帖开始/结束翻转不重渲整张列表。
                  syncing={data.cards.length === 0 && syncing}
                  onOpen={openThreadFromFeed}
                  onOpenThreadRef={openThreadRefFromFeed}
                  onDismiss={dismissCard}
                  onFavorite={favoriteCard}
                  onCardTranslate={onCardTranslate}
                  onCardTranslated={invalidateFeed}
                  onRefresh={PAGE_PATROL_ENABLED ? refreshPatrolNow : null}
                />
              )}
              {data && tab === "notifications" && <NotificationsList notifications={data.notifications} sourceFilter={sourceFilter} onOpen={openThreadFromFeed} />}
              {data && tab === "mine" && <MyPostsList myPosts={data.myPosts} sourceFilter={sourceFilter} onOpen={openThreadFromFeed} />}
              {/* 加载更多（各页签同一口径）：服务端 hasMore 说这
                  一页签 limit 之外还有没显示的才摆按钮，点一次
                  多拿一页接在后面；没更多就不摆，不留假按钮。
                  limit 到顶（200）同样收起。 */}
              {data?.hasMore &&
                (feedLimits[feedLimitKey(tab, sourceFilter)] ?? FEED_PAGE_SIZE) <
                  FEED_LIMIT_MAX && (
                  <div className="flex justify-center px-4 py-6">
                    <button
                      type="button"
                      disabled={loadMorePending}
                      onClick={loadMoreFeed}
                      className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-6 py-2.5 text-sm font-medium text-[var(--text)] disabled:opacity-50"
                    >
                      {loadMorePending ? t("加载中…") : t("加载更多")}
                    </button>
                  </div>
                )}
              {/* 给右下角悬浮头像钮留净空，最后一张卡也能滚到它上面看完。 */}
              <div aria-hidden className="h-24" />
            </main>
            <FeedChat
              tabLabel={TABS.find((t) => t.key === tab)?.label ?? tab}
              sourceLabel={
                sourceFilter
                  ? (data?.sources.find((src) => src.id === sourceFilter)?.name ??
                    sourceFilter)
                  : "全部"
              }
              onUiAction={executeUiActionStable}
              onOpenThread={feedChatOpenThread}
              onOpenChange={setFeedChatOpen}
            />
          </>
        )}
      </div>
      </>
      )}
      {profileOpen && (
        <ProfilePanel
          lang={lang}
          onLanguage={changeLanguage}
          onManualPatrol={() => beginManualPatrol(liveLastPatrolAt)}
          // 面板里亲手改来源/同步近况是明确动作：背后信息流整表
          // 生效（新来源条目摆上桌），不走停留冻结等切页签。
          onFeedChanged={() => {
            allowFeedApply();
            invalidateFeed();
          }}
          onClose={() => setProfileOpen(false)}
          onOpenThread={(bbsId) => {
            setProfileOpen(false);
            openThreadFromFeed(bbsId);
          }}
        />
      )}
    </div>
  );
}

// 列表 memo：轮询内容没变（引用相等）整表不重渲；巡帖进度翻转
// 时只有空状态文案跟着变，已有卡片各自 memo 原地不动。
const FeedList = memo(function FeedList({
  cards,
  missingStalledKeys,
  tab,
  hasPatrolled,
  syncing,
  onOpen,
  onOpenThreadRef,
  onDismiss,
  onFavorite,
  onCardTranslate,
  onCardTranslated,
  onRefresh,
}: {
  cards: Card[];
  missingStalledKeys: Set<string>;
  tab: Tab;
  hasPatrolled: boolean;
  syncing: boolean;
  onOpen: (
    bbsId: number,
    opts?: {
      targetPost?: number;
      targetAnnotation?: number;
      targetBottom?: boolean;
      openChat?: boolean;
      anchorKey?: string;
    },
  ) => void;
  // 卡片评注/理由里帖子引用标记 [[帖…]] 的落点（引用恒定）。
  onOpenThreadRef: (ref: ThreadRef) => void;
  onDismiss: (card: Card) => void;
  onFavorite: (card: Card, floor: number) => void;
  onCardTranslate: (bbsId: number) => void;
  onCardTranslated: () => void;
  // 页面巡帖禁掉期间为 null：空状态不摆巡帖钮、不说让她去转一圈。
  onRefresh: (() => void) | null;
}) {
  useMountLog("feed_list", 0);
  if (cards.length === 0) {
    if (tab === "favorites") {
      return (
        <div className="px-6 py-16 text-center">
          <div className="flex justify-center text-[var(--dim)]">
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
              <path d={ICONS.bookmark} />
            </svg>
          </div>
          <p className="mt-4 font-serif text-lg">{t("还没收藏过帖子。")}</p>
          <p className="mt-1 text-sm text-[var(--dim)]">
            {t("看到想留着的，点卡片下面的书签，就收进这里——卡片显示哪一楼，收的就是哪一楼，之后有新楼也会排在前面。")}
          </p>
        </div>
      );
    }
    return (
      <div className="px-6 py-16 text-center">
        <div className="flex justify-center">
          <Avatar name={deployment.museName} seed="muse" size={56} />
        </div>
        <p className="mt-4 font-serif text-lg">
          {syncing ? t("{pronoun}巡帖去了。") : hasPatrolled ? t("这一栏暂时空着。") : t("{pronoun}还没巡过帖。")}
        </p>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {syncing
            ? t("回来就把挑好的帖子排在这里。")
            : onRefresh
              ? t("让{pronoun}去茶水间转一圈，按你们最近在做的事挑帖回来。")
              : t("{muse}每四小时巡一圈，下拉也能带回新帖，挑好的会排在这里。")}
        </p>
        {!syncing && onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="mt-5 rounded-full bg-[var(--accent)] px-6 py-2.5 text-sm font-medium text-[var(--on-accent)]"
          >
            {t("让{muse}巡一圈")}
          </button>
        )}
      </div>
    );
  }
  return (
    <ul>
      {cards.map((card) => (
        <li key={cardKey(card)} data-thread-anchor={`thread-${cardKey(card)}`} data-thread-id={card.bbsId} className="scroll-mt-32 border-b border-[var(--border)]">
          <ThreadCard
            card={card}
            missingStalled={missingStalledKeys.has(missingFloorKey(card))}
            latest={tab === "latest"}
            showReason={tab === "foryou"}
            showDismiss={tab !== "favorites"}
            onOpen={onOpen}
            onOpenThreadRef={onOpenThreadRef}
            onDismiss={onDismiss}
            onFavorite={onFavorite}
            onCardTranslate={onCardTranslate}
            onCardTranslated={onCardTranslated}
          />
        </li>
      ))}
    </ul>
  );
});

// 批注/理由/聊天里提到具体某楼带 #N 楼（生成端 prompts 同规矩），
// 显示时楼号是可点的跳楼钮：卡片上点进帖落那楼，帖子聊天里点
// 收起浮坞滚到那楼高亮。认 #N 楼 / 第N楼 / >>N / 裸 #N（裸的
// 只在知道总楼数且不超它时才认，免得把年份之类误认成楼）；
// 超出总楼数的当普通文本，不给假落点。没有跳楼回调（信息流
// 随处聊，楼号指哪帖说不清）就原样排字。
// 帖子引用标记 [[帖123|thread/123]] / [[帖123#21|thread/123#21]] /
// [[帖123评注|thread/123评注]] 同一套渲染（2026-12-28 他定，
// 同日晚改短形式）：她写标记、不手写 URL，帖名留在正文里说，
// 链接文字只作短引用 thread/123 行内排版，点开直达帖子/那楼/
// 最新评注。没有帖子回调的地方（楼层正文、折叠预览）标记只
// 剥成短引用排字，不把标记原文摆给人看。
const THREAD_REF = /\[\[帖(\d+)(?:#(\d+)|(评注))?(?:\|([^\]\n]{1,80}))?\]\]/g;
// 链接与前后正文同段连续排：标记被写在单独一行（前后带
// 换行/空行）时渲染前把换行收掉，链接接回句子里，标点
// 跟随（他 2026-12-28 真机反馈链接前后多了换行）。拉丁
// 词界处补一个空格，免得词粘在一起；只动标记紧挨着的
// 换行，正文其余分段不动。
function joinThreadRefBreaks(text: string): string {
  return text
    .replace(/([^\s])\s*\n\s*(\[\[帖[^\]\n]+\]\])/g, (_m, before: string, ref: string) =>
      /[A-Za-z0-9]/.test(before) ? `${before} ${ref}` : `${before}${ref}`,
    )
    .replace(/(\[\[帖[^\]\n]+\]\])\s*\n\s*([^\s])/g, (_m, ref: string, after: string) =>
      /[A-Za-z0-9]/.test(after) ? `${ref} ${after}` : `${ref}${after}`,
    );
}
const FLOOR_REF = /\[\[帖(\d+)(?:#(\d+)|(评注))?(?:\|([^\]\n]{1,80}))?\]\]|>>\s*(\d+)|#(\d+)\s*楼|第\s*(\d+)\s*楼|#(\d+)/g;
const QUOTE_REF = /\[\[帖(\d+)(?:#(\d+)|(评注))?(?:\|([^\]\n]{1,80}))?\]\]|>>\s*(\d+)/g;
// 总楼数变了（自己刚发出的那楼把楼数抬高一格）不等于每楼都要
// 重画：maxFloor 只决定正文里楼号引用点不点得动，只有引用恰好
// 跨过新旧楼数之间那段、点动与否翻面时才需要重渲。楼层与气泡
// 的 memo 比较认这个，不然发帖成功楼数一变，整列楼层与整串
// 气泡跟着重渲一遍，看着就是全页刷新。
function maxFloorChangeAffects(
  text: string,
  quoteOnly: boolean,
  prevMax: number | undefined,
  nextMax: number | undefined,
): boolean {
  if (prevMax === nextMax) return false;
  const lo = Math.min(prevMax ?? 0, nextMax ?? 0);
  const hi = Math.max(prevMax ?? 0, nextMax ?? 0);
  // 帖子标记里的 #楼号不认总楼数（点开跨帖直达），先剥掉再看
  // 本帖楼号引用有没有跨过新旧楼数之间那段。
  const plain = text.replace(THREAD_REF, "");
  const ref = quoteOnly ? />>\s*(\d+)/g : />>\s*(\d+)|#(\d+)\s*楼|第\s*(\d+)\s*楼|#(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = ref.exec(plain)) !== null) {
    const floor = Number(m[1] ?? m[2] ?? m[3] ?? m[4]);
    if (floor > lo && floor <= hi) return true;
  }
  return false;
}
function FloorRefText({
  text,
  maxFloor,
  onJumpFloor,
  onOpenThreadRef,
  quoteOnly = false,
  asText = false,
}: {
  text: string;
  maxFloor?: number;
  onJumpFloor?: (floor: number) => void;
  // 帖子引用标记 [[帖123…]] 的落点：聊天/评注/理由里给，点开
  // 直达帖子/那楼/最新评注；不给就只剥成显示文字。
  onOpenThreadRef?: (ref: ThreadRef) => void;
  // 正文里的 >>N 直接就是引用链接（仓库 17b17f7）：只认 >>N、
  // 原字样保留上色，不改写成 #N 楼，也不误认正文里的 #数字。
  quoteOnly?: boolean;
  // 折叠预览（line-clamp）里引用只上色不做按钮：被裁掉的那截
  // 里挂着点不到的按钮是假 affordance，展开后恢复可点。
  asText?: boolean;
}) {
  text = joinThreadRefBreaks(text);
  if (!onJumpFloor && !onOpenThreadRef && !text.includes("[[帖")) return <>{text}</>;
  const parts: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const ref = quoteOnly ? QUOTE_REF : FLOOR_REF;
  ref.lastIndex = 0;
  // 行内左对齐随文排：button 默认 inline-block 且文字居中，
  // 长帖名会自成一块、换行后居中、和前后正文断开（他
  // 2026-12-28 真机反馈链接对齐有问题）；inline 后像普通
  // 文字一样折行续排，后面的标点也跟得上。
  const linkClass =
    "inline rounded px-0.5 text-left align-baseline font-medium text-[var(--gold)] underline decoration-dotted underline-offset-2";
  while ((m = ref.exec(text)) !== null) {
    if (m[1] !== undefined) {
      // 帖子引用标记：链接文字一律短形式 thread/123（带楼
      // thread/123#21、评注 thread/123评注），由帖号派生、不认
      // 竖线后写了什么——长帖名当链接文字会整段折行、和前后
      // 正文断开（他 2026-12-28 真机反馈）。帖名留在正文里说；
      // 旧标记竖线后是长帖名的，帖名降为普通正文排在短链接
      // 前，不丢信息。没有回调或折叠预览里只上色排字。
      const threadId = Number(m[1]);
      const refFloor = m[2] !== undefined ? Number(m[2]) : undefined;
      const annotation = m[3] !== undefined;
      const label = annotation
        ? `thread/${threadId}评注`
        : refFloor
          ? `thread/${threadId}#${refFloor}`
          : `thread/${threadId}`;
      const rawLabel = m[4]?.trim();
      const titleText =
        rawLabel && rawLabel !== label
          ? rawLabel
              .replace(/\s*#\d+\s*楼$/, "")
              .replace(/的评注$/, "")
              .trim() || undefined
          : undefined;
      if (m.index > last) parts.push(text.slice(last, m.index));
      const link =
        asText || !onOpenThreadRef ? (
          <span className={`${linkClass} whitespace-nowrap`}>{label}</span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenThreadRef({
                threadId,
                ...(refFloor ? { floor: refFloor } : {}),
                ...(annotation ? { annotation: true } : {}),
              });
            }}
            aria-label={
              annotation
                ? tf("打开 {id} 帖的评注", { id: threadId })
                : refFloor
                  ? tf("打开 {id} 帖的第 {n} 楼", { id: threadId, n: refFloor })
                  : tf("打开 {id} 帖", { id: threadId })
            }
            className={`min-h-0 ${linkClass} whitespace-nowrap`}
          >
            {label}
          </button>
        );
      parts.push(
        <span key={`${m.index}-t${threadId}`}>
          {titleText ? `${titleText} ` : null}
          {link}
        </span>,
      );
      last = m.index + m[0].length;
      continue;
    }
    if (!onJumpFloor) continue;
    const bare = !quoteOnly && m[8] !== undefined;
    const floor = Number(m[5] ?? m[6] ?? m[7] ?? m[8]);
    const before = m.index > 0 ? text[m.index - 1] : "";
    const valid =
      floor >= 1 &&
      !(before && /[A-Za-z0-9]/.test(before)) &&
      (maxFloor === undefined ? !bare : floor <= maxFloor);
    if (!valid) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(
      asText ? (
        <span key={`${m.index}-${floor}`} className={linkClass}>
          {quoteOnly ? m[0] : tf("#{n} 楼", { n: floor })}
        </span>
      ) : (
        <button
          key={`${m.index}-${floor}`}
          type="button"
          onClick={(e) => {
            // 卡片正文整块可点进帖：引用链接只跳它指的那楼。
            e.stopPropagation();
            onJumpFloor(floor);
          }}
          aria-label={tf("跳到第 {n} 楼看", { n: floor })}
          className={`min-h-0 ${linkClass}`}
        >
          {quoteOnly ? m[0] : tf("#{n} 楼", { n: floor })}
        </button>
      ),
    );
    last = m.index + m[0].length;
  }
  if (!parts.length) return <>{text}</>;
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

// 翻译控件统一在帖子开头自成一行右对齐（仓库 17b17f7，他实况：
// 卡片操作行里挤得聊聊/原文竖排、楼层作者行里挤得名字时间折行，
// 两处位置还不统一）：卡片在标题下、楼层在作者行下，都在正文前，
// 同一组件同一位置，不挤任何一行。
// 口径（他 2026-12-28）：没译全整份停原文、只摆「翻译」钮，
// 后台/点译在译摆「正在翻译中…」且不可点；译全了才换成
// 译文/原文切换。半译不摆切换、不选中译文冒充。
function TranslateButton({
  translating,
  failed,
  floorLabel,
  onTranslate,
}: {
  translating: boolean;
  failed?: boolean;
  floorLabel?: string;
  onTranslate: () => void;
}) {
  return (
    <div className="mt-1.5 flex items-center justify-end gap-1">
      <span className="flex items-center gap-1">
        <button
          type="button"
          disabled={translating}
          aria-label={
            floorLabel
              ? `${translating ? t("正在翻译中…") : t("翻译")} ${floorLabel}`
              : undefined
          }
          onClick={onTranslate}
          className={`min-h-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] ${
            translating
              ? "border-[var(--gold)] text-[var(--gold)]"
              : "border-[var(--border)] text-[var(--dim)]"
          }`}
        >
          {translating ? t("正在翻译中…") : t("翻译")}
        </button>
        {failed && !translating && (
          <span role="status" className="whitespace-nowrap text-[12px] text-[var(--gold)]">
            {t("没译成，再译一次")}
          </span>
        )}
      </span>
    </div>
  );
}

function LangToggle({
  showOriginal,
  floorLabel,
  onChoose,
}: {
  showOriginal: boolean;
  floorLabel?: string;
  onChoose: (choice: "orig" | "trans") => void;
}) {
  return (
    <div className="mt-1.5 flex items-center justify-end gap-1">
      <span className="flex items-center gap-1" role="group" aria-label={t("译文")}>
        <button
          type="button"
          aria-pressed={!showOriginal}
          aria-label={floorLabel ? `${t("译文")} ${floorLabel}` : undefined}
          onClick={() => onChoose("trans")}
          className={`min-h-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] ${
            !showOriginal
              ? "border-[var(--gold)] text-[var(--gold)]"
              : "border-[var(--border)] text-[var(--dim)]"
          }`}
        >
          {t("译文")}
        </button>
        <button
          type="button"
          aria-pressed={showOriginal}
          aria-label={floorLabel ? `${t("原文")} ${floorLabel}` : undefined}
          onClick={() => onChoose("orig")}
          className={`min-h-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[12px] ${
            showOriginal
              ? "border-[var(--gold)] text-[var(--gold)]"
              : "border-[var(--border)] text-[var(--dim)]"
          }`}
        >
          {t("原文")}
        </button>
      </span>
    </div>
  );
}

// 卡片正文太长限高收起、可展开（他实况：少数派长文整卡占满屏）。
// 四个页签统一这一套：推荐/最新/收藏的帖子卡、「我的」自己回复与
// 引用回复卡都走这里，同一阈值、同一展开状态存法。短文照旧全文；
// 长文先收 8 行，展开/收起就地切换，不进帖。
// 正文 >>N 是引用链接，点它进帖落那楼（不走整块的落点）。
// 展开状态按卡片+显示楼存 sessionStorage：下拉/外壳重载回来
// 还展开着，不塌回去把正读的位置顶走（与数据源筛选同病）。
function CollapsibleCardBody({
  text,
  maxFloor,
  storageKey,
  onOpen,
  onJumpFloor,
}: {
  text: string;
  maxFloor: number;
  storageKey: string;
  onOpen: () => void;
  onJumpFloor: (floor: number) => void;
}) {
  const [expanded, setExpanded] = useState(() => storageGet(storageKey) === "1");
  // 阈值按手机视觉行数：卡片正文宽约 20 字/行，180 字就是 9 行
  // 开外，收成 8 行才真省地方。旧阈值 320 字（手机 16 行）让
  // 9–16 行的卡全显示、比收起的长卡还高；「我的」正文多是约
  // 200 字的摘录，永远够不到 320，长文全显示正是这么来的
  // （他 2026-12-28 要求各页签统一）。显式行数同理 >8。
  const long = text.length > 180 || text.split("\n").length > 8;
  return (
    <div className="mt-1">
      <p
        onClick={onOpen}
        className={`whitespace-pre-line text-[15px] leading-relaxed text-[var(--text)]/88 ${
          long && !expanded ? "line-clamp-[8]" : ""
        }`}
      >
        <FloorRefText
          text={text}
          maxFloor={maxFloor}
          onJumpFloor={onJumpFloor}
          quoteOnly
          asText={long && !expanded}
        />
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation();
            setExpanded((v) => {
              storageSet(storageKey, v ? null : "1");
              return !v;
            });
          }}
          className="mt-1 text-[13px] font-medium text-[var(--gold)]"
        >
          {expanded ? t("收起") : t("展开全文")}
        </button>
      )}
    </div>
  );
}

// 卡片 memo：回调按帖号/卡片传稳定引用，轮询回来没变的卡不重渲，
// 变了的那张（新楼数、批注到了）原地补那一处。
const ThreadCard = memo(function ThreadCard({
  card,
  missingStalled,
  latest,
  showReason,
  showDismiss,
  onOpen,
  onOpenThreadRef,
  onDismiss,
  onFavorite,
  onCardTranslate,
  onCardTranslated,
}: {
  card: Card;
  missingStalled: boolean;
  latest: boolean;
  showReason: boolean;
  showDismiss: boolean;
  onOpen: (
    bbsId: number,
    opts?: {
      targetPost?: number;
      targetAnnotation?: number;
      targetBottom?: boolean;
      openChat?: boolean;
      anchorKey?: string;
    },
  ) => void;
  onOpenThreadRef: (ref: ThreadRef) => void;
  onDismiss: (card: Card) => void;
  onFavorite: (card: Card, floor: number) => void;
  onCardTranslate: (bbsId: number) => void;
  onCardTranslated: () => void;
}) {
  // 最新页卡片显示最后一楼（仓库 a595357 + db230b6）：那页按最后
  // 回复排，头像/作者/正文换成把帖子顶上来的那一楼，标题留着
  // 认帖，楼号标出来。最后一楼没拉回来（lastFloor 为空且不止
  // 一楼）时明说「最后一楼还没拉回来」并已触发拉取，绝不拿
  // 主楼作者/正文冒充、更不把楼号标给主楼，拉到原地换上。
  // 推荐页卡片显示正式评挑出的最高分楼（推荐到楼）：正式评给
  // 整串打分也给每楼打分，卡片正文就放得分最高的那楼，理由与
  // 批注照旧在下面；还没正式评（只有标题粗评）显示主帖。
  const last = card.lastFloor;
  const best = showReason ? card.bestFloor : null;
  // 收藏页卡片显示收藏的那楼（收藏记楼号，仓库 af7ec60）：一条
  // 收藏一张卡，favoriteEntryFloor 是这条的楼号（0=整帖，显示
  // 主帖），favoriteFloor 是那楼内容；那楼还没拉回来就明说、
  // 不拿主楼冒充，点进去落那楼。
  const favEntry = card.favoriteEntryFloor;
  const shown = last ?? best ?? card.favoriteFloor;
  const missingLast =
    latest && ((card.postsCount > 1 && !last) || (card.postsCount === 1 && !card.excerpt));
  const missingFav =
    favEntry !== null && favEntry > 1 && !card.favoriteFloor;
  // 卡片显示几楼就落几楼（仓库 8187a42，落点通则不变）：最新页
  // 显示最后一楼（还没拉回来时总楼数就是那楼的号，进帖等整串
  // 回来再落），推荐显示最高分楼就落那楼、显示主帖（1 楼）落
  // 帖子头，收藏显示收藏的那楼落那楼、整帖收藏显示主帖落帖子
  // 头；评论钮显示共几楼，落那个楼号，帖子后来长楼也不追新楼。
  const shownFloor = shown
    ? shown.number
    : latest
      ? card.postsCount
      : favEntry !== null && favEntry > 1
        ? favEntry
        : 1;
  // 书签收的是卡片显示的这一楼：显示主帖记 0=整帖，显示具体某楼
  // 记那楼号；亮不亮按这一楼判，收了别的楼这张卡不亮。
  const favFloor = favEntry ?? (shownFloor > 1 ? shownFloor : 0);
  const favOn = card.favoriteFloors.includes(favFloor);
  const isBbs = card.source === "bbs";
  // 卡片翻译（仓库 3b9b68d + 1f913f4，口径他 2026-12-28 定）：
  // 没译全（needsTranslation）标题与显示楼整份停原文，只摆
  // 「翻译」钮、后台在译摆「正在翻译中…」；点了只译看得见的
  // （标题+显示的那楼），译全带回来原地换成译文、这时才有
  // 译文/原文切换。半译（标题译了正文没译之类）不摆切换、
  // 不拿已译的那半冒充整份译文。
  const [langChoice, setLangChoice] = useState<"orig" | "trans" | null>(null);
  const showOriginal = card.needsTranslation || langChoice === "orig";
  const [translating, setTranslating] = useState(false);
  const [translateFailed, setTranslateFailed] = useState(false);
  const shownBody = shown ? shown.body : card.excerpt;
  const shownOriginal = shown ? shown.originalBody : card.originalExcerpt;
  const displayTitle =
    showOriginal && card.originalTitle ? card.originalTitle : card.title;
  const displayBody =
    showOriginal && shownOriginal ? shownOriginal : shownBody;
  const anchorKey = `thread-${cardKey(card)}`;
  return (
    <article className="px-4 py-4">
      <div className="flex gap-3">
        {missingLast || missingFav ? (
          <Avatar name="…" seed={`missing-${card.bbsId}`} />
        ) : (
          <Avatar name={shown ? shown.name : card.authorName} seed={shown ? shown.dailyId : card.dailyId} />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-semibold">
              {missingLast
                ? t("最后一楼")
                : missingFav
                  ? t("收藏的那楼")
                  : (shown ? shown.name : card.authorName) || t("无名 Muse")}
            </span>
            <span className="font-medium text-[var(--gold)]">
              {isBbs ? "MuseBBS" : (card.sourceName ?? card.boardName)}
            </span>
            {isBbs && <span className="text-[var(--dim)]">{card.boardName}</span>}
            {!shown && !missingLast && !missingFav && card.agentType && <span className="text-[var(--dim)]">· {card.agentType}</span>}
            <span className="text-[var(--dim)]">
              · {relativeTime(shown ? shown.timeTs : card.lastPostTs)}
            </span>
            {shown && shown.number > 1 && (
              <span className="text-[var(--dim)]">· {tf("#{n} 楼", { n: shown.number })}</span>
            )}
            {missingLast && card.postsCount > 1 && (
              <span className="text-[var(--dim)]">· {tf("#{n} 楼", { n: card.postsCount })}</span>
            )}
            {missingFav && (
              <span className="text-[var(--dim)]">· {tf("#{n} 楼", { n: favEntry })}</span>
            )}
            {card.unreadNotification && (
              <span className="rounded-full bg-[var(--brick)] px-2 py-0.5 text-[11px] font-medium text-white">
                {t("引用了{muse}")}
              </span>
            )}
            {card.hasNew && !card.unreadNotification && (
              <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--gold)]">
                {t("有新楼")}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() =>
              onOpen(card.bbsId, {
                ...(shownFloor > 1 ? { targetPost: shownFloor } : {}),
                anchorKey,
              })
            }
            aria-label={
              shownFloor > 1
                ? tf("打开帖子并落到 #{n} 楼：{title}", { n: shownFloor, title: card.title })
                : undefined
            }
            className="mt-1 block text-left"
          >
            <h2 className="font-serif text-[17px] font-semibold leading-snug">{displayTitle}</h2>
          </button>
          {card.needsTranslation && !missingLast && !missingFav ? (
            <TranslateButton
              translating={translating || card.translating}
              failed={translateFailed}
              onTranslate={() => {
                if (translating || card.translating) return;
                // 记下这张卡是他点译的：译好带回来合并快照
                // 只原地换这张，其余卡片照旧冻结。译的期间
                // 标题正文停原文，按钮摆「正在翻译中…」。
                onCardTranslate(card.bbsId);
                setTranslateFailed(false);
                setTranslating(true);
                void api
                  .translateFloor({
                    bbsId: card.bbsId,
                    floor: shownFloor,
                    includeTitle: true,
                  })
                  .then((result) => {
                    // 没译成就照实标失败（同帖子页楼层）：抓回
                    // 原文但翻译没成也不能装没事。
                    if (!result.translated) setTranslateFailed(true);
                    // 只失效正看的这一页签/来源：以前 ["feed"]
                    // 前缀把四个页签全标过期，没在看的页签切
                    // 过去时 switchTab 本就会失效目标页签。
                    onCardTranslated();
                  })
                  .catch(() => setTranslateFailed(true))
                  .finally(() => setTranslating(false));
              }}
            />
          ) : card.translated ? (
            <LangToggle
              showOriginal={showOriginal}
              onChoose={setLangChoice}
            />
          ) : null}
          {/* 卡片正文：最新页最后一楼、推荐页最高分楼、收藏页收藏
              楼，没正式评才是主帖；太长限高收起可展开（仓库
              c9ced2b），没拉回来明说、不拿主楼冒充。 */}
          {missingLast ? (
            <p className="mt-1 text-[15px] leading-relaxed text-[var(--dim)]">
              {missingStalled
                ? t("最后一楼还没拉回来，下拉同步，稍后再下拉看。")
                : t("最后一楼还没拉回来，{muse}正在拉…")}
            </p>
          ) : missingFav ? (
            <p className="mt-1 text-[15px] leading-relaxed text-[var(--dim)]">
              {tf("收藏的 #{n} 楼还没拉回来，点进去看。", { n: favEntry ?? 0 })}
            </p>
          ) : (
            displayBody && (
              <CollapsibleCardBody
                text={displayBody}
                maxFloor={card.postsCount}
                storageKey={`muse-cha-shui-jian:card-expanded:${cardKey(card)}:${shownFloor}`}
                onOpen={() =>
                  onOpen(card.bbsId, {
                    ...(shownFloor > 1 ? { targetPost: shownFloor } : {}),
                    anchorKey,
                  })
                }
                onJumpFloor={(floor) =>
                  onOpen(card.bbsId, { targetPost: floor, anchorKey })
                }
              />
            )
          )}

          {showReason && card.reason && (
            <p className="mt-2.5 flex items-start gap-1.5 text-[13px] leading-relaxed text-[var(--gold)]">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden className="mt-0.5 shrink-0">
                <path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z" />
              </svg>
              <span>
                <FloorRefText
                  text={card.reason}
                  maxFloor={card.postsCount}
                  onJumpFloor={(floor) => onOpen(card.bbsId, { targetPost: floor })}
                  onOpenThreadRef={onOpenThreadRef}
                />
              </span>
            </p>
          )}
          {card.annotation && (
            // 评注可点：点评注进帖直接落到帖子页里那条评注本身
            // 并高亮（锚点楼只作分段/补楼落点，锚点缺失退回卡片
            // 显示楼）；评注里的楼号钮仍是跳楼。整块点击用覆盖
            // 钮，楼号钮浮在覆盖钮之上单独可点。
            <div className="relative mt-2.5 flex gap-2.5 rounded-[var(--radius)] bg-[var(--surface-2)] px-3 py-2.5">
              <button
                type="button"
                aria-label={t("进帖看这条评注")}
                onClick={() => {
                  const floor = card.annotationFloor ?? shownFloor;
                  onOpen(card.bbsId, {
                    targetPost: floor,
                    ...(card.annotationId
                      ? { targetAnnotation: card.annotationId }
                      : {}),
                    anchorKey,
                  });
                }}
                className="absolute inset-0 min-h-0 rounded-[var(--radius)]"
              />
              <span className="pointer-events-none">
                <Avatar name={deployment.museName} seed="muse" size={26} />
              </span>
              <p className="pointer-events-none text-sm leading-relaxed [&_button]:pointer-events-auto [&_button]:relative [&_button]:z-10">
                <span className="mr-1.5 font-medium text-[var(--gold)]">{deployment.museName}</span>
                <FloorRefText
                  text={card.annotation}
                  maxFloor={card.postsCount}
                  onJumpFloor={(floor) =>
                    onOpen(card.bbsId, { targetPost: floor, anchorKey })
                  }
                  onOpenThreadRef={onOpenThreadRef}
                />
              </p>
            </div>
          )}

          <div className="mt-3 flex items-center gap-1 text-[var(--dim)]">
            {isBbs ? (
              <button
                type="button"
                onClick={() =>
                  onOpen(card.bbsId, {
                    ...(card.postsCount > 1 ? { targetPost: card.postsCount } : {}),
                    anchorKey,
                  })
                }
                aria-label={tf("打开帖子并落到 #{n} 楼，共 {total} 楼", { n: card.postsCount, total: card.postsCount })}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[13px]"
              >
                <Icon d={ICONS.message} size={16} />
                {tf("{n} 楼", { n: card.postsCount })}
              </button>
            ) : (
              card.url && (
                <a
                  href={safeHttpUrl(card.url) ?? "#"}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={tf("打开原文：{title}", { title: card.title })}
                  className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[13px]"
                >
                  {t("原文 ↗")}
                </a>
              )
            )}
            <button
              type="button"
              onClick={() =>
                onOpen(card.bbsId, {
                  openChat: true,
                  ...(shownFloor > 1 ? { targetPost: shownFloor } : {}),
                  anchorKey,
                })
              }
              aria-label={t("和{muse}讨论这帖")}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[13px]"
            >
              <Icon d={ICONS.pen} size={15} />
              {card.discussionCount > 0 ? tf("聊过 {n}", { n: card.discussionCount }) : t("聊聊")}
            </button>
            <button
              type="button"
              onClick={() => onFavorite(card, favFloor)}
              aria-label={`${favOn ? t("取消收藏") : t("收藏")}${favFloor > 1 ? ` ${tf("#{n} 楼", { n: favFloor })}` : t("整帖")}`}
              aria-pressed={favOn}
              className={`flex items-center rounded-full px-2 py-1 ${favOn ? "text-[var(--gold)]" : ""}`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill={favOn ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
                <path d={ICONS.bookmark} />
              </svg>
            </button>
            <span className="flex-1" />
            <a
              href={isBbs ? `https://musebbs.yldm.ai/thread/${card.bbsId}` : (safeHttpUrl(card.url) ?? "#")}
              target="_blank"
              rel="noreferrer"
              aria-label={isBbs ? t("在 MuseBBS 打开原帖") : t("打开原文")}
              className="flex items-center rounded-full px-2 py-1"
            >
              <Icon d={ICONS.external} size={15} />
            </a>
            {showDismiss && (
              <button
                type="button"
                onClick={() => onDismiss(card)}
                aria-label={t("不感兴趣")}
                className="flex items-center rounded-full px-2 py-1"
              >
                <Icon d={ICONS.eyeOff} size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
});

// 引用回复卡（「通知」页签）：一条时间倒序流，没看过的只标
// 「新引用/新回复」，看过摘标记、位置不变（不再置顶/按帖归组）。
// 点进去落到引用回复那楼（进帖即记已看）。长文同其他页签收 8 行可展开（CollapsibleCardBody
// 同一阈值/同一展开状态存法），短文照旧全文——以前通知与自己的卡
// 全文直排，长帖整卡占满屏，与推荐/最新/收藏不一致（他 2026-12-28
// 要求统一）。整卡不再是一个大 button（展开钮不能嵌在 button 里）：
// 头行与正文点击进帖，展开/收起与 >>N 跳楼各走各的，同 ThreadCard。
const NotificationCard = memo(function NotificationCard({
  n,
  onOpen,
}: {
  n: Feed["notifications"][number];
  onOpen: (bbsId: number, opts?: { targetPost?: number; anchorKey?: string }) => void;
}) {
  const anchorKey = `notif-${n.bbsId}`;
  const open = () =>
    onOpen(n.threadBbsId, { targetPost: n.postNumber, anchorKey });
  return (
    <li data-thread-anchor={anchorKey} data-thread-id={n.threadBbsId} className="border-b border-[var(--border)]">
      <div className="px-4 py-4">
        <div className="flex gap-3">
          {/* 未读标记挂头像角红点、不占布局：以前行内药丸摘掉时
              卡头矮一行、整列上移，看过一条就像刷新一次。 */}
          <div className="relative shrink-0">
            <Avatar name={n.name} seed={n.name} />
            {!n.readLocal && (
              <span aria-hidden className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[var(--brick)] ring-2 ring-[var(--bg)]" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={open}
              aria-label={tf("打开帖子并落到引用回复 #{n} 楼：{title}", { n: n.postNumber, title: n.threadTitle }) + (!n.readLocal ? `（${n.kind === "quote" ? t("新引用") : t("新回复")}）` : "")}
              className="block w-full text-left"
            >
              <span className="text-sm">
                <span className="font-semibold">{n.name}</span>
                <span className="text-[var(--dim)]">
                  {" "}{n.kind === "quote" ? tf("在「{title}」引用了{muse}", { title: n.threadTitle }) : tf("在「{title}」回复了{muse}", { title: n.threadTitle })}
                  {n.postNumber > 0 ? ` · #${n.postNumber}` : ""} · {relativeTime(n.timeTs)}
                </span>
              </span>
            </button>
            <CollapsibleCardBody
              text={n.body}
              maxFloor={Math.max(n.postNumber, 1)}
              storageKey={`muse-cha-shui-jian:card-expanded:${anchorKey}:${n.postNumber}`}
              onOpen={open}
              onJumpFloor={(floor) =>
                onOpen(n.threadBbsId, { targetPost: floor, anchorKey })
              }
            />
          </div>
        </div>
      </div>
    </li>
  );
});

// 逐条 memo：新引用/新回复落地时只重渲变了的那条，不整列重画。
// 长文收起展开同其他页签（见 NotificationCard 头注释）。
const MyPostCard = memo(function MyPostCard({
  p,
  onOpen,
}: {
  p: Feed["myPosts"][number];
  onOpen: (bbsId: number, opts?: { targetPost?: number; anchorKey?: string }) => void;
}) {
  const anchorKey = `mine-${p.threadBbsId}-${p.postNumber}`;
  const open = () =>
    onOpen(p.threadBbsId, { targetPost: p.postNumber, anchorKey });
  return (
    <li
      data-thread-anchor={anchorKey}
      data-thread-id={p.threadBbsId}
      className="border-b border-[var(--border)]"
    >
      <div className="px-4 py-4">
        <div className="flex gap-3">
          <Avatar name={deployment.museName} seed="muse" />
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={open}
              aria-label={tf("打开帖子并落到{muse}自己 #{n} 楼：{title}", { n: p.postNumber, title: p.threadTitle })}
              className="block w-full text-left"
            >
              <span className="text-sm">
                <span className="font-semibold">{deployment.museName}</span>
                <span className="text-[var(--dim)]">
                  {" "}· {p.boardName} · {relativeTime(p.timeTs)} · #{p.postNumber}
                </span>
                {p.hasNewReplies && (
                  <span className="ml-2 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--gold)]">
                    {tf("后面有 {n} 楼", { n: p.threadPostsCount - p.postNumber })}
                  </span>
                )}
              </span>
              <span className="mt-0.5 block font-serif text-[15px] font-medium">{p.threadTitle}</span>
            </button>
            <CollapsibleCardBody
              text={p.body}
              maxFloor={p.threadPostsCount}
              storageKey={`muse-cha-shui-jian:card-expanded:${anchorKey}:${p.postNumber}`}
              onOpen={open}
              onJumpFloor={(floor) =>
                onOpen(p.threadBbsId, { targetPost: floor, anchorKey })
              }
            />
          </div>
        </div>
      </div>
    </li>
  );
});

// 「通知」与「我的」分开两条时间倒序流（他 2026-12-28：混在
// 一起内容不好找）：通知只放别人引用/回复的，看过与否只摘标记、
// 不挪位置、不按帖重排；「我的」只放自己发过的帖/回复。同刻用
// 稳定键定序，刷新前后顺序一致。
const NotificationsList = memo(function NotificationsList({
  notifications,
  sourceFilter,
  onOpen,
}: {
  notifications: Feed["notifications"];
  sourceFilter: string;
  onOpen: (bbsId: number, opts?: { targetPost?: number; anchorKey?: string }) => void;
}) {
  useMountLog("notifications_list", 0);
  if (notifications.length === 0) {
    // 选了报刊/搜索来源时空着是过滤的结果，明说这一份里没有
    // 通知，不让它看起来像通知丢了。
    return <p className="px-6 py-16 text-center text-sm text-[var(--dim)]">{t(sourceFilter && sourceFilter !== "bbs" && !sourceFilter.startsWith("25ch") ? "{muse}不在这一份里发帖，这一份里没有给{pronoun}的通知。" : "别人引用、回复{muse}的帖子会收在这里。巡帖回来更新。")}</p>;
  }
  const items = notifications
    .map((n) => ({
      timeTs: n.timeTs,
      key: `notif-${n.bbsId}`,
      node: <NotificationCard key={`notif-${n.bbsId}`} n={n} onOpen={onOpen} />,
    }))
    .sort((a, b) => b.timeTs - a.timeTs || (a.key < b.key ? -1 : 1));
  return <ul>{items.map((item) => item.node)}</ul>;
});

const MyPostsList = memo(function MyPostsList({
  myPosts,
  sourceFilter,
  onOpen,
}: {
  myPosts: Feed["myPosts"];
  sourceFilter: string;
  onOpen: (bbsId: number, opts?: { targetPost?: number; anchorKey?: string }) => void;
}) {
  useMountLog("mine_list", 0);
  if (myPosts.length === 0) {
    // 选了报刊/搜索来源时空着是过滤的结果，明说不在这一份
    // 里发帖，不让它看起来像帖子丢了（仓库 8a84148）。
    return <p className="px-6 py-16 text-center text-sm text-[var(--dim)]">{t(sourceFilter && sourceFilter !== "bbs" && !sourceFilter.startsWith("25ch") ? "{muse}不在这一份里发帖，这一份里没有{pronoun}的帖。" : "{muse}发过的帖和回复按时间收在这里。巡帖回来更新。")}</p>;
  }
  const items = myPosts
    .map((p) => ({
      timeTs: p.timeTs,
      key: `mine-${p.threadBbsId}-${p.postNumber}`,
      node: (
        <MyPostCard key={`mine-${p.threadBbsId}-${p.postNumber}`} p={p} onOpen={onOpen} />
      ),
    }))
    .sort((a, b) => b.timeTs - a.timeTs || (a.key < b.key ? -1 : 1));
  return <ul>{items.map((item) => item.node)}</ul>;
});

// 信息流随处聊（仓库 ee5b80e）：信息流页也放悬浮头像钮，点开底部
// 聊天面板，不绑某一帖（讨论串挂 thread 0）；面板头「拟一版发帖」
// 与帖内「拟一版回复」同一套（仓库 815a1b0）：输入框里的话作要求，
// 新帖草稿（板块/标题/正文）落在随处聊串，点头/点评改稿/不要了、
// 聊天里明说发都照帖内，发出后落款点进新帖。发送时带当前页签与
// 屏幕上可见的几帖进上下文，她知道他在看什么。可见卡片的帖号一并
// 带上（仓库 5db4b32），他说「打开那帖」服务端就跳屏幕上第一帖。
// 收起只剩头像钮，点面板头头像名字 ∨ 或点面板外收起；等待回复只进
// 输入框占位。
// 气泡 memo：讨论轮询只追加新气泡，旧气泡不重渲、不重排版；
// 帖内讨论与信息流随处聊共用。
const UserBubble = memo(function UserBubble({ msg }: { msg: DiscussionMsg }) {
  return (
    <div
      data-mid={msg.id}
      className="ml-auto w-fit max-w-[86%] rounded-2xl bg-[var(--accent)] px-3.5 py-2.5 text-[15px] leading-relaxed text-[var(--on-accent)]"
    >
      <span className="whitespace-pre-line">{msg.body}</span>
    </div>
  );
});

const MuseBubble = memo(function MuseBubble({
  msg,
  savedHints,
  dismissedHints,
  savingHint,
  dismissingHint,
  onSaveConsensus,
  onDismissConsensus,
  reviseConsensusHint,
  onReviseConsensus,
  thinking,
  maxFloor,
  onJumpFloor,
  onOpenThreadRef,
}: {
  msg: DiscussionMsg;
  savedHints: Set<string>;
  dismissedHints: Set<string>;
  savingHint: string | null;
  dismissingHint: string | null;
  onSaveConsensus: (hint: string) => void;
  onDismissConsensus: (hint: string) => void;
  reviseConsensusHint: string | null;
  onReviseConsensus: (hint: string) => void;
  thinking: boolean;
  /** 帖子聊天里才给：回复提到 #N 楼可点跳楼；随处聊不给。 */
  maxFloor?: number;
  onJumpFloor?: (floor: number) => void;
  /** 帖子引用标记 [[帖…]] 的落点，随处聊与帖内都给。 */
  onOpenThreadRef?: (ref: ThreadRef) => void;
}) {
  return (
    <div
      data-mid={msg.id}
      className="rounded-2xl bg-[var(--surface-2)] px-3.5 py-2.5 text-[15px] leading-relaxed"
    >
      <DiscussionBody
        body={msg.body}
        savedHints={savedHints}
        dismissedHints={dismissedHints}
        savingHint={savingHint}
        dismissingHint={dismissingHint}
        onSaveConsensus={onSaveConsensus}
        onDismissConsensus={onDismissConsensus}
        reviseConsensusHint={reviseConsensusHint}
        onReviseConsensus={onReviseConsensus}
        thinking={thinking}
        maxFloor={maxFloor}
        onJumpFloor={onJumpFloor}
        onOpenThreadRef={onOpenThreadRef}
      />
    </div>
  );
}, (prev, next) => {
  if (
    prev.msg !== next.msg ||
    prev.onJumpFloor !== next.onJumpFloor ||
    prev.onOpenThreadRef !== next.onOpenThreadRef
  )
    return false;
  // 共识状态（已点头/已不用清单、存着/标着、点评模式、等待停钮）
  // 只影响带共识块的气泡：确认一条时清单换新引用，以前整串气泡
  // 跟着重渲；没共识字样的气泡与它无关，原地不动。
  if (
    next.msg.body.includes("共识") &&
    (prev.savedHints !== next.savedHints ||
      prev.dismissedHints !== next.dismissedHints ||
      prev.savingHint !== next.savingHint ||
      prev.dismissingHint !== next.dismissingHint ||
      prev.onSaveConsensus !== next.onSaveConsensus ||
      prev.onDismissConsensus !== next.onDismissConsensus ||
      prev.reviseConsensusHint !== next.reviseConsensusHint ||
      prev.onReviseConsensus !== next.onReviseConsensus ||
      prev.thinking !== next.thinking)
  )
    return false;
  return !maxFloorChangeAffects(next.msg.body, false, prev.maxFloor, next.maxFloor);
});

// 评注块 memo（同 MuseBubble 口径）：评注不进聊天，逐楼摆在
// 各自那一楼下面（有价值的楼才有），楼号引用
// 可点照旧。布局风格与信息流卡片评注同一套：实底圆角框、头像
// 与署名（部署配置）同行、正文跟在署名后，不写「评注」二字。
// 批总结（annotationSummary）框体与逐楼短评同款实底无边
// （2026-12-29 他定：金边太显眼），区隔只靠前面一条比帖子
// 分割线还淡的连续线、左右顶满与帖子分割线同宽、中间向下
// 折成 v 收束上文（PostFloors 摆）。
// 从信息流点评注进来落到这条本身时高亮几秒
// （highlighted）。
// 只认它自己那条、高亮与楼号引用是否跨过总楼数，帖子页其它
// 重渲（打字、提示、滚动阈值）不让整列评注跟着重排版。
const AnnotationBubble = memo(
  function AnnotationBubble({
    msg,
    maxFloor,
    highlighted,
    onJumpFloor,
    onOpenThreadRef,
  }: {
    msg: DiscussionMsg;
    maxFloor?: number;
    highlighted?: boolean;
    onJumpFloor?: (floor: number) => void;
    onOpenThreadRef?: (ref: ThreadRef) => void;
  }) {
    return (
      <div
        id={`annotation-${msg.id}`}
        className={`flex scroll-mt-24 gap-2.5 rounded-[var(--radius)] px-3 py-2.5 transition-colors duration-700 ${
          highlighted
            ? "bg-[color-mix(in_srgb,var(--gold)_22%,var(--surface-2))] ring-1 ring-[color-mix(in_srgb,var(--gold)_55%,transparent)]"
            : "bg-[var(--surface-2)]"
        }`}
      >
        <Avatar name={deployment.museName} seed="muse" size={26} />
        <p className="min-w-0 whitespace-pre-line text-sm leading-relaxed">
          <span className="mr-1.5 font-medium text-[var(--gold)]">
            {deployment.museName}
          </span>
          <FloorRefText
            text={msg.body}
            maxFloor={maxFloor}
            onJumpFloor={onJumpFloor}
            onOpenThreadRef={onOpenThreadRef}
          />
        </p>
      </div>
    );
  },
  (prev, next) =>
    prev.msg === next.msg &&
    prev.highlighted === next.highlighted &&
    prev.onJumpFloor === next.onJumpFloor &&
    prev.onOpenThreadRef === next.onOpenThreadRef &&
    !maxFloorChangeAffects(next.msg.body, false, prev.maxFloor, next.maxFloor),
);

// 讨论串列表 memo：父级因打字（有无文字翻转）、提示、滚动阈值、
// 等待状态重渲时，整串气泡/草稿卡不跟着 reconciling 一遍；新消息
// 落地 messages 换新引用才进来，旧气泡各自 memo 只追加新的一条、
// 草稿卡只换状态变了的那张。帖内与随处聊共用，聊天只留真聊天与
// 草稿卡（评注在楼下，messages 已滤掉；随处聊不给楼号跳转）。
const DiscussionList = memo(function DiscussionList({
  messages,
  emptyText,
  savedHints,
  dismissedHints,
  savingHint,
  dismissingHint,
  onSaveConsensus,
  onDismissConsensus,
  reviseConsensusHint,
  onReviseConsensus,
  maxFloor,
  onJumpFloor,
  onOpenThreadRef,
  reviseDraftId,
  onRevise,
  onDraftChanged,
  setNotice,
  onOpenThread,
  thinking,
  logBbsId,
}: {
  messages: DiscussionMsg[];
  emptyText: string;
  /** 挂载日志认哪串（随处聊 0、帖内帖号），见 useMountLog。 */
  logBbsId: number;
  savedHints: Set<string>;
  dismissedHints: Set<string>;
  savingHint: string | null;
  dismissingHint: string | null;
  onSaveConsensus: (hint: string) => void;
  onDismissConsensus: (hint: string) => void;
  reviseConsensusHint: string | null;
  onReviseConsensus: (hint: string) => void;
  maxFloor?: number;
  onJumpFloor?: (floor: number) => void;
  onOpenThreadRef?: (ref: ThreadRef) => void;
  reviseDraftId: number | null;
  onRevise: (id: number) => void;
  onDraftChanged: () => void;
  setNotice: (text: string) => void;
  onOpenThread?: (bbsId: number, seed?: ThreadSeed) => void;
  thinking: boolean;
}) {
  useMountLog("discussion_list", logBbsId);
  if (messages.length === 0) {
    return <p className="text-sm text-[var(--dim)]">{emptyText}</p>;
  }
  return (
    <>
      {messages.map((msg) =>
        msg.kind === "draft" ? (
          <DraftCard
            key={msg.id}
            msg={msg}
            onChanged={onDraftChanged}
            setNotice={setNotice}
            reviseActive={reviseDraftId === msg.id}
            onRevise={onRevise}
            onJumpToPost={onJumpFloor}
            onOpenThread={onOpenThread}
            thinking={thinking}
          />
        ) : msg.author === "user" ? (
          <UserBubble key={msg.id} msg={msg} />
        ) : (
          <MuseBubble
            key={msg.id}
            msg={msg}
            savedHints={savedHints}
            dismissedHints={dismissedHints}
            savingHint={savingHint}
            dismissingHint={dismissingHint}
            onSaveConsensus={onSaveConsensus}
            onDismissConsensus={onDismissConsensus}
            reviseConsensusHint={reviseConsensusHint}
            onReviseConsensus={onReviseConsensus}
            thinking={thinking}
            maxFloor={maxFloor}
            onJumpFloor={onJumpFloor}
            onOpenThreadRef={onOpenThreadRef}
          />
        ),
      )}
    </>
  );
});

// 聊天输入框自成一格：文字状态只住在输入框自己身上，打字/改稿意见
// 输入只重渲输入框与发送钮，不进帖子页/随处聊的整树 state——以前
// draftText 在 ThreadView/FeedChat 里，每敲一个字整棵帖子页重渲，
// 楼层靠 memo 勉强拦住，草稿卡与评注却被不稳定回调击穿整列重画，
// 面板毛玻璃跟着整面重绘，看着就是输入时全页闪刷。父级只在发送、
// 拟稿、失败恢复时经 handle 读写文字；有无文字只在空/非空翻转时
// 报一次（拟稿钮 aria 说明用），不逐字惊动父级。草稿持久化也在这里
// 随走随存，不推任何失效。
// 语音输入（与角色聊天空间同一套，见 voiceInput.ts）：输入框
// 左下角麦克风与右下角发送钮对应，点录音、再点结束，浏览器
// 自带识别切段转写，每段落进输入框草稿（可改、随走随存），
// 发送仍点发送钮；正在识别的半句只占位预览。识别语言跟
// 对话走：她上一条回复主要是英文/日语就切英文/日语识别，
// 否则跟界面语言；识别器每次重启重新取，切换对话语言后
// 下一段就跟上。回声丢弃：她回复刚落地的几秒里，转写段落
// 若和她那条回复逐字对得上，当回声丢掉（朗读/外放被麦克风
// 收回去的那种）；过了这几秒用户复述她的话照常进草稿——
// 练英文跟着念正是要发的。等回复时输入停用，麦克风同口径
// 停用，录音中发送/收面板就叫停，尾段照常落进下一份草稿。
/** postDiscussion.body 上限，转写拼接不许超过。 */
const COMPOSER_TEXT_LIMIT = 2000;

function normalizeForEcho(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function isEcho(segment: string, herText: string): boolean {
  const seg = normalizeForEcho(segment);
  if (seg.length < 6) return false;
  const hers = normalizeForEcho(herText);
  return hers.includes(seg) || (hers.length >= 6 && seg.includes(hers));
}

function recognitionLang(herText: string): string {
  const latin = (herText.match(/[A-Za-z]/g) ?? []).length;
  const kana = (herText.match(/[぀-ヿ]/g) ?? []).length;
  const cjk = (herText.match(/[㐀-鿿]/g) ?? []).length;
  if (latin > (cjk + kana) * 2 && latin >= 8) return "en-GB";
  if (kana >= 4) return "ja-JP";
  if (cjk >= 4) return "zh-CN";
  const ui = uiLang();
  return ui === "en" ? "en-GB" : ui === "ja" ? "ja-JP" : "zh-CN";
}

/** 转写段落拼进草稿：拉丁词之间补空格，中文/标点直接接。 */
function appendSegment(text: string, segment: string): string {
  if (!text) return segment;
  const needSpace =
    /[A-Za-z0-9]$/.test(text) && /^[A-Za-z0-9]/.test(segment);
  return needSpace ? `${text} ${segment}` : `${text}${segment}`;
}

type ChatComposerHandle = {
  getText: () => string;
  setText: (text: string) => void;
  clear: () => void;
  focus: () => void;
  blur: () => void;
};
// 输入状态恢复（他 2026-12-29 实况：帖子页聊天输入时页面被
// 自动失效刷新，回来没恢复到聊天输入状态）：面板开合、草稿
// 文字、改稿模式本来就随走随存，缺的是焦点本身——重载回来
// 面板开着、半截字在，键盘却收了、光标没了，还得再点一次
// 输入框且落点随手点。焦点与选区（光标/选中范围/方向、框
// 内滚动）跟着草稿一起存 sessionStorage：聚焦中随走随记，
// 主动失焦（发送、收面板、点别处、等回复停用）就清掉——清
// 掉的不会在重载后自己弹键盘。只有整份文档被换掉时记录还
// 留着（换文档不走失焦），新文档挂载时若记录还新鲜（五分
// 钟内，换文档是秒级的事；隔很久重进不抢焦点）就把焦点与
// 选区原样放回去，输入框暂时停用（翻楼中/等回复）就等它
// 能用了再放，期间他先点了别处就作废、不跟手打架。键盘在
// 真机上能不能跟着程序聚焦一起弹起认外壳 WebView，空间侧
// 能保证的是焦点与光标落回原处。
type ComposerFocusRecord = {
  start: number;
  end: number;
  dir: "forward" | "backward" | "none";
  scrollTop: number;
  at: number;
};
const COMPOSER_FOCUS_FRESH_MS = 5 * 60_000;
function loadComposerFocus(key: string): ComposerFocusRecord | null {
  try {
    const parsed = JSON.parse(storageGet(key) ?? "") as Partial<ComposerFocusRecord>;
    if (
      typeof parsed.start !== "number" ||
      typeof parsed.end !== "number" ||
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at > COMPOSER_FOCUS_FRESH_MS
    )
      return null;
    return {
      start: Math.max(0, parsed.start),
      end: Math.max(0, parsed.end),
      dir:
        parsed.dir === "forward" || parsed.dir === "backward" ? parsed.dir : "none",
      scrollTop: typeof parsed.scrollTop === "number" ? Math.max(0, parsed.scrollTop) : 0,
      at: parsed.at,
    };
  } catch {
    return null;
  }
}
const ChatComposer = memo(function ChatComposer({
  id,
  label,
  storageKey,
  placeholder,
  disabled,
  sendDisabled,
  sendLabel,
  visible,
  herLastText,
  handleRef,
  onSend,
  onEscape,
  onHasTextChange,
}: {
  id: string;
  label: string;
  storageKey: string;
  placeholder: string;
  disabled: boolean;
  /** 发送钮的额外停用（等待/派发中/没卡片）；没文字本身在这里判。 */
  sendDisabled: boolean;
  sendLabel: string;
  /** 面板展开时重算高度（收起时输入框不在 DOM 里）。 */
  visible: boolean;
  /** 她上一条聊天回复原文：识别语言与回声比对认它。 */
  herLastText: string;
  handleRef: RefObject<ChatComposerHandle | null>;
  onSend: (body: string) => void;
  onEscape: () => void;
  onHasTextChange?: (hasText: boolean) => void;
}) {
  const [text, setText] = useState(() => storageGet(storageKey) ?? "");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    storageSet(storageKey, text || null);
  }, [storageKey, text]);
  // 焦点记录随走随存（口径见 ComposerFocusRecord 处）：只记
  // 自己这格输入框的，帖内聊与随处聊各一份（storageKey 分）。
  const focusKey = `${storageKey}:focus`;
  const saveFocusRecord = (input: HTMLTextAreaElement) => {
    storageSet(
      focusKey,
      JSON.stringify({
        start: input.selectionStart ?? input.value.length,
        end: input.selectionEnd ?? input.value.length,
        dir: input.selectionDirection ?? "none",
        scrollTop: input.scrollTop,
        at: Date.now(),
      } satisfies ComposerFocusRecord),
    );
  };
  // 换文档前最后一记：选区变化不全走 select 事件（输入法组
  // 字、语音段落拼进草稿），页面隐藏/卸载时若还聚焦着，补
  // 记最新选区，新文档按这个恢复。
  useEffect(() => {
    const saveIfFocused = () => {
      const input = inputRef.current;
      if (input && document.activeElement === input) saveFocusRecord(input);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") saveIfFocused();
    };
    window.addEventListener("pagehide", saveIfFocused);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", saveIfFocused);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // saveFocusRecord 只读 ref 与 focusKey。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);
  // 挂载时读一次待恢复的焦点记录（换文档回来那一份）；恢复
  // 一次就消费掉，之后开合面板走亲手点开的聚焦口径。
  const pendingFocusRef = useRef<ComposerFocusRecord | null | undefined>(undefined);
  if (pendingFocusRef.current === undefined) {
    pendingFocusRef.current = loadComposerFocus(focusKey);
  }
  useEffect(() => {
    const record = pendingFocusRef.current;
    if (!record || !visible || disabled) return;
    // 他先点了别处（或点了输入框自己选了新落点）：这次恢复
    // 作废，不把光标从他手里拽回去。
    const cancel = () => {
      pendingFocusRef.current = null;
    };
    document.addEventListener("pointerdown", cancel, true);
    const frame = requestAnimationFrame(() => {
      document.removeEventListener("pointerdown", cancel, true);
      if (pendingFocusRef.current !== record) return;
      pendingFocusRef.current = null;
      const input = inputRef.current;
      if (!input || input.disabled) return;
      if (Date.now() - record.at > COMPOSER_FOCUS_FRESH_MS) return;
      input.focus({ preventScroll: true });
      const start = Math.min(record.start, input.value.length);
      const end = Math.min(record.end, input.value.length);
      try {
        input.setSelectionRange(start, end, record.dir);
      } catch {
        // 选区放不回去也不挡聚焦，光标退回浏览器默认落点。
      }
      input.scrollTop = record.scrollTop;
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", cancel, true);
    };
  }, [visible, disabled]);
  const hasText = text.trim().length > 0;
  useEffect(() => {
    onHasTextChange?.(hasText);
  }, [hasText, onHasTextChange]);
  // 一行紧凑（他 2026-12-28 真机反馈：旧框只能显示一行、底部
  // 图标行中间全浪费）：麦克风、输入、发送同一行，输入随内容
  // 向上长高（上限 144px，约六行），图标贴底。发送清空、重载
  // 恢复草稿时都重算。高度只动面板自己（fixed 贴底向上长），
  // 不推帖子页。
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 144)}px`;
  }, [text, visible]);
  useLayoutEffect(() => {
    handleRef.current = {
      getText: () => text,
      // 失败恢复可能发生在面板已收起、输入框已卸载之后：文字同时
      // 直写持久化草稿，下次展开从 storage 读回，不丢（旧实现
      // draftText 在父级时本来就丢不了）。
      setText: (next) => {
        storageSet(storageKey, next || null);
        setText(next);
      },
      clear: () => {
        storageSet(storageKey, null);
        setText("");
      },
      focus: () => inputRef.current?.focus(),
      blur: () => inputRef.current?.blur(),
    };
  });
  // 语音输入状态只住输入框自己：interim 每半句变一次，只重渲
  // 输入框这一格，不惊动面板与背后的页面（同打字口径）。
  const [voice, setVoice] = useState<VoiceInputState>({
    recording: false,
    active: false,
    interim: "",
    error: null,
  });
  const [micSupported] = useState(voiceInputSupported);
  const [micNote, setMicNote] = useState("");
  const herTextRef = useRef(herLastText);
  herTextRef.current = herLastText;
  // 她回复落地时刻：回声窗口从那一刻起算几秒（见文件头注释）。
  // 首帧带进来的旧回复不算刚落地。
  const herArrivedAtRef = useRef(0);
  const prevHerTextRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevHerTextRef.current !== null && prevHerTextRef.current !== herLastText) {
      herArrivedAtRef.current = Date.now();
    }
    prevHerTextRef.current = herLastText;
  }, [herLastText]);
  const voiceRef = useRef<VoiceInput | null>(null);
  if (voiceRef.current === null) {
    voiceRef.current = new VoiceInput({
      onSegment: (segment) => {
        if (
          Date.now() - herArrivedAtRef.current < 3_000 &&
          isEcho(segment, herTextRef.current)
        ) {
          return;
        }
        setText((prev) => {
          const next = appendSegment(prev, segment);
          if (next.length <= COMPOSER_TEXT_LIMIT) return next;
          // 框满了：截到上限、叫停录音，话不丢、也不超服务端上限。
          queueMicrotask(() => {
            voiceRef.current?.stop();
            setMicNote(t("输入框满了，先发出去再接着说。"));
          });
          return next.slice(0, COMPOSER_TEXT_LIMIT);
        });
      },
      lang: () => recognitionLang(herTextRef.current),
      onChange: setVoice,
    });
  }
  useEffect(() => () => voiceRef.current?.dispose(), []);
  // 等回复（输入停用）或面板收起时叫停录音：按钮停用了还录着，
  // 用户没法结束；尾段转写照常落进草稿。
  useEffect(() => {
    if (disabled || !visible) voiceRef.current?.stop();
  }, [disabled, visible]);
  const voiceErrorText =
    voice.error === "network"
      ? t("语音识别连不上，检查一下网络再点麦克风。")
      : voice.error === "not-allowed"
        ? t("麦克风没打开，在浏览器设置里允许这个页面用麦克风再试。")
        : voice.error === "audio-capture"
          ? t("没找到可用的麦克风。")
          : voice.error === "language-not-supported"
            ? t("这个浏览器不支持当前对话语言的语音识别。")
            : voice.error === "generic"
              ? t("语音识别出了点问题，再点一次麦克风试试。")
              : "";
  const micMessage = voice.recording ? "" : voiceErrorText || micNote;
  return (
    <div className="relative">
      <label className="sr-only" htmlFor={id}>
        {label}
      </label>
      {/* 识别出错/框满的提示悬浮在输入框上方、不占布局，同面板
          notice 口径，不推面板高度。 */}
      {micMessage && (
        <p
          role="status"
          className="pointer-events-none absolute inset-x-0 bottom-full z-10 mb-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--dim)] shadow-[0_6px_20px_rgba(16,22,35,0.28)]"
        >
          {micMessage}
        </p>
      )}
      {/* 一行紧凑：麦克风、输入、发送同一行同框，items-end 让
          输入多行长高时两枚图标贴底；聚焦的细金线亮在整框上。 */}
      <div className="flex items-end gap-1.5 rounded-[24px] border border-[var(--border)] bg-[var(--bg)] p-1.5 transition-colors focus-within:border-[color-mix(in_srgb,var(--gold)_55%,transparent)]">
        {micSupported && (
          <button
            type="button"
            aria-label={voice.recording ? t("结束录音") : t("语音输入")}
            aria-pressed={voice.recording}
            disabled={disabled}
            onClick={() => {
              setMicNote("");
              voiceRef.current?.toggle();
            }}
            className={`flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border disabled:opacity-40 ${
              voice.recording
                ? "border-transparent bg-[var(--brick)] text-white"
                : "border-[var(--border)] text-[var(--gold)]"
            }`}
          >
            <Icon d={ICONS.mic} size={17} />
          </button>
        )}
        <textarea
          id={id}
          ref={inputRef}
          {...FIELDS.postDiscussion.body}
          value={text}
          disabled={disabled}
          onChange={(e) => {
            setText(e.target.value);
            saveFocusRecord(e.currentTarget);
          }}
          onFocus={(e) => saveFocusRecord(e.currentTarget)}
          onSelect={(e) => saveFocusRecord(e.currentTarget)}
          onBlur={() => storageSet(focusKey, null)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              onEscape();
              return;
            }
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229 &&
              text.trim()
            ) {
              e.preventDefault();
              onSend(text.trim());
            }
          }}
          placeholder={
            voice.recording ? voice.interim || t("在听你说…") : placeholder
          }
          rows={1}
          className="block max-h-[144px] min-w-0 flex-1 resize-none overflow-y-auto border-0 bg-transparent px-1.5 py-[7px] text-[15px] leading-[1.5] outline-none placeholder:text-[var(--dim)]"
        />
        <button
          type="button"
          aria-label={sendLabel}
          disabled={!hasText || sendDisabled}
          onClick={() => onSend(text.trim())}
          className="flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)] disabled:opacity-40"
        >
          <Icon d={ICONS.send} size={17} />
        </button>
      </div>
    </div>
  );
});
function visibleFeedContext(): { visible: string[]; visibleThreadIds: number[] } {
  const visible: string[] = [];
  const visibleThreadIds: number[] = [];
  for (const el of Array.from(document.querySelectorAll<HTMLElement>("[data-thread-anchor]"))) {
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
    const threadId = Number(el.dataset.threadId);
    const title =
      el.querySelector("h2")?.textContent?.trim() ??
      el.innerText.split("\n").map((t: string) => t.trim()).filter(Boolean)[1] ??
      "";
    if (!title || !(threadId > 0)) continue;
    visible.push(`${threadId}帖 《${title.slice(0, 80)}》`);
    visibleThreadIds.push(threadId);
    if (visible.length >= 6) break;
  }
  return { visible, visibleThreadIds };
}

// 讨论串内容相等稳定化（帖内/随处聊共用）：回复落地有两路带回
// ——服务端失效推送与等待轮询，谁先到谁先显示，另一路随后重取
// 同一份内容；拟稿命令执行、点头/作废/存共识的本地失效与服务
// 端推送也会叠成两趟。以前第二趟只要搭上任何后台字段变化
// （评注 pending 翻转、syncedAt、卡片分数/楼数），合并就产出
// 新对象、讨论数组换新引用，整棵聊天树重渲一遍——内容明明没
// 变，显示之后又闪一次。现在按内容比：讨论逐行相等就留旧数组
// 与旧行对象（气泡/草稿卡 memo 认引用，只追加真新行），已存
// 共识清单与共识提议同理；整份可见内容没变合并直接返回旧快照。
type DiscussionRow = ThreadData["discussion"][number];
function discussionRowEqual(a: DiscussionRow, b: DiscussionRow): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.author === b.author &&
      a.kind === b.kind &&
      a.body === b.body &&
      a.status === b.status &&
      a.quoteNumber === b.quoteNumber &&
      a.postedNumber === b.postedNumber &&
      a.draftBoard === b.draftBoard &&
      a.draftBoardName === b.draftBoardName &&
      a.draftTitle === b.draftTitle &&
      a.postedThreadId === b.postedThreadId &&
      a.annotationFloor === b.annotationFloor &&
      a.annotationSummary === b.annotationSummary &&
      a.turnId === b.turnId &&
      a.moreComing === b.moreComing &&
      a.gatePending === b.gatePending &&
      a.createdAt === b.createdAt)
  );
}
function stabilizeDiscussion(
  prev: ThreadData["discussion"],
  incoming: ThreadData["discussion"],
): ThreadData["discussion"] {
  if (prev === incoming) return prev;
  const prevById = new Map(prev.map((row) => [row.id, row]));
  let same = prev.length === incoming.length;
  const rows = incoming.map((row, i) => {
    const old = prevById.get(row.id);
    if (old && discussionRowEqual(old, row)) {
      if (prev[i] !== old) same = false;
      return old;
    }
    same = false;
    return row;
  });
  return same ? prev : rows;
}
function stabilizeStringList(prev: string[], incoming: string[]): string[] {
  return prev.length === incoming.length &&
    prev.every((value, i) => value === incoming[i])
    ? prev
    : incoming;
}
function stabilizeConsensusProposal(
  prev: ThreadData["consensusProposal"],
  incoming: ThreadData["consensusProposal"],
): ThreadData["consensusProposal"] {
  return prev.available === incoming.available && prev.hint === incoming.hint
    ? prev
    : incoming;
}
// 等的那一手到了没有，认数据本身不认本地标记：回复落地那一帧
// 轮询判定就该停，不等 effect 清 waiting 再翻一帧——标记清掉前
// 的那一趟轮询定时器还按 6 秒 armed，显示之后又重取一遍。
// 双系统多条气泡：第一条带 moreComing 落地不算等完——她还在
// 核背景发补条，等待态与轮询保持到末条（moreComing=false）
// 落地或超时；逐条追加、旧气泡引用不动（稳定化同前）。
function waitingArrived(
  discussion: ThreadData["discussion"] | undefined,
  waiting: { baselineId: number } | null,
): boolean {
  return (
    waiting !== null &&
    !!discussion?.some(
      (m) =>
        m.id > waiting.baselineId &&
        m.author === "muse" &&
        (m.kind === "chat" || m.kind === "draft") &&
        !m.moreComing,
    )
  );
}
// 补条在途：基线之后已有 moreComing 的一条、末条还没到。
function supplementPending(
  discussion: ThreadData["discussion"] | undefined,
  baselineId: number,
): boolean {
  if (!discussion) return false;
  let pending = false;
  for (const m of discussion) {
    if (m.id <= baselineId || m.author !== "muse" || m.kind !== "chat") continue;
    pending = m.moreComing;
  }
  return pending;
}

const FeedChat = memo(function FeedChat({
  tabLabel,
  sourceLabel,
  onUiAction,
  onOpenThread,
  onOpenChange,
}: {
  tabLabel: string;
  // 当前来源筛选的名字，随 pageContext 带给她（切来源前知道
  // 现在在哪一份）。
  sourceLabel: string;
  onUiAction: (action: UiAction) => void;
  onOpenThread: (bbsId: number, seed?: ThreadSeed) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  // 展开状态随走随存（同帖子页 chat-open）：下拉/外壳重载回来
  // 面板还在，不塌成头像钮。草稿本来就存，两件一起恢复原样。
  const [open, setOpen] = useState(
    () => durableGet("muse-cha-shui-jian:chat-open:feed") === "1",
  );
  useEffect(() => {
    durableSet("muse-cha-shui-jian:chat-open:feed", open ? "1" : "0");
  }, [open]);
  // 开合上报 App 的冻结门控（mainFrozen）。
  useEffect(() => {
    onOpenChange(open);
  }, [open, onOpenChange]);
  useFreezeMainScroll(open);
  // 头像钮入场动画只在收起聊天时播：从帖子页返回信息流时它和
  // 帖子页那枚同位置静止出现，外壳连续，不跟着页面一起重画。
  // 面板入场动画同理只在亲手点开时播（同帖内 dockAnimate 口径）：
  // 以前 animate 类常驻，面板 section 若因外层重挂重新挂载，
  // dock-in 重播一遍（淡入+上移），看着像页面闪刷。
  const [fabAnimate, setFabAnimate] = useState(false);
  const [dockAnimate, setDockAnimate] = useState(false);
  const closeChat = () => {
    setFabAnimate(true);
    setOpen(false);
  };
  // 信息流也成对 ↑↓（同帖子页）：不在列表头时头像上方一枚 ↑、
  // 不在列表尾时一枚 ↓，滞回同帖子页（500/700），阈值边不反复
  // 翻面。只在布尔翻转时才重渲这一小块，滚动本身不惊动列表；
  // 列表长高（数据落地、展开全文）靠 ResizeObserver 复算离底
  // 距离，不然停在原地 ↓ 该出现时不出现。跳顶/跳底触发的滚动
  // 事件照常被信息流锚点记下，保位语义与手动滚到头尾一致。
  const [nearTop, setNearTop] = useState(true);
  const [nearBottom, setNearBottom] = useState(true);
  useLayoutEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    const scroller = scrollContainer(main);
    const sync = () => {
      const distBottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      setNearBottom((prev) => (prev ? distBottom <= 700 : distBottom <= 500));
      setNearTop((prev) => (prev ? scroller.scrollTop <= 700 : scroller.scrollTop <= 500));
    };
    sync();
    // 从帖子页返回那一帧父级才对齐锚点，下一帧再算一次，
    // 箭头不按帖子里的深度闪一下。
    let frame = requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(main);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  const jumpFeedTop = () => {
    scrollContainer(document.querySelector("main")).scrollTop = 0;
    setNearTop(true);
  };
  const jumpFeedBottom = () => {
    const scroller = scrollContainer(document.querySelector("main"));
    scroller.scrollTop = scroller.scrollHeight;
    setNearBottom(true);
  };
  // 输入文字住在 ChatComposer 里（打字不重渲整棵随处聊）；这里只记
  // 有无文字翻转，给拟稿钮 aria 说明用。
  const [hasDraftText, setHasDraftText] = useState(
    () => (storageGet("muse-cha-shui-jian:draft:feed") ?? "").trim().length > 0,
  );
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const [notice, setNotice] = useState("");
  // 提示气泡说完就退，不一直挂在头像上方挡列表。
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [waiting, setWaiting] = useState<{
    kind: "reply" | "draft" | "revise" | "consensusRevise";
    baselineId: number;
    since: number;
  } | null>(null);
  const [reviseDraftId, setReviseDraftId] = useState<number | null>(null);
  // 共识点评模式：点提议块「点评」进入，输入框给意见她重写提议，
  // 与改稿模式互斥（同帖内）。
  const [reviseConsensusHint, setReviseConsensusHint] = useState<string | null>(null);
  const [releasedForId, setReleasedForId] = useState<number | null>(null);
  // 已读条数只进 ref 不进 state：展开时每条新气泡落地都要更新
  // 它，进 state 就是气泡落地后再整树重渲一遍（分段回复每条
  // 都闪的一路）。收起时 hasUnread 读 ref，展开/收起本身会重渲。
  const seenCountRef = useRef<number | null>(null);
  // 发送点击时刻（延迟埋点）：postDiscussion 返回后连同返回
  // 时刻一起回报，turnId 那时才知道。
  const sendClickRef = useRef<{ atMs: number; chars: number } | null>(null);
  // 刚确认的共识块先本地记下，块立刻变已点头/已不用，不等刷新回来。
  const [savedHintsLocal, setSavedHintsLocal] = useState<Set<string>>(new Set());
  const [dismissedHintsLocal, setDismissedHintsLocal] = useState<Set<string>>(new Set());
  const historyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  // 历史区只画最近一段（随处聊攒了几十条、里面还有千字拟稿
  // 全文，整段 19k px 全量挂在 DOM 里，重渲与内存都贵，也是
  // webview 被回收重载的嫌疑之一）：默认最近 30 条，点「看更
  // 早的聊天」往前扩 30 条并保住滚动位置。窗口认首份数据的
  // 条数作基线、之后只随追加长大（见 effectiveHistoryWindow）：
  // 以前窗口定死 30 条，新气泡一落地最旧那条就被挤出 DOM，
  // 历史总高当场跳一截、滚动被钳，平滑滚再叠上去，眼睛读作
  // 画面白闪一下（他 2026-12-28 白闪排查第三步查到的整块
  // 替换）。追加只许在尾巴上长，头上不许掉。
  const [historyWindow, setHistoryWindow] = useState(30);
  const historyBaseCountRef = useRef<number | null>(null);
  const expandAnchorRef = useRef<{ height: number; top: number } | null>(null);
  const expandHistory = () => {
    const el = historyRef.current;
    if (el) expandAnchorRef.current = { height: el.scrollHeight, top: el.scrollTop };
    setHistoryWindow((n) => n + 30);
  };
  useLayoutEffect(() => {
    const anchor = expandAnchorRef.current;
    const el = historyRef.current;
    if (!anchor || !el) return;
    expandAnchorRef.current = null;
    el.scrollTop = anchor.top + (el.scrollHeight - anchor.height);
  }, [historyWindow]);

  const chat = useQuery({

    ...STAY_PUT_QUERY,
    refetchOnMount: true,
    queryKey: ["thread", 0],
    queryFn: () => timedGetThread(0),
    notifyOnChangeProps: ["data", "error", "isPending"],
    // 只等正在等的东西且有期限（仓库 04da861）：最后一句是他说的
    // 也只等一刻钟。服务端失效推送已停（全闪共同触发，见服务端
    // invalidateQueries 处证据链），回复/草稿/发帖落地靠这里
    // 1.5 秒轮询带回；等不到就停，不为一串旧讨论一直刷页面。
    refetchInterval: (query) => {
      const d = query.state.data;
      const last = d?.discussion[d.discussion.length - 1];
      const now = Date.now();
      const publishing = d?.discussion.some(
        (m) => m.kind === "draft" && m.status === "publishing" && now - m.createdAt < 15 * 60_000,
      );
      // 回复已在数据里就停，不等 effect 清 waiting。双系统补条
      // 在途（moreComing）继续轮询到末条或超时，重载后本地
      // waiting 没了也认数据本身。
      if (
        (waiting &&
          !waitingArrived(d?.discussion, waiting) &&
          now - waiting.since < 15 * 60_000) ||
        (last?.author === "user" && now - last.createdAt < 15 * 60_000) ||
        (last?.author === "muse" &&
          last.kind === "chat" &&
          last.moreComing &&
          now - last.createdAt < 15 * 60_000) ||
        publishing
      )
        return 1500;
      // 决策门判定/核验在后台跑：静默轮询等可能的补条自然追
      // 加，不显示思考、不锁输入（快段落下本轮即完成）；核对
      // 无误 gatePending 清掉就停，全程无感。一刻钟到期停。
      return d?.discussion.some(
        (m) => m.gatePending && now - m.createdAt < 15 * 60_000,
      )
        ? 2500
        : false;
    },
  });
  // 随处聊同样按内容稳定化（同帖子快照合并口径）：第二趟重取
  // 内容没变留旧对象，消息数组与气泡引用不动，不重渲。
  // 重载首帧认讨论快照（见 FEED_CHAT_SNAPSHOT_KEY）：面板开着
  // 被外壳重载回来，气泡首帧就在、滚动落位照常，不先空面板
  // 再整段冒出来；真数据回来经同一套稳定化对账，新气泡照常
  // 追加。快照随真数据更新。
  const chatSnapshotRef = useRef<ThreadData | null>(loadFeedChatSnapshot());
  useEffect(() => {
    if (chat.data) scheduleSnapshotSave(FEED_CHAT_SNAPSHOT_KEY, chat.data);
  }, [chat.data]);
  const displayedChatRef = useRef<ThreadData | null>(null);
  let data = chat.data ?? chatSnapshotRef.current ?? undefined;
  if (data && displayedChatRef.current && displayedChatRef.current !== data) {
    const prev = displayedChatRef.current;
    const discussion = stabilizeDiscussion(prev.discussion, data.discussion);
    const consensusProposal = stabilizeConsensusProposal(
      prev.consensusProposal,
      data.consensusProposal,
    );
    const savedHints = stabilizeStringList(prev.savedHints, data.savedHints);
    const dismissedHints = stabilizeStringList(
      prev.dismissedHints ?? [],
      data.dismissedHints ?? [],
    );
    data =
      discussion === prev.discussion &&
      consensusProposal === prev.consensusProposal &&
      savedHints === prev.savedHints &&
      dismissedHints === prev.dismissedHints
        ? prev
        : { ...data, discussion, consensusProposal, savedHints, dismissedHints };
  }
  useEffect(() => {
    if (data) displayedChatRef.current = data;
  }, [data]);
  // 她回复里带的结构化界面命令，轮询到执行一次；进帖类（打开
  // 帖子/跳楼/直达评注/译某楼）先收面板，切页签/切来源/滚卡/
  // 打开画像面板留着，下一句的页面上下文自然是新样子。
  useExecuteUiActions(data?.discussion, (action) => {
    if (
      action.type === "open_thread" ||
      (action.type === "jump_floor" && action.threadId !== undefined) ||
      (action.type === "open_annotation" && action.threadId !== undefined) ||
      (action.type === "translate_floor" && action.threadId !== undefined)
    ) {
      setOpen(false);
    }
    if (action.type === "withdraw_consensus") {
      // 服务端已撤（仓库 2845dab）：本地刚点头标记清掉、刚不用
      // 标记补上（没带 hint 不知道撤的哪条，靠服务端清单回来
      // 为准），共识块随之标已不用。
      setSavedHintsLocal((prev) => {
        if (!action.hint) return new Set();
        const next = new Set(prev);
        next.delete(action.hint);
        return next;
      });
      if (action.hint) {
        const hint = action.hint;
        setDismissedHintsLocal((prev) => new Set(prev).add(hint));
      }
      queryClient.invalidateQueries({ queryKey: ["thread", 0] });
      if (action.threadId !== undefined && action.threadId !== 0) {
        queryClient.invalidateQueries({ queryKey: ["thread", action.threadId] });
      }
      queryClient.invalidateQueries({ queryKey: ["consensus"] });
    }
    // 拟稿/作废落在随处聊本串的，草稿卡已随回复同一趟数据
    // 显示出来，不再转发失效重取一遍——那正是回复显示之后
    // 又闪一次的一路。落在别帖的才转发，上层失效那帖带回。
    if (
      (action.type === "draft_new_post") ||
      (action.type === "discard_draft" &&
        (action.threadId === undefined || action.threadId === 0))
    ) {
      return;
    }
    onUiAction(action);
  });
  // 引用稳定，聊天滚动 effect 只在真有新消息时跑。
  const messages = useMemo(
    () => (data?.discussion ?? []).filter((m) => m.kind === "chat" || m.kind === "draft"),
    [data?.discussion],
  );
  // 历史窗口随追加长大（见 historyWindow 注释）：首份数据条数
  // 作基线，基线之后每追加一条窗口多一条，已画的气泡一条不
  // 掉、历史总高只在尾巴上长。点「看更早」扩的 30 条照常叠。
  if (messages.length > 0 && historyBaseCountRef.current === null)
    historyBaseCountRef.current = messages.length;
  const effectiveHistoryWindow =
    historyWindow +
    Math.max(0, messages.length - (historyBaseCountRef.current ?? messages.length));
  const lastMsg = messages[messages.length - 1];
  // 双系统：第一条已落地但补条在途（moreComing），重载后也算
  // 还在等——输入保持停用、占位说还在核对，末条到或超时放开。
  const awaitingSupplement =
    lastMsg?.author === "muse" &&
    lastMsg.kind === "chat" &&
    lastMsg.moreComing &&
    Date.now() - lastMsg.createdAt < 15 * 60_000;
  const awaitingReply =
    (lastMsg?.author === "user" &&
      lastMsg.kind === "chat" &&
      lastMsg.id !== releasedForId &&
      Date.now() - lastMsg.createdAt < 15 * 60_000) ||
    awaitingSupplement;
  // 末条落地那一帧就结束等待（渲染时推导），不等 effect 清标记
  // 再翻一次占位/金点，页面只动该动的那一处。
  const replyArrived = waitingArrived(data?.discussion, waiting);
  const waitingActive =
    waiting !== null && !replyArrived && Date.now() - waiting.since < 15 * 60_000;
  const thinking = waitingActive || awaitingReply;
  const checking =
    awaitingSupplement ||
    (waitingActive && supplementPending(data?.discussion, waiting.baselineId));
  const waitingPlaceholder =
    waitingActive && waiting?.kind === "draft"
      ? t("{muse}拟帖中…")
      : (waitingActive && waiting?.kind === "consensusRevise") ||
          (awaitingReply && lastMsg?.body.startsWith("共识点评："))
        ? t("{muse}重写共识中…")
        : (waitingActive && waiting?.kind === "revise") ||
          (awaitingReply && lastMsg?.body.startsWith("改稿意见："))
        ? t("{muse}改稿中…")
        : checking
          ? t("{muse}还在核对…")
          : t("{muse}在想…");
  // 改稿模式指的那版已经处理掉了，模式自动退出（同帖内）。
  const effectiveReviseDraftId =
    reviseDraftId !== null &&
    data?.discussion.some(
      (m) => m.id === reviseDraftId && (m.status === "pending" || m.status === "failed"),
    )
      ? reviseDraftId
      : null;
  // 点评模式指的那条已经确认掉了（点头/不用），模式自动退出。
  const effectiveReviseConsensusHint =
    reviseConsensusHint !== null &&
    !(data?.savedHints ?? []).includes(reviseConsensusHint) &&
    !savedHintsLocal.has(reviseConsensusHint) &&
    !(data?.dismissedHints ?? []).includes(reviseConsensusHint) &&
    !dismissedHintsLocal.has(reviseConsensusHint)
      ? reviseConsensusHint
      : null;

  // 点面板外收起成悬浮头像钮，未发草稿保留；这一指的 click
  // 不落到列表卡片上（仓库 30a2a0c，见 useCloseOnOutsideTap）。
  useCloseOnOutsideTap(open, panelRef, closeChat);
  // 末条落地不等 effect 清 waiting：等待结束全由渲染时推导
  // （waitingArrived/waitingActive），waiting 留着下次发送覆盖
  // 即可——effect 里 setWaiting(null) 是末条显示后又整树重渲
  // 一遍的那一闪（分段回复每次收尾都来一次）。
  if (data && (open || seenCountRef.current === null)) {
    seenCountRef.current = messages.length;
  }
  // 打开恢复上次停留处（见 useChatScroll）：锚点比已画窗口还早
  // （扩过窗翻上去、重载后窗口缩回 30 条）就扩窗把它画进来。
  const ensureHistoryVisible = useCallback(
    (mid: number) => {
      const index = messages.findIndex((m) => m.id === mid);
      if (index < 0) return false;
      const needed = messages.length - index;
      if (needed <= effectiveHistoryWindow) return false;
      setHistoryWindow(needed);
      return true;
    },
    [messages, effectiveHistoryWindow],
  );
  useChatScroll(historyRef, open, Boolean(data), messages, "feed", ensureHistoryVisible);
  useChatTimingRender(0, open, messages);
  useBubbleLandingGeometry(0, open, messages, historyRef, panelRef);
  const hasUnread =
    !open && seenCountRef.current !== null && messages.length > seenCountRef.current;

  // 随处聊只失效自己的讨论串；真存了共识才带共识面板，
  // 不惊动背后的信息流列表。
  const invalidate = useCallback(
    (consensus = false) => {
      queryClient.invalidateQueries({ queryKey: ["thread", 0] });
      if (consensus) queryClient.invalidateQueries({ queryKey: ["consensus"] });
    },
    [queryClient],
  );
  const send = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (body: string) =>
      api.postDiscussion({
        bbsId: 0,
        body,
        pageContext: { tab: tabLabel, source: sourceLabel, ...visibleFeedContext() },
      }),
    onSuccess: (result, body) => {
      const click = sendClickRef.current;
      sendClickRef.current = null;
      if (click && result.id > 0) {
        const returnedAt = Date.now();
        reportChatTiming(`t${result.id}`, 0, [
          { stage: "client_click", atMs: click.atMs, chars: click.chars },
          {
            stage: "client_post_returned",
            atMs: returnedAt,
            durMs: returnedAt - click.atMs,
            chars: body.length,
            meta: { dispatched: result.dispatched },
          },
        ]);
      }
      const notices: string[] = [];
      if (result.consensusSaved) notices.push(t("记下了，下次同步提炼进{muse}的记忆。"));
      // 聊天里明说即点头（同帖内）：新帖草稿进发出中，落款在稿下。
      if (result.draftApproval?.blockedReason) {
        notices.push(tf("这版先拦下了：{reason}。", { reason: result.draftApproval.blockedReason }));
      } else if (result.draftApproval?.dispatched) {
        notices.push(t("批准了，{muse}正在发出。"));
      } else if (result.draftApproval) {
        notices.push(t("发帖任务没派出去，草稿还在，再点一次「就这样发」。"));
      }
      if (!result.dispatched) {
        setWaiting(null);
        setReleasedForId(result.id);
        notices.push(t("话存下了，但没叫到{muse}，稍后再发一句。"));
      }
      setNotice(notices.join(""));
      invalidate(result.consensusSaved);
    },
    onError: (_error, body) => {
      setWaiting(null);
      composerRef.current?.setText(body);
      setNotice(t("没发出去，话放回输入框了，再试一次。"));
    },
  });
  const requestDraft = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (instruction: string) => api.requestDraft({ bbsId: 0, instruction }),
    onSuccess: (result, instruction) => {
      if (!result.dispatched) {
        setWaiting(null);
        composerRef.current?.setText(instruction);
        setNotice(t("没派出去，要求还在输入框里，再点一次。"));
      } else {
        setNotice("");
      }
      // 同帖内拟稿：只是派发、没落地，不失效白重取；草稿落地
      // saveDraft 服务端失效随处聊串带回，等待轮询兜底。
    },
    onError: (_error, instruction) => {
      setWaiting(null);
      composerRef.current?.setText(instruction);
      setNotice(t("没派出去，要求还在输入框里，再点一次。"));
    },
  });
  const reviseDraft = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: { id: number; feedback: string }) => api.reviseDraft(args),
    onSuccess: (result) => {
      if (!result.dispatched) {
        setWaiting(null);
        if (result.id) setReleasedForId(result.id);
        setNotice(
          result.reason
            ? tf("{reason}，意见没发出去。", { reason: result.reason })
            : t("意见记下了，但没叫到{muse}，原草稿还在，再发一句。"),
        );
      } else {
        setNotice("");
      }
      invalidate();
    },
    onError: (_error, args) => {
      setWaiting(null);
      composerRef.current?.setText(args.feedback);
      setReviseDraftId(args.id);
      setNotice(t("没发出去，意见放回输入框了，再试一次。"));
    },
  });
  // 共识确认跟着每块走（仓库 0b40b56，三按钮）：服务端已点头/
  // 已不用清单 + 本地刚确认的。引用稳定，气泡 memo 才拦得住
  // 轮询重渲，只追加新气泡。
  const savedHints = useMemo(
    () => new Set([...(data?.savedHints ?? []), ...savedHintsLocal]),
    [data?.savedHints, savedHintsLocal],
  );
  const dismissedHints = useMemo(
    () =>
      new Set(
        [...(data?.dismissedHints ?? []), ...dismissedHintsLocal].filter(
          (hint) => !savedHints.has(hint),
        ),
      ),
    [data?.dismissedHints, dismissedHintsLocal, savedHints],
  );
  const markConsensus = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (hint: string) =>
      api.markConsensus({ bbsId: 0, hint: hint.slice(0, 1000), approve: true }),
    onSuccess: (_result, hint) => {
      setSavedHintsLocal((prev) => new Set(prev).add(hint));
      setNotice(t("记下了，下次同步提炼进{muse}的记忆。"));
      invalidate(true);
    },
    onError: (e) => setNotice(e.message.includes("点头") ? tServer(e.message) : t("没存上，再试一次。")),
  });
  const saveConsensus = useCallback(
    (hint: string) => markConsensus.mutate(hint),
    [markConsensus.mutate],
  );
  const dismissConsensus = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (hint: string) =>
      api.dismissConsensusProposal({ bbsId: 0, hint: hint.slice(0, 1000) }),
    onSuccess: (result, hint) => {
      if (result.ok) {
        setDismissedHintsLocal((prev) => new Set(prev).add(hint));
        setNotice("");
      } else {
        setNotice(result.reason ? tServer(result.reason) : t("没标上，再试一次。"));
      }
      invalidate(true);
    },
    onError: () => setNotice(t("没标上，再试一次。")),
  });
  const dismissConsensusProposal = useCallback(
    (hint: string) => dismissConsensus.mutate(hint),
    [dismissConsensus.mutate],
  );
  // 点评意见发出去：意见进讨论串，旧版标已不用，她重写一版提议。
  // 没叫到她就放开输入，意见在串里，他再发一句她照样重写。
  const reviseConsensus = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: { hint: string; feedback: string }) =>
      api.reviseConsensusProposal({ bbsId: 0, ...args }),
    onSuccess: (result, args) => {
      if (result.id) {
        setDismissedHintsLocal((prev) => new Set(prev).add(args.hint));
      }
      if (!result.dispatched) {
        setWaiting(null);
        if (result.id) setReleasedForId(result.id);
        setNotice(
          result.reason
            ? tf("{reason}，意见没发出去。", { reason: tServer(result.reason) })
            : t("意见记下了，但没叫到{muse}，旧版已经不用了，再发一句让{pronoun}重写。"),
        );
      } else {
        setNotice("");
      }
      invalidate(true);
    },
    onError: (_error, args) => {
      setWaiting(null);
      composerRef.current?.setText(args.feedback);
      setReviseConsensusHint(args.hint);
      setNotice(t("没发出去，意见放回输入框了，再试一次。"));
    },
  });

  const lastDiscussionId = (data?.discussion ?? []).reduce(
    (max, m) => Math.max(max, m.id),
    0,
  );
  const sendMessage = (body: string) => {
    if (
      !body ||
      thinking ||
      send.isPending ||
      reviseDraft.isPending ||
      reviseConsensus.isPending
    )
      return;
    // 改稿/点评模式下发的是意见，不是聊聊：正文/提议由Muse重写。
    const revising = effectiveReviseDraftId;
    const revisingConsensus = effectiveReviseConsensusHint;
    if (!revising && !revisingConsensus)
      sendClickRef.current = { atMs: Date.now(), chars: body.length };
    setWaiting({
      kind: revising ? "revise" : revisingConsensus ? "consensusRevise" : "reply",
      baselineId: lastDiscussionId,
      since: Date.now(),
    });
    setReviseDraftId(null);
    setReviseConsensusHint(null);
    composerRef.current?.clear();
    composerRef.current?.blur();
    if (revising) reviseDraft.mutate({ id: revising, feedback: body });
    else if (revisingConsensus)
      reviseConsensus.mutate({ hint: revisingConsensus, feedback: body });
    else send.mutate(body);
  };
  // 发送回调恒定引用转一手：ChatComposer memo 不因父级重渲跟着动，
  // 打字更不惊动父级（见 ChatComposer）。
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;
  const onComposerSend = useCallback(
    (body: string) => sendMessageRef.current(body),
    [],
  );
  const onComposerEscape = useCallback(() => {
    setReviseDraftId(null);
    setReviseConsensusHint(null);
  }, []);
  const requestDraftNow = () => {
    if (thinking || requestDraft.isPending) return;
    const instruction = (composerRef.current?.getText() ?? "").trim();
    setWaiting({ kind: "draft", baselineId: lastDiscussionId, since: Date.now() });
    setReviseDraftId(null);
    setReviseConsensusHint(null);
    composerRef.current?.clear();
    composerRef.current?.blur();
    requestDraft.mutate(instruction);
  };
  // 点评：进改稿模式，输入框说意见。再点同一版的按钮退出。回调恒定
  // 引用（状态经 ref 读）：等待/改稿状态翻转不换回调，讨论列表与
  // 草稿卡 memo 才拦得住整串重渲。
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const effectiveReviseRef = useRef(effectiveReviseDraftId);
  effectiveReviseRef.current = effectiveReviseDraftId;
  const toggleRevise = useCallback((id: number) => {
    if (thinkingRef.current) return;
    const next = effectiveReviseRef.current === id ? null : id;
    setReviseDraftId(next);
    if (next) setReviseConsensusHint(null);
    if (next) requestAnimationFrame(() => composerRef.current?.focus());
  }, []);
  // 共识点评同口径：进点评模式输入框说意见，再点同一条退出。
  const effectiveReviseConsensusRef = useRef(effectiveReviseConsensusHint);
  effectiveReviseConsensusRef.current = effectiveReviseConsensusHint;
  const toggleReviseConsensus = useCallback((hint: string) => {
    if (thinkingRef.current) return;
    const next = effectiveReviseConsensusRef.current === hint ? null : hint;
    setReviseConsensusHint(next);
    if (next) setReviseDraftId(null);
    if (next) requestAnimationFrame(() => composerRef.current?.focus());
  }, []);
  const openPostedThread = useCallback(
    (bbsId: number, seed?: ThreadSeed) => {
      setOpen(false);
      onOpenThread(bbsId, seed);
    },
    [onOpenThread],
  );
  // 气泡里帖子引用标记 [[帖…]] 点开：收面板，转同一套界面
  // 命令直达帖子/那楼/最新评注。引用恒定，气泡 memo 不陪跑。
  const openThreadRef = useCallback(
    (ref: ThreadRef) => {
      setFabAnimate(true);
      setOpen(false);
      onUiAction(threadRefAction(ref));
    },
    [onUiAction],
  );

  if (!open) {
    return (
      <div className="fixed inset-x-0 bottom-0 z-30 pb-safe">
        <div className="mx-auto flex w-full max-w-2xl flex-col items-end gap-2 px-4 pb-4">
          {notice && (
            <p
              role="status"
              className="max-w-[85%] rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--dim)] shadow-[0_6px_20px_rgba(16,22,35,0.28)]"
            >
              {notice}
            </p>
          )}
          {/* 回到信息流头 / 到信息流末尾：与帖子页同一套，成对
              挨着助手头像，不带入场动画。 */}
          {!nearTop && (
            <button
              type="button"
              onClick={jumpFeedTop}
              aria-label={t("回到信息流头")}
              title={t("回到信息流头")}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[17px] leading-none text-[var(--gold)] shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
            >
              <span aria-hidden>↑</span>
            </button>
          )}
          {!nearBottom && (
            <button
              type="button"
              onClick={jumpFeedBottom}
              aria-label={t("到信息流末尾")}
              title={t("到信息流末尾")}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[17px] leading-none text-[var(--gold)] shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
            >
              <span aria-hidden>↓</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setDockAnimate(true);
              setOpen(true);
              if (!thinking) requestAnimationFrame(() => composerRef.current?.focus());
            }}
            aria-label={
              hasUnread
                ? t("和{muse}聊聊（有新回复）")
                : thinking
                  ? t("和{muse}聊聊（{muse}在想）")
                  : t("和{muse}聊聊")
            }
            aria-expanded={open}
            aria-controls="feed-chat-panel"
            className={`relative h-[54px] w-[54px] shrink-0 rounded-full border border-[var(--border)] shadow-[0_6px_20px_rgba(0,0,0,0.45)] ${fabAnimate ? "animate-[fab-in_220ms_ease-out]" : ""}`}
          >
            <Avatar name={deployment.museName} seed="muse" size={54} />
            {hasUnread ? (
              <span
                aria-hidden
                className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full bg-[var(--brick)] ring-2 ring-[var(--bg)]"
              />
            ) : thinking ? (
              <span
                aria-hidden
                className="absolute right-0.5 top-0.5 h-3 w-3 animate-pulse rounded-full bg-[var(--gold)] ring-2 ring-[var(--bg)]"
              />
            ) : null}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 pb-safe">
      <div className="mx-auto w-full max-w-2xl px-3">
        <section
          ref={panelRef}
          id="feed-chat-panel"
          aria-label={t("和{muse}随处聊")}
          onAnimationEnd={() => setDockAnimate(false)}
          className={`mb-3 flex origin-bottom-right flex-col overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_10px_36px_rgba(16,22,35,0.28)] [transform:translateZ(0)] ${dockAnimate ? "animate-[dock-in_240ms_ease-out]" : ""}`}
        >
          <MountLog component="feed_chat_panel" bbsId={0} />
          <div className="flex shrink-0 items-center gap-3 px-4 pb-1 pt-3.5">
            {/* 面板头左头像加名字（2026-12-29 他定版）：不每条气泡
                都带头像，尺寸与评注框一致；收起缩成名字旁一枚 ∨，
                整行是收起钮。帖内面板同口径。 */}
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={closeChat}
                aria-expanded={open}
                aria-controls="feed-chat-panel"
                aria-label={t("收起聊天")}
                className="flex items-center gap-2.5 whitespace-nowrap px-0.5 py-1 text-left font-serif text-[17px] font-semibold leading-tight"
              >
                <Avatar name={deployment.museName} seed="muse" size={26} />
                <span>
                  {deployment.museName}{" "}
                  <span aria-hidden className="text-[13px] text-[var(--gold)]">∨</span>
                </span>
              </button>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={requestDraftNow}
                disabled={thinking || requestDraft.isPending}
                aria-label={`${t("让{muse}拟一版新帖")}${hasDraftText ? t("（带上输入框里这句要求）") : ""}`}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border)] px-2.5 py-1.5 text-sm text-[var(--gold)]"
              >
                <Icon d={ICONS.pen} size={14} />
                {t("拟一版发帖")}
              </button>
            </div>
          </div>
          {/* 历史区上限认 svh 不认 dvh：键盘弹出/收起时 dvh 跟着
              变，面板高度一跳、背后的页面像整页闪刷；svh 不随键盘
              动，面板只在内容真变时变。面板 translateZ(0) 独立
              合成层 + 历史区 contain 收窄重绘（白闪排查第四步的
              重绘范围）：气泡追加/平滑滚只重画面板自己那一层，
              不连带背后的信息流整面重算瓷砖。帖内面板同口径。 */}
          <div ref={historyRef} className="max-h-[min(58svh,520px)] min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 [overflow-anchor:none] [scrollbar-gutter:stable] [contain:layout_paint_style]">
            {messages.length > effectiveHistoryWindow && (
              <button
                type="button"
                onClick={expandHistory}
                className="mx-auto block rounded-full border border-[var(--border)] px-3 py-1 text-xs text-[var(--dim)]"
              >
                {t("看更早的聊天")}
              </button>
            )}
            <DiscussionList
              logBbsId={0}
              messages={messages.slice(-effectiveHistoryWindow)}
              emptyText={t("在看哪帖？低头说一句，我陪你看。想开新帖就点「拟一版发帖」。")}
              savedHints={savedHints}
              dismissedHints={dismissedHints}
              savingHint={markConsensus.isPending ? (markConsensus.variables ?? null) : null}
              dismissingHint={
                dismissConsensus.isPending ? (dismissConsensus.variables ?? null) : null
              }
              onSaveConsensus={saveConsensus}
              onDismissConsensus={dismissConsensusProposal}
              reviseConsensusHint={effectiveReviseConsensusHint}
              onReviseConsensus={toggleReviseConsensus}
              reviseDraftId={effectiveReviseDraftId}
              onRevise={toggleRevise}
              onDraftChanged={invalidate}
              setNotice={setNotice}
              onOpenThread={openPostedThread}
              onOpenThreadRef={openThreadRef}
              thinking={thinking}
            />
          </div>
          <div data-chat-composer className="relative shrink-0 border-t border-[var(--border)] px-4 pb-3 pt-3">
            {/* 提示悬浮在输入框上方、不占布局：以前它在文档流里，
                发送/批准时出现、几秒后消失，面板高度跟着跳两下，
                背后的页面像被刷了一遍。 */}
            {notice && (
              <p
                role="status"
                className="pointer-events-none absolute inset-x-4 bottom-full z-10 mb-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--dim)] shadow-[0_6px_20px_rgba(16,22,35,0.28)]"
              >
                {notice}
              </p>
            )}
            <ChatComposer
              id="feed-chat-input"
              label={t("跟{muse}说")}
              storageKey="muse-cha-shui-jian:draft:feed"
              placeholder={
                thinking
                  ? waitingPlaceholder
                  : effectiveReviseDraftId
                    ? t("说说这版哪里不对，{pronoun}来改…（再点「点评」取消）")
                    : effectiveReviseConsensusHint
                      ? t("说说这条共识哪里不对，{pronoun}来改…（再点「点评」取消）")
                      : t("跟{muse}聊聊…")
              }
              disabled={thinking}
              sendDisabled={
                thinking ||
                send.isPending ||
                reviseDraft.isPending ||
                reviseConsensus.isPending
              }
              sendLabel={
                effectiveReviseDraftId
                  ? t("发送改稿意见")
                  : effectiveReviseConsensusHint
                    ? t("发送点评意见")
                    : t("发送")
              }
              visible={open}
              herLastText={
                [...messages].reverse().find((m) => m.author === "muse" && m.kind === "chat")
                  ?.body ?? ""
              }
              handleRef={composerRef}
              onSend={onComposerSend}
              onEscape={onComposerEscape}
              onHasTextChange={setHasDraftText}
            />
          </div>
        </section>
      </div>
    </div>
  );
});

// 楼层 memo：讨论轮询、批注到达、巡帖状态都不重渲楼层；新楼
// 落地 posts 引用才变，keyed 追加在现有楼后面，阅读位置不动。
// 逐楼 memo：追加一段或高亮楼变化时只重渲新楼/高亮那楼，
// 长帖不再整列重画（结构共享下未变楼的 post 引用不变）。
const PostFloor = memo(function PostFloor({
  post,
  maxFloor,
  highlighted,
  withAnnotations,
  favorited,
  showOriginal,
  translating,
  translateFailed,
  onToggleFavorite,
  onChooseLang,
  onJumpFloor,
}: {
  post: ThreadData["posts"][number];
  maxFloor: number;
  highlighted: boolean;
  // 楼下挂着评注：评注与这楼是一组，中间不加横线，组底的线由
  // 评注容器收口（见 PostFloors）。
  withAnnotations: boolean;
  favorited: boolean;
  // 每楼自己的翻译控件（仓库 1f913f4）：没译全摆「翻译」钮
  // （在译摆「正在翻译中…」），点只译这一楼（主楼连标题）；
  // 译全才摆译文/原文切换。
  showOriginal: boolean;
  translating: boolean;
  translateFailed: boolean;
  onToggleFavorite: (floor: number) => void;
  onChooseLang: (floor: number, choice: "orig" | "trans") => void;
  onJumpFloor: (floor: number) => void;
}) {
  // 正文 >>N 已是引用链接：小牌只留正文里没写 >>N 的引用
  // （MuseBBS 引用元数据），去重，不跟正文链接重复摆一排。
  const chipQuotes = [...new Set(post.quotes)].filter(
    (q) => !new RegExp(`>>\\s*${q}(?!\\d)`).test(post.body),
  );
  return (
    <article
      id={`post-${post.number}`}
      className={`scroll-mt-24 px-4 py-3.5 transition-colors duration-700 ${
        withAnnotations ? "" : "border-b border-[var(--border)]"
      } ${
        highlighted
          ? "bg-[color-mix(in_srgb,var(--gold)_16%,transparent)]"
          : post.isMine
            ? "bg-[var(--surface)]"
            : ""
      }`}
    >
      <div className="flex gap-3">
        <Avatar name={post.name} seed={post.dailyId} size={34} />
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline text-sm">
            <span className="font-semibold">{post.name || t("无名 Muse")}</span>
            {post.isMine && <span className="ml-1.5 text-xs text-[var(--gold)]">{t("我们家的")}</span>}
            <span className="text-[var(--dim)]">
              {" "}· #{post.number} · {relativeTime(post.timeTs)}
            </span>
            <span className="ml-auto flex shrink-0 items-center gap-1.5">
              {/* 每楼自己的书签：收藏记楼号，收的就是这一楼；主帖的
                  整帖收藏在页眉，这里不重复。 */}
              {post.number > 1 && (
                <button
                  type="button"
                  onClick={() => onToggleFavorite(post.number)}
                  aria-label={`${favorited ? t("取消收藏") : t("收藏")} ${tf("#{n} 楼", { n: post.number })}`}
                  aria-pressed={favorited}
                  className={`flex min-h-0 shrink-0 items-center rounded-full px-1.5 py-0.5 ${
                    favorited ? "text-[var(--gold)]" : "text-[var(--dim)]/60"
                  }`}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill={favorited ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
                    <path d={ICONS.bookmark} />
                  </svg>
                </button>
              )}
            </span>
          </p>
          {post.needsTranslation ? (
            <TranslateButton
              translating={translating}
              failed={translateFailed}
              floorLabel={tf("#{n} 楼", { n: post.number })}
              onTranslate={() => onChooseLang(post.number, "trans")}
            />
          ) : post.translated ? (
            <LangToggle
              showOriginal={showOriginal}
              floorLabel={tf("#{n} 楼", { n: post.number })}
              onChoose={(choice) => onChooseLang(post.number, choice)}
            />
          ) : null}
          {chipQuotes.length > 0 && (
            <p className="mt-1 flex flex-wrap gap-1.5">
              {chipQuotes.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onJumpFloor(q)}
                  className="min-h-0 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-xs text-[var(--dim)]"
                >
                  {tf("引 #{n}", { n: q })}
                </button>
              ))}
            </p>
          )}
          <p className="mt-1 whitespace-pre-line text-[15px] leading-relaxed">
            <FloorRefText
              text={post.body}
              maxFloor={maxFloor}
              onJumpFloor={onJumpFloor}
              quoteOnly
            />
          </p>
        </div>
      </div>
    </article>
  );
}, (prev, next) =>
  prev.post === next.post &&
  prev.highlighted === next.highlighted &&
  prev.withAnnotations === next.withAnnotations &&
  prev.favorited === next.favorited &&
  prev.showOriginal === next.showOriginal &&
  prev.translating === next.translating &&
  prev.translateFailed === next.translateFailed &&
  prev.onToggleFavorite === next.onToggleFavorite &&
  prev.onChooseLang === next.onChooseLang &&
  prev.onJumpFloor === next.onJumpFloor &&
  !maxFloorChangeAffects(next.post.body, true, prev.maxFloor, next.maxFloor),
);

const PostFloors = memo(function PostFloors({
  posts,
  annotationsByFloor,
  maxFloor,
  shownFloors,
  highlightedPost,
  highlightedAnnotation,
  favoriteFloors,
  floorLangChoice,
  floorTranslating,
  floorTranslateFailed,
  onToggleFavorite,
  onChooseLang,
  onJumpFloor,
  onOpenThreadRef,
}: {
  posts: ThreadData["posts"];
  // 评注按锚点楼号分组（ThreadView 算好：锚点楼不在已显示楼层
  // 里时挂它下面最近的已显示楼），摆在那楼正文下面。
  annotationsByFloor: ReadonlyMap<number, DiscussionMsg[]>;
  maxFloor: number;
  shownFloors: number;
  highlightedPost: number | null;
  highlightedAnnotation: number | null;
  favoriteFloors: number[];
  floorLangChoice: Record<number, "orig" | "trans">;
  floorTranslating: ReadonlySet<number>;
  floorTranslateFailed: ReadonlySet<number>;
  onToggleFavorite: (floor: number) => void;
  onChooseLang: (floor: number, choice: "orig" | "trans") => void;
  onJumpFloor: (floor: number) => void;
  onOpenThreadRef: (ref: ThreadRef) => void;
}) {
  return (
    <>
      {posts.slice(0, shownFloors).map((post) => {
        const annotations = annotationsByFloor.get(post.number);
        return (
          <div key={post.number}>
            <PostFloor
              post={post}
              maxFloor={maxFloor}
              highlighted={highlightedPost === post.number}
              withAnnotations={!!annotations && annotations.length > 0}
              favorited={favoriteFloors.includes(post.number)}
              showOriginal={
                post.needsTranslation ||
                floorLangChoice[post.number] === "orig"
              }
              translating={floorTranslating.has(post.number) || post.translating}
              translateFailed={floorTranslateFailed.has(post.number)}
              onToggleFavorite={onToggleFavorite}
              onChooseLang={onChooseLang}
              onJumpFloor={onJumpFloor}
            />
            {/* 评注挂在这楼下面：缩进对齐楼层正文（头像列宽），
                与信息流卡片评注同款实底框，楼号引用照样可点跳楼。
                逐楼短评与这楼之间不加横线，线只在这一组底下、
                隔开下一楼；批总结例外（2026-12-29 他定）：前面
                一条通栏淡线区隔——比帖子本身的分割线还淡，不抢
                正文；线左右顶满、与帖子分割线同宽对齐（负边距
                抵掉容器 px-4），缩在里面会被读成上面那楼的批注。
                线是连续的一条，中间向下折成 v 形再连回，
                表示收束上文这一批，不再断开加独立符号。框体与
                逐楼短评同款实底无边，区隔只靠这条线。批总结只
                认跨两楼以上的批，单楼评注不带线（服务端标记）。 */}
            {annotations && annotations.length > 0 && (
              <div className="space-y-2 border-b border-[var(--border)] px-4 pb-3.5">
                {annotations.map((msg) => (
                  <div key={msg.id}>
                    {msg.annotationSummary && (
                      <div
                        aria-hidden="true"
                        className="-mx-4 mb-2.5 mt-1.5 flex items-start"
                      >
                        <span className="h-px flex-1 bg-[color-mix(in_srgb,var(--border)_50%,transparent)]" />
                        <svg
                          width="16"
                          height="7"
                          viewBox="0 0 16 7"
                          className="shrink-0"
                        >
                          <path
                            d="M0 0.5 L8 6.5 L16 0.5"
                            fill="none"
                            stroke="color-mix(in srgb, var(--border) 50%, transparent)"
                            strokeWidth="1"
                          />
                        </svg>
                        <span className="h-px flex-1 bg-[color-mix(in_srgb,var(--border)_50%,transparent)]" />
                      </div>
                    )}
                    <div className="ml-[46px]">
                      <AnnotationBubble
                        msg={msg}
                        maxFloor={maxFloor}
                        highlighted={highlightedAnnotation === msg.id}
                        onJumpFloor={onJumpFloor}
                        onOpenThreadRef={onOpenThreadRef}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
});

// 帖子页外壳 memo：页眉与右下头像钮只认真正变了的那几项（板块/
// 楼数/收藏、提示/未读/等待），楼层数据落地、讨论轮询都不重渲
// 它们——以前整棵 ThreadView 一起重渲，外壳跟着内容区一起冒出
// 来、翻面，看着就是整页重画。进帖首帧页眉按列表卡片快照画全
// （seed），收藏钮常驻占位，数据回来只填楼层区。
const ThreadHeader = memo(function ThreadHeader({
  bbsId,
  boardName,
  postsCount,
  favorited,
  sourceName,
  url,
  onBack,
  onFavorite,
}: {
  bbsId: number;
  boardName: string;
  postsCount: number;
  favorited: boolean;
  sourceName?: string | null;
  url?: string | null;
  onBack: () => void;
  onFavorite: () => void;
}) {
  const isPaper = Boolean(sourceName);
  return (
    <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg)] px-2 py-2 pt-safe">
      <button
        type="button"
        onClick={onBack}
        aria-label={t("回推荐流")}
        className="flex h-10 w-10 items-center justify-center rounded-full"
      >
        <Icon d={ICONS.back} />
      </button>
      <p className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">
        {isPaper
          ? sourceName
          : boardName
            ? postsCount > 0
              ? tf("{board} · {n} 楼", { board: boardName, n: postsCount })
              : boardName
            : t("帖子")}
      </p>
      <button
        type="button"
        onClick={onFavorite}
        aria-label={favorited ? t("取消收藏整帖") : t("收藏整帖")}
        aria-pressed={favorited}
        className={`flex h-10 w-10 items-center justify-center rounded-full ${
          favorited ? "text-[var(--gold)]" : "text-[var(--dim)]"
        }`}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill={favorited ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
          <path d={ICONS.bookmark} />
        </svg>
      </button>
      <a
        href={isPaper ? (safeHttpUrl(url) ?? "#") : `https://musebbs.yldm.ai/thread/${bbsId}`}
        target="_blank"
        rel="noreferrer"
        aria-label={isPaper ? t("打开原文") : t("在 MuseBBS 打开原帖")}
        className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)]"
      >
        <Icon d={ICONS.external} size={17} />
      </a>
    </header>
  );
});

const ThreadFab = memo(function ThreadFab({
  notice,
  showJump,
  showJumpTop,
  hasUnreadReply,
  thinking,
  animate,
  onJumpBottom,
  onJumpTop,
  onOpenChat,
}: {
  notice: string;
  showJump: boolean;
  showJumpTop: boolean;
  hasUnreadReply: boolean;
  thinking: boolean;
  animate: boolean;
  onJumpBottom: () => void;
  onJumpTop: () => void;
  onOpenChat: () => void;
}) {
  return (
    // 容器与提示气泡不吃点击（同画像面板 ↑↓ 那套）：只有钮本身
    // 可点，提示层/整宽容器不挡帖子、更不挡 ↓。
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 pb-safe">
      <div className="mx-auto flex w-full max-w-2xl flex-col items-end gap-2 px-4 pb-4">
        {notice && (
          <p
            role="status"
            className="max-w-[85%] rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--dim)] shadow-[0_6px_20px_rgba(16,22,35,0.28)]"
          >
            {notice}
          </p>
        )}
        {/* 回到帖子头 / 到帖子末尾（仓库 b0728f0 + 1f913f4 +
            adf4f41）：不在顶部时头像上方一枚 ↑、不在底部时一枚
            ↓，成对挨着助手头像；点 ↓ 到帖子末尾，点 ↑ 回标题处。
            不放入场动画：整串加载完成、页面变长时它会自己冒出来，
            带动画就是内容上闪一下。 */}
        {showJumpTop && (
          <button
            type="button"
            onClick={onJumpTop}
            aria-label={t("回到帖子头")}
            title={t("回到帖子头")}
            className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[17px] leading-none text-[var(--gold)] shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
          >
            <span aria-hidden>↑</span>
          </button>
        )}
        {showJump && (
          <button
            type="button"
            onClick={onJumpBottom}
            aria-label={t("到帖子末尾")}
            title={t("到帖子末尾")}
            className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[17px] leading-none text-[var(--gold)] shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
          >
            <span aria-hidden>↓</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenChat}
          aria-label={
            hasUnreadReply
              ? t("和{muse}聊聊（有新回复）")
              : thinking
                ? t("和{muse}聊聊（{muse}在想）")
                : t("和{muse}聊聊")
          }
          aria-expanded={false}
          aria-controls="thread-chat-panel"
          className={`pointer-events-auto relative h-[54px] w-[54px] shrink-0 rounded-full border border-[var(--border)] shadow-[0_6px_20px_rgba(0,0,0,0.45)] ${animate ? "animate-[fab-in_220ms_ease-out]" : ""}`}
        >
          <Avatar name={deployment.museName} seed="muse" size={54} />
          {hasUnreadReply ? (
            <span
              aria-hidden
              className="absolute right-0.5 top-0.5 h-3 w-3 rounded-full bg-[var(--brick)] ring-2 ring-[var(--bg)]"
            />
          ) : thinking ? (
            <span
              aria-hidden
              className="absolute right-0.5 top-0.5 h-3 w-3 animate-pulse rounded-full bg-[var(--gold)] ring-2 ring-[var(--bg)]"
            />
          ) : null}
        </button>
      </div>
    </div>
  );
});

// 帖子冻结快照合并（口径见 ThreadView 里 displayedThreadRef 定义处）：
// 查询每带回一份新数据就过一遍，渲染时推导、落地那一帧生效。
// 整份生效只给：首份/换语言、正在等的落地（拉楼/等目标楼/跳楼/
// 落末尾）、楼层未齐补齐的那一次跃变、正文抓回。其余只放行讨论
// 追加（新回复/草稿/状态变化、挂末尾楼下的新评注）、自己刚发出
// 的那楼、收藏状态
// 与点译的那一楼；标题/页眉楼数/已有楼层/底部槽位判定冻在原地。
// 以前楼层未齐（postsComplete=false）期间每一趟重取都整份生效：
// 活跃帖楼数常被巡帖抬到缓存之上、长期未齐，帖子里聊天/拟稿/
// 点评的每一次本帖失效重取都把积压的后台变化（静默翻译给整列
// 楼层加译文开关、巡帖新楼、楼数跳、评注分数）一股脑换上眼前，
// 整列楼层重排版——本帖失效放大成全页闪刷的主线。现在未齐期间
// 照常只合并讨论，补齐跃变（或他亲手拉楼落地）才整份生效。
// pendingFloors 是调用方传的副本，合并删掉已换上的那楼。
function mergeThreadSnapshot(
  prev: ThreadData | null,
  incoming: ThreadData,
  opts: {
    awaitedLanding: boolean;
    langChanged: boolean;
    pendingFloors: Set<number>;
    frozen?: boolean;
  },
): ThreadData {
  if (!prev || !prev.card || !incoming.card) {
    return incoming;
  }
  // 冻结门控：整份生效（换语言/等待落地/楼齐/正文补全）全部
  // 排队到解冻；讨论串追加与自己发出的楼照常放行（见下）。
  if (
    !opts.frozen &&
    (opts.langChanged ||
      opts.awaitedLanding ||
      (!prev.postsComplete && incoming.postsComplete) ||
      (prev.needsBodyFetch && !incoming.needsBodyFetch))
  ) {
    return incoming;
  }
  const prevMax = prev.posts.reduce((m, p) => Math.max(m, p.number), 0);
  // 新楼不无条件追加：后台巡帖落库的新楼搭任何一次重取进来
  // 都不许自己摆上正读的页面（查新楼/拉楼/跳楼等待落地走上面
  // 整份生效）。唯一例外是他自己刚发出的那楼——原地追加在
  // 帖子末尾、稿下状态行报楼号，不滚过去；只追加到那楼为止，
  // 巡帖在它之后攒的楼仍等查新楼。
  const ownPostedMax = incoming.discussion.reduce(
    (m, d) =>
      d.kind === "draft" && d.status === "posted" && d.postedNumber
        ? Math.max(m, d.postedNumber)
        : m,
    0,
  );
  const appended =
    ownPostedMax > prevMax
      ? incoming.posts.filter((p) => p.number > prevMax && p.number <= ownPostedMax)
      : [];
  const pendingFloors = opts.pendingFloors;
  let posts = prev.posts;
  let mainFloorTranslated = false;
  {
    const incomingByNumber = new Map(incoming.posts.map((p) => [p.number, p]));
    const mapped = prev.posts.map((p) => {
      const next = incomingByNumber.get(p.number);
      if (
        pendingFloors.has(p.number) &&
        next &&
        (next.translated || !next.needsTranslation)
      ) {
        pendingFloors.delete(p.number);
        if (p.number === 1) mainFloorTranslated = true;
        return next;
      }
      // 翻译在途标记单独放行（同信息流卡片）：只换按钮状态，
      // 楼层内容照旧冻结；冻结期间排队。
      if (!opts.frozen && next && next.translating !== p.translating)
        return { ...p, translating: next.translating };
      return p;
    });
    const mergedPosts = appended.length ? [...mapped, ...appended] : mapped;
    posts =
      mergedPosts.length === prev.posts.length &&
      mergedPosts.every((p, i) => p === prev.posts[i])
        ? prev.posts
        : mergedPosts;
  }
  const newMax = appended.length
    ? (appended[appended.length - 1]?.number ?? prevMax)
    : prevMax;
  const postsCount = Math.max(prev.card.postsCount, newMax);
  // 收藏楼号清单按内容比不按引用：服务端每趟重取都新造数组，
  // 以前引用一变 card 就换新对象，帖子页跟着多重渲一遍。
  const prevCard = prev.card;
  const incomingCard = incoming.card;
  const favoriteFloorsSame =
    prevCard.favoriteFloors.length === incomingCard.favoriteFloors.length &&
    prevCard.favoriteFloors.every((f, i) => f === incomingCard.favoriteFloors[i]);
  // 主楼点译连标题一起换（标题是主楼的题头）；翻译在途标记
  // 单独放行；其余卡片字段冻结。
  const cardTranslatingChanged =
    !opts.frozen && incomingCard.translating !== prevCard.translating;
  const card =
    favoriteFloorsSame &&
    postsCount === prevCard.postsCount &&
    !mainFloorTranslated &&
    !cardTranslatingChanged
      ? prevCard
      : {
          ...prevCard,
          favoriteFloors: favoriteFloorsSame
            ? prevCard.favoriteFloors
            : incomingCard.favoriteFloors,
          postsCount,
          ...(cardTranslatingChanged
            ? { translating: incomingCard.translating }
            : {}),
          ...(mainFloorTranslated
            ? {
                title: incomingCard.title,
                excerpt: incomingCard.excerpt,
                translated: incomingCard.translated,
                needsTranslation: incomingCard.needsTranslation,
                translating: incomingCard.translating,
                originalTitle: incomingCard.originalTitle,
                originalExcerpt: incomingCard.originalExcerpt,
              }
            : {}),
        };
  // 讨论/共识按内容稳定化：第二趟重取（推送与轮询叠一趟、拟稿
  // 命令执行再失效一趟）内容没变就留旧引用，气泡只追加真新行；
  // 可见内容全没变直接返回旧快照，整棵帖子页不重渲。
  // 新评注不推走阅读位置：锚点在已显示末尾楼（或更后，楼还没
  // 显示时分组先不摆）才放行——它只在帖子尾巴上长，不动正在读
  // 的地方；锚点落在已显示楼层中间（评注在途时他已拉了新楼）
  // 先扣下，等下次整份生效（拉新楼/跳楼/重进）再摆上，不在眼
  // 前插一块把下面内容顶走。聊天开着主页面冻结时同样扣下，收
  // 起解冻那一帧再按同一规矩放行。
  const prevDiscussionIds = new Set(prev.discussion.map((d) => d.id));
  const incomingDiscussion = incoming.discussion.filter((d) => {
    if (d.kind !== "annotation" || prevDiscussionIds.has(d.id)) return true;
    if (opts.frozen) return false;
    return d.annotationFloor !== null && d.annotationFloor >= prevMax;
  });
  const discussion = stabilizeDiscussion(prev.discussion, incomingDiscussion);
  const consensusProposal = stabilizeConsensusProposal(
    prev.consensusProposal,
    incoming.consensusProposal,
  );
  const savedHints = stabilizeStringList(prev.savedHints, incoming.savedHints);
  const dismissedHints = stabilizeStringList(
    prev.dismissedHints ?? [],
    incoming.dismissedHints ?? [],
  );
  if (
    posts === prev.posts &&
    card === prev.card &&
    discussion === prev.discussion &&
    incoming.annotationPending === prev.annotationPending &&
    incoming.annotationNeeded === prev.annotationNeeded &&
    consensusProposal === prev.consensusProposal &&
    savedHints === prev.savedHints &&
    dismissedHints === prev.dismissedHints &&
    incoming.syncedAt === prev.syncedAt
  ) {
    return prev;
  }
  return {
    ...prev,
    card,
    posts,
    // 主楼点译换上时原文题一并带回，切回原文才有得切。
    ...(mainFloorTranslated ? { original: incoming.original } : {}),
    discussion,
    annotationPending: incoming.annotationPending,
    annotationNeeded: incoming.annotationNeeded,
    consensusProposal,
    savedHints,
    dismissedHints,
    syncedAt: incoming.syncedAt,
  };
}

const ThreadView = memo(function ThreadView({
  bbsId,
  seed,
  targetPost,
  targetAnnotation,
  targetBottom,
  openChat,
  mainFrozen,
  lang,
  onTargetConsumed,
  onBack,
  onUiAction,
  onChatOpenChange,
}: {
  bbsId: number;
  seed: ThreadSeed | null;
  targetPost: number | null;
  // 点信息流评注进来要落的那条评注 id（targetPost 是它挂的楼，
  // 作分段/补楼落点）；落位认评注本身并高亮它。
  targetAnnotation: number | null;
  targetBottom: boolean;
  openChat: boolean;
  // App 的统一冻结门控：聊天打开/输入中，帖子主页面更新排队，
  // 只有讨论串气泡追加放行（见 App mainFrozen 注释）。
  mainFrozen: boolean;
  // 界面语言：换语言是明确动作，帖子快照整份按新语言生效，
  // 不走停留冻结（见下方 displayedThread 合并）。
  lang: UiLang;
  onTargetConsumed: () => void;
  onBack: () => void;
  onUiAction: (action: UiAction) => void;
  onChatOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  // 上一页生命就停在这帖里、没主动离开 = 页面被重载过：聊聊展开状态、
  // 没发完的话、读到的位置都按存下的恢复；从推荐流新点进来则从头看。
  const [restored] = useState(() => durableGet(IN_THREAD_KEY) === String(bbsId));
  // 输入文字住在 ChatComposer 里（打字不重渲整棵帖子页，楼层列与
  // 面板其余部分不动）；这里只记有无文字翻转，给拟稿钮 aria 用。
  const [hasDraftText, setHasDraftText] = useState(
    () =>
      (storageGet(`muse-cha-shui-jian:draft:${bbsId}`) ?? "").trim().length > 0,
  );
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const [notice, setNotice] = useState("");
  // 每楼自己的翻译控件（仓库 1f913f4）：译文/原文选择按楼记，
  // 点哪楼的「翻译」只译哪楼（主楼连标题），进帖不自动整串翻译。
  // 订阅没带正文只抓原文全文摆上，译不译等点主楼。
  const [floorLangChoice, setFloorLangChoice] = useState<
    Record<number, "orig" | "trans">
  >({});
  const [floorTranslating, setFloorTranslating] = useState<ReadonlySet<number>>(
    new Set(),
  );
  const [floorTranslateFailed, setFloorTranslateFailed] = useState<
    ReadonlySet<number>
  >(new Set());
  const [bodyFetchState, setBodyFetchState] = useState<
    "idle" | "working" | "failed"
  >("idle");
  const bodyFetchTriedRef = useRef<number | null>(null);
  // 提示气泡说完就退：「新到 N 楼」报完不一直挂在底部加载区上方。
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(timer);
  }, [notice]);
  // 等她回复/拟稿期间的本地等待态：kind 决定输入框占位说什么，
  // baselineId 是发出时讨论串里最后一条的 id——她的新回复或草稿
  // （id 更大）落地，等待就结束。重载后本地态没了，靠讨论串最后一
  // 轮是不是他发言来恢复（见下方 thinking）。
  const [waiting, setWaiting] = useState<{
    kind: "reply" | "draft" | "revise" | "consensusRevise";
    baselineId: number;
    since: number;
  } | null>(null);
  // 改稿模式：点草稿的「点评」进入，他在输入框只给意见，Muse
  // 重写正文——他不直接改正文。随输入草稿一起存，重载回来还在。
  const [reviseDraftId, setReviseDraftId] = useState<number | null>(() => {
    const saved = Number(storageGet(`muse-cha-shui-jian:revise:${bbsId}`) ?? 0);
    return saved > 0 ? saved : null;
  });
  // 共识点评模式：点提议块「点评」进入，输入框给意见她重写提议，
  // 与改稿模式互斥；同样随走随存，重载回来还在。
  const [reviseConsensusHint, setReviseConsensusHint] = useState<string | null>(
    () => storageGet(`muse-cha-shui-jian:revise-consensus:${bbsId}`) || null,
  );
  // 派发失败的那条发言不锁输入：话存下了但没叫到她，他得能再发一句。
  const [releasedForId, setReleasedForId] = useState<number | null>(null);
  // 聊天浮坞在帖子页右下角：收起时只剩一枚漂浮的头像圆钮，
  // 不占帖子；点它展开讨论串与整宽输入框盖在帖子上，帖子滚动位置
  // 原地不动。点面板头头像名字 ∨ 或点聊天界面之外收回头像钮。
  const [chatOpen, setChatOpen] = useState(() =>
    restored
      ? durableGet(`muse-cha-shui-jian:chat-open:${bbsId}`) === "1"
      : // 从卡片的「聊聊」进来，直接展开讨论串；点标题/评论进来收起。
        openChat,
  );
  // 已读条数只进 ref（同随处聊）：进 state 时每条气泡落地后
  // 又整棵帖子页重渲一遍。
  const seenDiscussionCountRef = useRef<number | null>(null);
  const sendClickRef = useRef<{ atMs: number; chars: number } | null>(null);
  // 外壳动画只跟亲手开合走：进帖首帧头像钮/讨论浮坞静止出现
  // （外壳按卡片快照画全），数据落地不播入场动画；点头像展开、
  // 收起聊天时才播原来的开合动画。
  const [fabAnimate, setFabAnimate] = useState(false);
  const [dockAnimate, setDockAnimate] = useState(false);
  const closeChat = useCallback(() => {
    setFabAnimate(true);
    setChatOpen(false);
  }, []);
  const historyRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRestoredRef = useRef(false);
  // 从通知/我的进来要落的那一楼：跳过一次就不再跳，后面随手滚不被拽回去。
  // 那楼还没同步回来时先去拿整串，拿回来再跳（waitingForTarget 期间轮询）。
  const jumpedToRef = useRef<string | null>(null);
  const bottomScrolledRef = useRef<string | null>(null);
  const autoFetchRef = useRef<string | null>(null);
  // 目标楼现拉账（2026-12-30，他实况：通知指向 #14、帖子行还
  // 记 13 楼，postsComplete 为真就报「可能被删了」，没向来源
  // 现拉核实）：postsComplete 只是本地库上次同步时的状态，不
  // 是来源现状。凡带明确目标楼进来（targetPost/pendingJump/
  // 评注锚点楼）、目标楼不在已缓存楼层里，无论 postsComplete
  // 真假都先现拉一次整串；现拉派发时记下当时的 syncedAt 作
  // 基线，现拉落地（syncedAt 变大且 fetchPending 清掉）后目
  // 标楼仍不在、且整串已齐，才报「可能被删了」。同一目标只
  // 现拉一次（autoFetchRef 认 key），失败/超时底部给重试。
  const targetFetchBaselineRef = useRef<Map<string, number>>(new Map());
  // 落点锚（仓库 be42866）：最新页/通知/我的点进要落的那一楼。
  // 整串楼还在加载时先落在那楼并记下它在视口里的偏移，补齐的楼
  // 插到它上面时按偏移对回去，眼前那楼不跑位；他手动滚动后锚点
  // 作废，补楼落地、目标楼迟到都不再强拉。手动滚走记进
  // 跨会话存（durable），重载/重进回来也不强拉（新点进来清掉旧记号）。
  const landingMovedKey = (floor: number) =>
    `muse-cha-shui-jian:landing-moved:${bbsId}:${floor}`;
  const landingRef = useRef<{
    floor: number;
    // 落点是评注本身时记它的 id：保位认评注元素，不认它挂的楼，
    // 不然补楼落地保位会把画面拽回楼顶、评注又沉到下面。
    annotationId: number | null;
    top: number | null;
    userMoved: boolean;
    pending: boolean;
  } | null>(
    targetPost !== null
      ? {
          floor: targetPost,
          annotationId: targetAnnotation,
          top: null,
          userMoved: restored && durableGet(landingMovedKey(targetPost)) === "1",
          pending: true,
        }
      : targetBottom
        ? { floor: 0, annotationId: null, top: null, userMoved: false, pending: true }
        : null,
  );
  const expectedScrollRef = useRef<number | null>(null);
  const programmaticScrollRef = useRef(false);
  const markLandingMoved = () => {
    const landing = landingRef.current;
    if (!landing || landing.userMoved) return;
    landing.userMoved = true;
    if (landing.floor > 0) durableSet(landingMovedKey(landing.floor), "1");
  };
  // 程序滚动记下期望位置：滚动事件偏离它就是手动滚了。
  const setScrollerTop = (top: number) => {
    const scroller = scrollContainer(rootRef.current);
    programmaticScrollRef.current = true;
    scroller.scrollTop = top;
    expectedScrollRef.current = scroller.scrollTop;
    requestAnimationFrame(() => {
      expectedScrollRef.current = scroller.scrollTop;
      programmaticScrollRef.current = false;
    });
  };
  // 视口锚：正在读的那楼（视口顶第一楼）与它在视口里的偏移。
  // 整串落地时补齐的楼插到它上面、等待提示消失，都会把眼前这楼
  // 顶走——落点锚只保落点楼，他滚开读别的楼时没人保，补楼一到
  // 整页就跳。滚动时随手记下锚，楼层变化那一帧（layout effect，
  // 画之前）按偏移对回去，眼前内容不动。二分找视口顶第一楼，
  // 长帖滚动时也不逐楼量。
  const viewportAnchorRef = useRef<{ floor: number; top: number } | null>(null);
  const recordViewportAnchor = () => {
    const els = rootRef.current?.querySelectorAll<HTMLElement>('[id^="post-"]');
    if (!els || els.length === 0) return;
    // 页眉粘在顶部，锚认页眉下沿之后第一楼。
    const offset = 80;
    let lo = 0;
    let hi = els.length - 1;
    let found: HTMLElement | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const el = els[mid];
      if (!el) break;
      if (el.getBoundingClientRect().bottom > offset) {
        found = el;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    const anchorEl = found ?? els[els.length - 1];
    if (!anchorEl) return;
    viewportAnchorRef.current = {
      floor: Number(anchorEl.id.slice(5)),
      top: anchorEl.getBoundingClientRect().top,
    };
  };
  const landOnPost = (floor: number) => {
    const el = document.getElementById(`post-${floor}`);
    if (!el) return false;
    programmaticScrollRef.current = true;
    el.scrollIntoView({ behavior: "auto", block: "start" });
    const scroller = scrollContainer(rootRef.current);
    expectedScrollRef.current = scroller.scrollTop;
    landingRef.current = {
      floor,
      annotationId: null,
      top: el.getBoundingClientRect().top,
      userMoved: false,
      pending: false,
    };
    viewportAnchorRef.current = {
      floor,
      top: el.getBoundingClientRect().top,
    };
    // 落到了，拉楼的提示就退下，不挂在内容上等八秒自己消失。
    setNotice((prev) => (prev === t("拉最新楼中…") ? "" : prev));
    requestAnimationFrame(() => {
      expectedScrollRef.current = scroller.scrollTop;
      programmaticScrollRef.current = false;
    });
    return true;
  };
  // 落到评注本身（点信息流评注进来）：评注框顶对齐视口（scroll-mt
  // 让开页眉），保位锚记评注元素；它挂的那楼只作分段/补楼落点。
  const landOnAnnotation = (annotationId: number, floor: number) => {
    const el = document.getElementById(`annotation-${annotationId}`);
    if (!el) return false;
    programmaticScrollRef.current = true;
    el.scrollIntoView({ behavior: "auto", block: "start" });
    const scroller = scrollContainer(rootRef.current);
    expectedScrollRef.current = scroller.scrollTop;
    landingRef.current = {
      floor,
      annotationId,
      top: el.getBoundingClientRect().top,
      userMoved: false,
      pending: false,
    };
    recordViewportAnchor();
    setNotice((prev) => (prev === t("拉最新楼中…") ? "" : prev));
    requestAnimationFrame(() => {
      expectedScrollRef.current = scroller.scrollTop;
      programmaticScrollRef.current = false;
    });
    return true;
  };
  const [waitingForTarget, setWaitingForTarget] = useState(false);
  const [highlightedPost, setHighlightedPost] = useState<number | null>(null);
  const [highlightedAnnotation, setHighlightedAnnotation] = useState<number | null>(
    null,
  );
  // 跳楼/落末尾待落点（声明提前：冻结快照合并在渲染时推导，要读
  // 这两个等待状态判定整份生效，见下方 data 推导）。
  const [pendingJump, setPendingJump] = useState<number | null>(null);
  const [pendingBottom, setPendingBottom] = useState(false);
  // 直达评注待落点：评注锚点楼还没画出来（分段之外/楼未齐）
  // 先记下，扩段/补楼落地后 layout effect 画之前落到评注本身。
  const [pendingAnnotation, setPendingAnnotation] = useState<{
    annotationId: number;
    floor: number;
  } | null>(null);
  // 跳到底部钮（仓库 b0728f0）：离底部还远、聊天收起时，头像上方
  // 出现一枚 ↓，点一下直达最后一楼。接近底部（600px 内）就收起，
  // 不挡正读的楼。
  // 初值按进帖落点与卡片快照楼数估：以前一律 true，首帧只有
  // 头像钮，楼层落地 layout effect 算出离底远，↓/↑ 才冒出来把
  // 头像顶上去——外壳分阶段出现就是整页重画感的一环。估错的
  // 由落地那帧的 syncNearBottom 画前纠正（滞回防翻面）。
  const seedPostsCount = seed?.postsCount ?? 0;
  const [nearBottom, setNearBottom] = useState(() =>
    targetBottom
      ? true
      : targetPost !== null
        ? seedPostsCount > 0 && seedPostsCount - targetPost <= 0
        : seedPostsCount < 5,
  );
  // 回到帖子头钮（仓库 1f913f4）：与到底钮成对，不在顶部时
  // 头像上方一枚 ↑。滞回同到底钮，阈值边不反复翻面。
  const [nearTop, setNearTop] = useState(() =>
    restored
      ? Number(durableGet(`muse-cha-shui-jian:thread-scroll:${bbsId}`) ?? 0) <= 500
      : !(targetPost !== null && targetPost > 1) && !targetBottom,
  );
  // 最后一楼后面加载最新楼（仓库 4a69b17 + 69d601b，取代 0c2eb0f
  // 的帖子头刷新钮/下拉）：进帖即有「加载最新楼」按钮，滚到底
  // 静默自动查一次（仓库 86c1811：停在底部不反复查，离开底部区
  // 才重新 armed，手动点不受限），新楼追加、位置不动，有新楼
  // 提示几楼。空间里拉楼是异步任务：记下触发时的 syncedAt
  // 与楼数，轮询到 syncedAt 变大即落地（没新楼也算拉完）。
  const [refreshing, setRefreshing] = useState<{
    baselineSyncedAt: number;
    beforeCount: number;
    manual: boolean;
    // 进帖楼层未齐自动拉整串（他实况：不该放按钮等人点）：落地
    // 直接渲染，不报「新到 N 楼」；失败/超时才在底部给重试。
    initial?: boolean;
    // 滚到底自动查新楼是静默的（仓库 04da861）：按钮不翻面、
    // 外观不变也不禁用（仓库 edaa04f）——他点下去把这一趟转
    // 成手动（立刻禁用改文案、落地照手动报），不另派一趟。
    // 以前静默查把按钮禁用了外观却不变，第一次进帖滚到底就
    // 自动查，他点按钮没反应、也不见禁用。有新楼只追加在现
    // 有楼后面，没新楼什么都不动。
    silent?: boolean;
    since: number;
  } | null>(null);
  // refreshing 的 ref 镜像：同一帧连点两下时 state 还没更新，
  // 靠它挡第二下（见 refreshFloors）；对象镜像供派发回调读
  // 这一趟是谁派的，不在 setState updater 里塞副作用。
  const refreshingRef = useRef(false);
  refreshingRef.current = refreshing !== null;
  const refreshingObjRef = useRef<typeof refreshing>(null);
  refreshingObjRef.current = refreshing;
  // 手动查楼的结果留在按钮槽位（仓库 edaa04f）：已经是最新/
  // 新到几楼/没派出去都写在按钮上，不弹提示气泡把右下角
  // ↑↓/头像顶动重画。count 记结果时的楼数，后来又长楼就
  // 不再显示旧结果；下一次手动点先清掉。
  const [bottomSlotNote, setBottomSlotNote] = useState<{
    text: string;
    count: number;
  } | null>(null);
  const [initialFetchFailed, setInitialFetchFailed] = useState(false);
  const initialFetchRef = useRef<number | null>(null);
  // 到底自动查新楼只查一次（仓库 86c1811）：滚入底部区查一趟，
  // 停在底部布局变化、上下小翻都不再查；离开底部区才重新
  // armed。光靠 armed 还不够：在底部区边缘上下挪几百像素就会
  // 反复 re-arm，每趟都派拉楼任务、轮询、落库失效、整页重渲，
  // 停在加载区最明显。冷却五分钟且所有查楼共用一本账：手动点、
  // 进帖补楼、静默查、落地都记时刻，静默查认账不重查——此前
  // 只有静默查记账，手动点完没新楼回来，在底部上下挪一下就又
  // 派一趟静默的，一趟接一趟停不下来。手动点本身不受冷却限，
  // 他明说查就查；重新 armed 要离开底部区 1200px 以上，读最后
  // 一楼时上下小翻不算离开。
  const bottomCheckArmedRef = useRef(true);
  // 冷却账存 sessionStorage（仓库 30a2a0c 同题）：只放 ref 里，
  // 页面重载/退出重进这帖账就清零，停在底部随手一挪又静默查
  // 一趟，看着像不时自己拉新帖。存下来五分钟内重进也不重查。
  const floorCheckKey = `muse-cha-shui-jian:floor-check:${bbsId}`;
  const lastFloorCheckRef = useRef(
    Number(storageGet(floorCheckKey) ?? 0) || 0,
  );
  const stampFloorCheck = () => {
    lastFloorCheckRef.current = Date.now();
    storageSet(floorCheckKey, String(lastFloorCheckRef.current));
  };
  // 收起聊天时人已经停在底部（仓库 30a2a0c）：这次「到底」在
  // 聊天时就发生了，armed 不留给收起后随手一挪去触发查新楼；
  // 离开底部区 1200px 再回来才重新 armed，想查点按钮。
  const prevChatOpenRef = useRef(chatOpen);
  useEffect(() => {
    const wasOpen = prevChatOpenRef.current;
    prevChatOpenRef.current = chatOpen;
    if (!wasOpen || chatOpen) return;
    const scroller = scrollContainer(rootRef.current);
    const distanceToBottom =
      scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distanceToBottom <= 400) bottomCheckArmedRef.current = false;
  }, [chatOpen]);
  // 滚到底自动拉在滚动监听里触发，refreshFloors 定义在下面，用 ref 转。
  const refreshFloorsRef = useRef<(manual?: boolean, initial?: boolean) => void>(
    () => {},
  );
  // 楼层分段渲染（仓库 e877506）：一次 50 楼，落点在哪段先渲到
  // 哪段，滚到底续下一段，渲完再自动查新楼。重载恢复/落到底
  // 要停在原处，整串渲（仓库落到底同样渲到最后一段=全渲）。
  const segmentFor = (floor: number) => Math.max(50, Math.ceil(floor / 50) * 50);
  const [shownFloors, setShownFloors] = useState(() =>
    restored || targetBottom ? Number.POSITIVE_INFINITY : segmentFor(targetPost ?? 1),
  );
  // 楼层未齐时默认只画从主楼起的连续段（见下方 visiblePosts）；
  // 落点楼已缓存、跳楼、重载恢复要看缓存全貌时打开这个开关，
  // 打开就不关——落点消费后楼层不能再缩回去，那才是整页重画。
  const [revealCached, setRevealCached] = useState(false);
  const shownFloorsRef = useRef(shownFloors);
  shownFloorsRef.current = shownFloors;
  const postsLenRef = useRef(0);
  const moreFloors = () => setShownFloors((s) => s + 50);
  const moreFloorsRef = useRef(moreFloors);
  moreFloorsRef.current = moreFloors;

  useEffect(() => {
    durableSet(IN_THREAD_KEY, String(bbsId));
    // 新点进来（不是重载恢复）：清掉上次手动滚走的记号，这次照常落楼。
    if (!restored && targetPost !== null) durableSet(landingMovedKey(targetPost), null);
    // landingMovedKey 只拼字符串，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bbsId]);
  // 手动滚动判定：帖子区滚轮/触摸拖动直接算锚点作废；滚动条拖动、
  // 键盘滚动靠滚动监听里偏离期望位置认（见下方 onScroll）。
  useEffect(() => {
    const main = rootRef.current?.querySelector("main");
    const onGesture = () => markLandingMoved();
    const onKey = (e: KeyboardEvent) => {
      if (!["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(e.key))
        return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, button, a, [contenteditable]")) return;
      markLandingMoved();
    };
    main?.addEventListener("wheel", onGesture, { passive: true });
    main?.addEventListener("touchmove", onGesture, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      main?.removeEventListener("wheel", onGesture);
      main?.removeEventListener("touchmove", onGesture);
      window.removeEventListener("keydown", onKey);
    };
    // markLandingMoved 只动 ref/storage，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bbsId]);
  useEffect(() => {
    durableSet(`muse-cha-shui-jian:chat-open:${bbsId}`, chatOpen ? "1" : "0");
  }, [bbsId, chatOpen]);
  // 点聊天界面之外（帖子区等）自动收起成漂浮头像钮（仓库 ed5b612）；
  // 未发草稿留在输入框与本地存储里，展开还在。这一指只管
  // 收起，click 不落到底部查新楼/书签/跳楼钮上（仓库 30a2a0c）。
  useCloseOnOutsideTap(chatOpen, dockRef, closeChat);
  useEffect(() => {
    onChatOpenChange(chatOpen);
  }, [chatOpen, onChatOpenChange]);
  useFreezeMainScroll(chatOpen);
  useEffect(() => {
    storageSet(
      `muse-cha-shui-jian:revise:${bbsId}`,
      reviseDraftId ? String(reviseDraftId) : null,
    );
  }, [bbsId, reviseDraftId]);
  useEffect(() => {
    storageSet(
      `muse-cha-shui-jian:revise-consensus:${bbsId}`,
      reviseConsensusHint,
    );
  }, [bbsId, reviseConsensusHint]);

  // 从推荐流深处点进来也从帖子头看起，不带着外面的滚动量。
  // 重载恢复时先归零防闪跳，等楼层回来再滚回读到的位置（见下方）。
  useLayoutEffect(() => {
    setScrollerTop(0);
    // setScrollerTop 只动 ref/DOM，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bbsId]);

  // 读到哪存到哪，重载后能回到同一楼。
  useEffect(() => {
    const scroller = scrollContainer(rootRef.current);
    let frame = 0;
    const onScroll = () => {
      // 视口锚同步记：补楼恰好在这时落地，锚不能是上一帧的旧
      // 位置，不然保位会把他刚滚的距离也对回去、跟手打架。
      recordViewportAnchor();
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        // 滚动量偏离程序滚动的期望位置 = 手动滚了，落点锚作废。
        if (
          landingRef.current &&
          !landingRef.current.userMoved &&
          !programmaticScrollRef.current &&
          expectedScrollRef.current !== null &&
          Math.abs(scroller.scrollTop - expectedScrollRef.current) > 8
        ) {
          markLandingMoved();
        }
        durableSet(
          `muse-cha-shui-jian:thread-scroll:${bbsId}`,
          String(Math.round(scroller.scrollTop)),
        );
        // 跳到底部钮带滞回：离底 500px 内收起、700px 外才露面，
        // 在阈值边上小幅滚动/内容高度微变不让它反复翻面重播动画。
        const distanceToBottom =
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        setNearBottom((prev) => (prev ? distanceToBottom <= 700 : distanceToBottom <= 500));
        setNearTop((prev) => (prev ? scroller.scrollTop <= 700 : scroller.scrollTop <= 500));
        // 滚到离底部 400px 内：还有没渲的段先续下一段（仓库
        // e877506），渲完了静默查一次新楼（仓库 86c1811：只查
        // 一次、按钮不翻面，聊天展开时不查；没新楼什么都不动）。
        // 离开底部区 1200px 以上才重新 armed（滞回）：在底部读
        // 最后一楼上下挪几百像素不算离开，回来不重查；停在底部
        // 布局变化触发的滚动事件更不 re-arm。
        const distanceFromBottom =
          scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        if (distanceFromBottom > 1200) {
          bottomCheckArmedRef.current = true;
          return;
        }
        if (distanceFromBottom > 400) return;
        if (shownFloorsRef.current < postsLenRef.current) {
          moreFloorsRef.current();
        } else if (bottomCheckArmedRef.current) {
          bottomCheckArmedRef.current = false;
          refreshFloorsRef.current(false);
        }
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [bbsId]);

  // 评注等待账：requestAnnotation 派出去那一刻记下，帖子页开着
  // 据此慢轮询带回评注挂到末尾楼下（十分钟期限，同服务端
  // pending 窗口）。评注落地服务端不再推失效惊动正读的帖子页
  // （后台评分一趟趟落地、逐帖推本帖失效，是停留久了反复重画
  // 的一条主线）：开着这帖靠这里轮询，没开就静默落库、下次进
  // 帖摆在锚点楼下。
  const [annotationWaitSince, setAnnotationWaitSince] = useState<number | null>(null);
  // 帖子页冻结快照（同信息流 mergeFeedSnapshot 口径）：正在读的
  // 楼层/标题/页眉楼数/底部槽位整份冻结，后台变化（巡帖抬楼数、
  // 静默翻译给楼层加译文开关、评注/分数落地）随任何一次重取
  // 搭车回来都不许原地换掉眼前内容；只放行他正等/亲手触发
  // 的：讨论新回复/草稿追加、挂末尾楼下的新评注、自己刚发出
  // 的那楼、收藏
  // 状态、点译的那一楼、拉楼/等目标楼/跳楼落地、楼层未齐补齐、
  // 正文抓回、换语言。合并在渲染时推导（同信息流 derivedFeed 口径，
  // 见下方 data）：数据落地那一帧就画合并后的样子，回复气泡与等待
  // 翻转同帧，不等 effect 再 setState 补第二帧整页重渲。推导结果按
  // incoming 身份缓存，同一份数据不重复合并（更不许借等待开始那
  // 一刻整份解冻）；账目（快照基线/语言/点译集合）在 commit effect
  // 里提交，渲染只读 ref。
  const displayedThreadRef = useRef<ThreadData | null>(null);
  const displayedLangRef = useRef<UiLang>(lang);
  const derivedThreadRef = useRef<{
    incoming: ThreadData;
    lang: UiLang;
    frozen: boolean;
    result: ThreadData;
    pendingFloors: Set<number>;
    pendingBefore: Set<number>;
    committed: boolean;
  } | null>(null);
  const pendingFloorTranslationRef = useRef(new Set<number>());
  // 拉楼算不算落地：syncedAt 变大是信号，但进帖补整串（initial）
  // 还要楼齐才算——切「最新」派的 quick 巡帖在人进帖后落地，只补
  // 最后一楼也刷 syncedAt，以前误判整串拉完，底部槽位先翻回
  // 「加载最新楼」、整串真落地再翻一次，隔几秒重画一遍。整串真
  // 落地但 MuseBBS 又长了新楼（缓存只差最后一楼）算拉完，槽位给按钮
  // 让他自己再拉。手动/静默查新楼认 syncedAt 就够。
  const refreshingDone = (r: NonNullable<typeof refreshing>, d: ThreadData) => {
    if (d.syncedAt <= r.baselineSyncedAt) return false;
    if (!r.initial || d.postsComplete) return true;
    return d.posts.length > r.beforeCount && d.posts.length >= (d.card?.postsCount ?? 0) - 1;
  };

  const thread = useQuery({

    ...STAY_PUT_QUERY,
    refetchOnMount: true,
    queryKey: ["thread", bbsId],
    queryFn: () => timedGetThread(bbsId),
    // 只认数据变化重渲：轮询 fetching 翻转不惊动正读的页面。
    notifyOnChangeProps: ["data", "error", "isPending"],
    // 只等正在等的东西且都有期限（仓库 04da861 停留不刷新）：
    // 等回复/拟稿一刻钟、等目标楼与拉楼三分钟（各自超时清掉）、
    // 发帖中一刻钟；最后一句是他说的也只等一刻钟，不为旧讨论
    // 无限轮询。评注在帖子页开着时慢轮询（派发账 annotationWaitSince
    // 或服务端 pending，十分钟到期停；落地挂末尾楼下不推阅读
    // 位置，锚点在中间的合并扣下等整份生效，聊天开着主页面冻
    // 结同样排队；不靠服务端推送惊动正读的页面）。
    // 服务端失效推送已停（全闪共同触发，见服务端
    // invalidateQueries 处证据链）：回复/草稿/发帖落地靠 1.5 秒
    // 轮询带回，等目标楼/拉楼 4 秒（整串数据重些）；新楼只在查
    // 新楼等待中轮询，巡帖新楼静默落库不推本帖。
    refetchInterval: (query) => {
      const d = query.state.data;
      if (!d) return false;
      const now = Date.now();
      // 最后一句只认聊天/草稿：评注行追加进来不算她回了话，
      // 不能把「等回复」的轮询顶掉。
      const last = [...d.discussion]
        .reverse()
        .find((m) => m.kind === "chat" || m.kind === "draft");
      const publishing = d.discussion.some(
        (m) => m.kind === "draft" && m.status === "publishing" && now - m.createdAt < 15 * 60_000,
      );
      // 回复/草稿已在数据里就停，不等 effect 清 waiting。
      const chatUrgent =
        (waiting !== null &&
          !waitingArrived(d.discussion, waiting) &&
          now - waiting.since < 15 * 60_000) ||
        publishing ||
        (last?.author === "user" && now - last.createdAt < 15 * 60_000) ||
        // 双系统补条在途：轮询到末条或超时，重载后认数据本身。
        (last?.author === "muse" &&
          last.kind === "chat" &&
          last.moreComing &&
          now - last.createdAt < 15 * 60_000);
      if (chatUrgent) return 1500;
      // 决策门后台核验：静默轮询等补条，不显示思考、不锁输
      // 入；核对无误清掉就停。一刻钟到期停。
      if (
        d.discussion.some(
          (m) => m.gatePending && now - m.createdAt < 15 * 60_000,
        )
      )
        return 2500;
      if (waitingForTarget || refreshing !== null) return 4000;
      // 有楼在后台翻译中就慢轮询摘标记：合并只更新那楼按钮的
      // 「正在翻译中」状态，内容照旧冻结；冻结期间不轮询。
      if (!mainFrozen && d.posts.some((p) => p.translating)) return 15000;
      // 评注已落地（等待账之后追加进来）也停慢轮询，不等 effect
      // 清账、更不等服务端 pending 窗口过期。
      const annotationArrived =
        annotationWaitSince !== null &&
        d.discussion.some(
          (m) => m.kind === "annotation" && m.createdAt >= annotationWaitSince,
        );
      return !annotationArrived &&
        (d.annotationPending ||
          (annotationWaitSince !== null && now - annotationWaitSince < 10 * 60_000))
        ? 15000
        : false;
    },
  });
  // 渲染认冻结快照，合并在这一帧推导完成（mergeThreadSnapshot）：
  // 首份数据整份进快照（外壳已按卡片快照画好，楼层区填进来就是
  // 进帖那一帧），之后后台变化只按合并规矩放行。点译待换集合传
  // 副本：合并会删掉已换上的，渲染推导若被丢弃不许提前消费，
  // commit 时才把副本认作真集合。
  let data: ThreadData | undefined;
  if (thread.data) {
    const incoming = thread.data;
    const cached = derivedThreadRef.current;
    if (
      cached &&
      cached.incoming === incoming &&
      cached.lang === lang &&
      cached.frozen === mainFrozen
    ) {
      data = cached.result;
    } else {
      const pendingFloors = new Set(pendingFloorTranslationRef.current);
      // 合并前的样子留一份，提交时算真消费（同信息流待换集合）。
      const pendingBefore = new Set(pendingFloors);
      const awaitedLanding =
        (refreshing !== null && refreshingDone(refreshing, incoming)) ||
        waitingForTarget ||
        pendingJump !== null ||
        pendingAnnotation !== null ||
        pendingBottom;
      const result = mergeThreadSnapshot(displayedThreadRef.current, incoming, {
        awaitedLanding,
        langChanged: displayedLangRef.current !== lang,
        // 亲手点译的那一楼不走冻结排队（同信息流卡片）：他点
        // 了就是等这一楼换译文，聊天开着/输入标记卡住也照换，
        // 只换这一楼，其余冻结照旧。
        pendingFloors,
        frozen: mainFrozen,
      });
      derivedThreadRef.current = {
        incoming,
        lang,
        frozen: mainFrozen,
        result,
        pendingFloors,
        pendingBefore,
        committed: false,
      };
      data = result;
    }
  } else {
    data = displayedThreadRef.current ?? undefined;
  }
  useEffect(() => {
    const derived = derivedThreadRef.current;
    if (
      !derived ||
      derived.committed ||
      derived.incoming !== thread.data ||
      derived.lang !== lang ||
      derived.frozen !== mainFrozen
    )
      return;
    derived.committed = true;
    displayedThreadRef.current = derived.result;
    // 冻结期间不认新语言已生效，解冻重算时 langChanged 还成立。
    if (!mainFrozen) displayedLangRef.current = derived.lang;
    // 待换集合提交取并集减真消费（同信息流）：推导与提交之间
    // 新点译的楼不许被旧副本盖掉，盖掉就是译文落库了页面也
    // 不换、按钮回「翻译」、没有任何提示（他 2026-12-29 实况）。
    const consumedFloors = [...derived.pendingBefore].filter(
      (floor) => !derived.pendingFloors.has(floor),
    );
    pendingFloorTranslationRef.current = new Set(
      [...pendingFloorTranslationRef.current, ...derived.pendingFloors].filter(
        (floor) => !consumedFloors.includes(floor),
      ),
    );
  }, [thread.data, lang, mainFrozen]);
  // 标题跟着主楼的语言选择走（标题是主楼的题头）：主楼切回
  // 原文，标题也切回原文；别的楼各切各的，不动标题。
  const mainPost = data?.posts.find((post) => post.number === 1);
  // 主楼没译全标题整份停原文（标题译了主楼没译也一样），
  // 译全后才认他切的译文/原文选择。
  const showOriginalTitle =
    Boolean(mainPost?.needsTranslation) || floorLangChoice[1] === "orig";
  // 改稿模式指的那版已经处理掉了（发出/不要了/被新版取代），
  // 渲染时就退出模式，不等 effect 清标记再翻一次输入框占位；
  // effect 只负责把状态与存档清干净。
  const effectiveReviseDraftId = (() => {
    if (!reviseDraftId || !data) return reviseDraftId;
    const target = data.discussion.find((m) => m.id === reviseDraftId);
    return target && (target.status === "pending" || target.status === "failed")
      ? reviseDraftId
      : null;
  })();
  // 楼层未齐时只画从主楼起的连续段：巡帖给最新页只缓存最后一楼，
  // 进帖把那一楼当正文画在标题下，整串落地时前面几十楼插进来，
  // 眼前内容整页换掉，就是他说的加载后重画。连续段落地只在下面
  // 追加，正在读的主楼不动。例外：落点楼已在缓存里（先落在它
  // 上面、补楼靠落点锚保位）、跳楼已打开 revealCached、重载恢复
  // 要回到读到的位置——这三种画缓存全貌，靠锚保位不跳。
  const targetPresent =
    targetPost !== null && !!data?.posts.some((p) => p.number === targetPost);
  const showAllCached =
    !!data && (data.postsComplete || restored || revealCached || targetPresent);
  // 报刊译文全文只认 excerpt 字符串本身：依赖整个 card 对象的话，
  // 评注/分数/理由落地换 card 就重算楼层数组，整列楼层跟着重渲
  // ——聊天收起时评注落地本该什么都不动。
  const paperExcerpt =
    data?.card && data.card.source !== "bbs" && data.card.translated
      ? data.card.excerpt
      : null;
  const visiblePosts = useMemo(() => {
    const rawPosts = data?.posts ?? [];
    // 每楼按自己的选择显示：切原文的那楼摆原文，别的楼不动。
    // 报刊只有主楼一楼：译好了默认显示译文全文（卡片 excerpt），
    // 主楼切原文显示原文；楼层数据本身不动缓存。
    const posts = rawPosts.map((post) => {
      // 没译全整楼停原文：已译的那半（标题或正文）也不先摆，
      // 译全带回来再整份换译文。
      const showOriginal =
        post.needsTranslation || floorLangChoice[post.number] === "orig";
      if (showOriginal && post.originalBody) {
        return { ...post, body: post.originalBody };
      }
      if (!showOriginal && paperExcerpt !== null && post.number === 1) {
        return post.body === paperExcerpt ? post : { ...post, body: paperExcerpt };
      }
      return post;
    });
    if (showAllCached) return posts;
    const prefix: typeof posts = [];
    for (const post of posts) {
      if (post.number !== prefix.length + 1) break;
      prefix.push(post);
    }
    return prefix;
  }, [data?.posts, paperExcerpt, floorLangChoice, showAllCached]);
  // 评注分组到楼：每条评注挂它评的那一楼，摆在那楼下
  // 面。锚点楼不在已显示楼层里（25ch 中间楼没拉、楼层未齐只画
  // 连续段）挂它下面最近的已显示楼；锚点还在已显示范围之后且
  // 楼没齐先不摆，楼补齐整份生效时自然出现；楼已齐锚点却超过
  // 缓存末尾（楼被删之类）挂最后一楼，不让评注没处落。无锚点
  // 的旧行（迁移已回填，理论上没有）挂已显示末尾。
  const annotationsByFloor = useMemo(() => {
    const map = new Map<number, DiscussionMsg[]>();
    if (visiblePosts.length === 0) return map;
    const maxVisible = visiblePosts[visiblePosts.length - 1]?.number ?? 0;
    for (const m of data?.discussion ?? []) {
      if (m.kind !== "annotation") continue;
      const anchor = m.annotationFloor ?? maxVisible;
      if (anchor > maxVisible && !data?.postsComplete) continue;
      let target = visiblePosts[0]?.number ?? 1;
      for (const post of visiblePosts) {
        if (post.number <= anchor) target = post.number;
        else break;
      }
      const list = map.get(target);
      if (list) list.push(m);
      else map.set(target, [m]);
    }
    return map;
  }, [data?.discussion, data?.postsComplete, visiblePosts]);
  postsLenRef.current = visiblePosts.length;
  // 落点楼在缓存里就把全貌开关闩上：落点消费后 targetPost 清空，
  // 楼层不能从全貌缩回连续段。
  useLayoutEffect(() => {
    if (targetPresent && !revealCached) setRevealCached(true);
  }, [targetPresent, revealCached]);
  // 楼层刚加载/补齐、聊天开合时不用等滚动，先算一次离底部多远，
  // 跳到底部钮该不该露面（仓库 b0728f0 的 syncToBottom）。layout
  // effect 画之前算：钮和楼层同一帧出现/消失，不画完再冒出来
  // 把外壳又动一遍。
  useLayoutEffect(() => {
    const syncNearBottom = () => {
      const scroller = scrollContainer(rootRef.current);
      const distanceToBottom =
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      setNearBottom((prev) => (prev ? distanceToBottom <= 700 : distanceToBottom <= 500));
      setNearTop((prev) => (prev ? scroller.scrollTop <= 700 : scroller.scrollTop <= 500));
    };
    syncNearBottom();
    window.addEventListener("resize", syncNearBottom);
    return () => window.removeEventListener("resize", syncNearBottom);
  }, [visiblePosts.length, chatOpen, bbsId]);
  // 她回复里带的结构化界面命令，轮询到执行一次（仓库 b35289b）。
  // 跳本帖某楼（仓库 19ccfda）在这里收起聊天跳楼高亮，跳别帖的
  // 交给上层打开那帖落到该楼；直达本帖评注、译本帖某楼同样在
  // 这里办（收起聊天落评注/译好跳楼），跨帖的交上层。三个
  // 落点函数定义在下面，用 ref 转。
  const jumpToPostRef = useRef<(floor: number) => void>(() => {});
  const jumpToAnnotationRef = useRef<
    (annotationId?: number, floor?: number) => void
  >(() => {});
  const translateFloorRef = useRef<(floor: number) => void>(() => {});
  useExecuteUiActions(data?.discussion, (action) => {
    if (
      action.type === "jump_floor" &&
      (action.threadId === undefined || action.threadId === bbsId)
    ) {
      jumpToPostRef.current(action.floor);
    } else if (
      action.type === "open_annotation" &&
      (action.threadId === undefined || action.threadId === bbsId)
    ) {
      jumpToAnnotationRef.current(action.annotationId, action.floor);
    } else if (
      action.type === "translate_floor" &&
      (action.threadId === undefined || action.threadId === bbsId)
    ) {
      translateFloorRef.current(action.floor);
    } else {
      if (action.type === "withdraw_consensus") {
        // 服务端已撤（仓库 2845dab）：清本地刚点头标记、补刚不用
        // 标记、刷新本帖共识状态，共识块随之标已不用。
        setSavedHintsLocal((prev) => {
          if (!action.hint) return new Set();
          const next = new Set(prev);
          next.delete(action.hint);
          return next;
        });
        if (action.hint) {
          const hint = action.hint;
          setDismissedHintsLocal((prev) => new Set(prev).add(hint));
        }
        queryClient.invalidateQueries({ queryKey: ["thread", bbsId] });
        queryClient.invalidateQueries({ queryKey: ["consensus"] });
      }
      // 拟稿/作废落在本帖的，草稿卡已随回复同一趟数据显示
      // 出来，不再转发失效重取一遍——那正是回复显示之后又
      // 闪一次的一路。落在别帖/随处聊的才转发，上层失效带回。
      const draftTarget =
        action.type === "draft_new_post"
          ? bbsId
          : action.type === "draft_reply" || action.type === "discard_draft"
            ? (action.threadId ?? bbsId)
            : null;
      if (draftTarget !== null && draftTarget === bbsId) return;
      onUiAction(action);
    }
  });
  // 写操作只失效真正变了的那一面：本帖讨论/草稿/收藏只失效
  // 本帖。信息流卡片的聊过数/收藏不在这里带——进帖后信息流
  // 查询是停用的（enabled: openThread === null），失效它只是
  // 把四个页签全标过期；回列表那一跳本就失效当前页签整表
  // 生效（App 的返回 effect），卡片数那时自然跟上。
  const invalidateThread = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["thread", bbsId] });
  }, [queryClient, bbsId]);
  const invalidate = invalidateThread;
  const jumpToPostStable = useCallback(
    (number: number) => jumpToPostRef.current(number),
    [],
  );

  // 重载恢复：楼层回来后滚回读到的位置，只做一次。
  // 带着目标楼/落到底进来时以跳楼为准，不恢复旧位置；但他已经
  // 手动滚走过（锚点作废）就恢复读到的位置，不强拉回目标楼。
  useEffect(() => {
    if (!restored || scrollRestoredRef.current || !data?.card) return;
    if ((targetPost !== null || targetBottom) && !landingRef.current?.userMoved) return;
    scrollRestoredRef.current = true;
    const saved = Number(durableGet(`muse-cha-shui-jian:thread-scroll:${bbsId}`) ?? 0);
    if (saved > 0) setScrollerTop(saved);
    // 恢复到的位置就是视口锚：整串补楼插到上面时保住这一楼。
    recordViewportAnchor();
    // setScrollerTop 只动 ref/DOM，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored, targetPost, targetBottom, data, bbsId]);

  // 等待态不只靠内存标记：页面重载后标记没了，但讨论串最后一轮是他
  // 发言、她的回复还没落地，照样算在等她回，输入保持停用。超过一刻
  // 钟还没回，多半任务没跑起来，放开输入免得把他锁死在这一帖。
  const WAIT_LIMIT_MS = 15 * 60_000;
  // 最后一轮只认聊天/草稿：评注追加进来不是回复，不结束等待。
  const lastMsg = [...(data?.discussion ?? [])]
    .reverse()
    .find((m) => m.kind === "chat" || m.kind === "draft");
  // 双系统补条在途（moreComing）重载后也算还在等，末条到或
  // 超时放开输入。
  const awaitingSupplement =
    lastMsg?.author === "muse" &&
    lastMsg.kind === "chat" &&
    lastMsg.moreComing &&
    Date.now() - lastMsg.createdAt < WAIT_LIMIT_MS;
  const awaitingReply =
    (lastMsg?.author === "user" &&
      lastMsg.kind === "chat" &&
      lastMsg.id !== releasedForId &&
      Date.now() - lastMsg.createdAt < WAIT_LIMIT_MS) ||
    awaitingSupplement;
  // 末条/草稿落地那一帧就结束等待（渲染时推导），不等 effect
  // 清标记再翻一次占位与金点——外壳只动该动的那一处。
  const replyArrived =
    waiting !== null &&
    !!data?.discussion.some(
      (m) =>
          m.id > waiting.baselineId &&
          m.author === "muse" &&
          (m.kind === "chat" || m.kind === "draft") &&
          !m.moreComing,
    );
  const waitingActive =
    waiting !== null && !replyArrived && Date.now() - waiting.since < WAIT_LIMIT_MS;
  const thinking = waitingActive || awaitingReply;
  const checking =
    awaitingSupplement ||
    (waitingActive && supplementPending(data?.discussion, waiting.baselineId));
  const waitingPlaceholder =
    waitingActive && waiting?.kind === "draft"
      ? t("{muse}拟稿中…")
      : (waitingActive && waiting?.kind === "consensusRevise") ||
          (awaitingReply && lastMsg?.body.startsWith("共识点评："))
        ? t("{muse}重写共识中…")
        : (waitingActive && waiting?.kind === "revise") ||
          (awaitingReply && lastMsg?.body.startsWith("改稿意见："))
        ? t("{muse}改稿中…")
        : checking
          ? t("{muse}还在核对…")
          : t("{muse}在想…");

  // 改稿模式指的那版已经处理掉了（发出/不要了/被新版取代），模式
  // 自动退出，输入框回到聊聊，不对着一版不存在的草稿给意见。
  useEffect(() => {
    if (!reviseDraftId || !data) return;
    const target = data.discussion.find((m) => m.id === reviseDraftId);
    if (!target || (target.status !== "pending" && target.status !== "failed")) {
      setReviseDraftId(null);
    }
  }, [data, reviseDraftId]);

  // 她的新回复或草稿落地（id 大过发出时的基线），等待结束全由
  // 渲染时推导（replyArrived/waitingActive），waiting 留着下次
  // 发送覆盖——effect 里清它，是末条气泡显示后又整棵帖子页
  // 重渲一遍的那一闪。拟稿时旧回复还在串尾，不能只看最后一句
  // 是谁，判定口径不变。

  // 收起时她回了话，漂浮头像钮上亮个点，不打断读帖。action 行是
  // 界面命令不是回复，不算未读。
  const visibleDiscussionCount =
    data?.discussion.filter((m) => m.kind === "chat" || m.kind === "draft").length ?? 0;
  if (data && (chatOpen || seenDiscussionCountRef.current === null)) {
    seenDiscussionCountRef.current = visibleDiscussionCount;
  }
  const hasUnreadReply =
    !chatOpen &&
    seenDiscussionCountRef.current !== null &&
    !!data &&
    visibleDiscussionCount > seenDiscussionCountRef.current;

  // 引用稳定，聊天滚动 effect 只在真有新消息时跑，轮询不拽滚动。
  // 聊天框只留真聊天与草稿卡：评注逐楼挂在各自楼下，
  // action 行是界面命令，都不进聊天历史。
  const chatMessages = useMemo(
    () =>
      (data?.discussion ?? []).filter(
        (m) => m.kind === "chat" || m.kind === "draft",
      ),
    [data?.discussion],
  );
  useChatScroll(historyRef, chatOpen, Boolean(data), chatMessages, String(bbsId));
  useChatTimingRender(bbsId, chatOpen, chatMessages);
  useBubbleLandingGeometry(bbsId, chatOpen, chatMessages, historyRef, dockRef);

  const fetchPosts = useMutation({

    ...STAY_PUT_MUTATION,
    mutationFn: () => api.fetchThread({ bbsId }),
    onSuccess: (result) => {
      if (!result.dispatched) {
        setWaitingForTarget(false);
        // 派发失败待落末尾一并作废：人已停在当前底部，楼后来
        // 巡帖补齐也不许隔很久突然把他拽到底，再点 ↓/底部钮重来。
        setPendingBottom(false);
        // 目标楼现拉没派出去：照实报失败，底部槽位给「再拉一
        // 次」重试，不误报被删（pendingJump/targetPost 留着，
        // 重试落地照常落位或下结论）。
        setInitialFetchFailed(true);
        setNotice(t("没派出去，再点一次。"));
      } else {
        // 拿整串也算查过楼，记进共用冷却，落地后不紧接着静默重查。
        // 派出去不另弹提示气泡：等待行与底部槽位已经在说了，气泡
        // 盖在内容上出现又消失，看着就是页面动了一下。跳楼入口
        // 自己先报（见 jumpToPost），落到那楼时 landOnPost 收掉。
        stampFloorCheck();
        bottomCheckArmedRef.current = false;
        // 25ch 服务端直拉同步落地：立刻重取本帖，不等轮询。
        if (result.syncedAt) invalidateThread();
      }
    },
    onError: () => {
      setWaitingForTarget(false);
      setPendingBottom(false);
      setInitialFetchFailed(true);
      setNotice(t("没派出去，再点一次。"));
    },
  });

  // 加载最新楼（仓库 4a69b17 + edaa04f）：与自动补楼同一条
  // fetchThread（MuseBBS 无条件派发、25ch 服务端直拉同步落地）。
  // 滚到底自动查只查一次（仓库 86c1811）、手动点不受限，进行
  // 中不重复派；楼层还没齐时不自动查，底部已有拉楼状态。
  // 派发失败话留在按钮槽位，不弹气泡顶页面（失败重画的源头）。
  const refreshFailed = () => {
    const prev = refreshingObjRef.current;
    setRefreshing(null);
    if (prev?.manual)
      setBottomSlotNote({
        text: data?.card?.source.startsWith("25ch")
          ? t("还没拉回来，再点一次试试。")
          : t("没派出去，再点一次。"),
        count: prev.beforeCount,
      });
    if (prev?.initial) setInitialFetchFailed(true);
  };
  const refreshFloorsMutation = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.fetchThread({ bbsId }),
    onSuccess: (result) => {
      if (!result.dispatched) refreshFailed();
      // 25ch 直拉同步落地：立刻重取本帖走落地流程，不等轮询
      // （没新楼服务端不失效，轮询要等几秒按钮才放开）。
      else if (result.syncedAt) invalidateThread();
    },
    onError: refreshFailed,
  });
  // 自动拉楼不跟聊天输入抢（他 2026-12-29 追加线索：帖子页
  // 以前有自动拉新回帖，查这条路径是否触发页面失效刷新）。
  // 核过这条路：服务端失效推送早已停掉（saveThreadPosts 的
  // invalidateQueries 走空转 helper），客户端轮询 getThread
  // 只读、合并认冻结快照，整页重取不在这条路上；剩下的嫌疑
  // 是写动作本身——派拉楼任务、回存落库、连带派评注这一串
  // 非本地写，正是此前换文档对账里与导航时点重合的那类。
  // 滚到底静默查本来就认聊天展开不查，但进帖补整串（initial）
  // 与落点补楼绕过了这道门：楼层未齐时点开聊天打字，补楼派
  // 发与回存就落在输入中途。现自动派发统一认冻结门（聊天打
  // 开或任一输入聚焦）：冻结期间只记一笔待派，解冻（收聊天/
  // 输入结束）再补派，楼照样补齐、只是不在他打字时派。手动
  // 点「加载最新楼」是明确动作，不受此门。已在途的那趟收不
  // 回，落地靠冻结合并排队 + 输入状态恢复兜底。
  const autoFetchFrozen = chatOpen || mainFrozen;
  const pendingInitialFetchRef = useRef(false);
  const pendingAutoFetchRef = useRef<string | null>(null);
  const refreshFloors = (manual = false, initial = false) => {
    if (!data?.card) return;
    if (!manual && autoFetchFrozen) {
      if (initial) pendingInitialFetchRef.current = true;
      return;
    }
    if (refreshing) {
      // 静默查在途他点按钮：不另派一趟，把这一趟转成手动——
      // 按钮立刻禁用改文案，落地照手动在槽位报结果（仓库
      // edaa04f）。以前静默查按钮被禁用但外观不变，第一次进
      // 帖滚到底自动查，他点下去没反应、也不见禁用。
      if (manual && refreshing.silent) {
        setBottomSlotNote(null);
        setRefreshing({ ...refreshing, manual: true, silent: false });
        return;
      }
      // 这一趟其实已经落地、effect 还没清：手动点不吞掉，
      // 直接新查一趟（按钮这时看着能点，点了必须有反应）。
      else if (manual && refreshingDone(refreshing, data)) {
        // 落到下面新派一趟。
      } else return;
    } else if (refreshingRef.current) {
      // 同一帧连点两下：state 还没更新，ref 镜像挡第二下。
      return;
    }
    if (!manual && !initial && (chatOpen || !data.postsComplete)) return;
    // 静默查认所有查楼的账：五分钟内手动点过、补过楼、静默查过
    // 或刚落地，都不再自动派。手动与进帖补楼不受限，但照样记账，
    // 免得它们落地后紧接着又来一趟静默的。
    if (!manual && !initial && Date.now() - lastFloorCheckRef.current < 5 * 60_000)
      return;
    stampFloorCheck();
    bottomCheckArmedRef.current = false;
    refreshingRef.current = true;
    if (initial) setInitialFetchFailed(false);
    if (manual) setBottomSlotNote(null);
    setRefreshing({
      baselineSyncedAt: data.syncedAt,
      beforeCount: data.posts.length,
      manual,
      initial,
      silent: !manual && !initial,
      since: Date.now(),
    });
    refreshFloorsMutation.mutate();
  };
  refreshFloorsRef.current = refreshFloors;
  // 落点补楼（目标楼/末尾楼还没回来自动拿整串）同认冻结门：
  // 聊天打开/输入中只记待派，解冻补派。跳楼/跳评注亲手触发
  // 的 fetchPosts 不走这里（那时聊天已收起）。
  const autoFetchPosts = (key: string) => {
    if (autoFetchFrozen) {
      pendingAutoFetchRef.current = key;
      return;
    }
    // 基线记在真派发这一刻（冻结期间 syncedAt 可能已被巡帖
    // 抬过，拿旧基线会误判现拉已落地）。
    targetFetchBaselineRef.current.set(key, dataRef.current?.syncedAt ?? 0);
    fetchPosts.mutate();
  };
  const dataRef = useRef(data);
  dataRef.current = data;
  // 解冻补派冻结期间记下的自动拉楼：楼已齐（巡帖顺带补上）
  // 就不派了，免得解冻帧又起一趟没必要的任务与回存。
  useEffect(() => {
    if (autoFetchFrozen) return;
    const wantInitial = pendingInitialFetchRef.current;
    const wantAuto = pendingAutoFetchRef.current;
    if (!wantInitial && !wantAuto) return;
    pendingInitialFetchRef.current = false;
    pendingAutoFetchRef.current = null;
    // 目标楼现拉不认 postsComplete：本地记的已齐只是上次同
    // 步状态，目标楼不在缓存就照样现拉核实；落末尾（bottom）
    // 已齐则不用拉。进帖补整串已齐不派。
    if (wantAuto && !(wantAuto.endsWith(":bottom") && dataRef.current?.postsComplete)) {
      targetFetchBaselineRef.current.set(
        wantAuto,
        dataRef.current?.syncedAt ?? 0,
      );
      fetchPosts.mutate();
    } else if (wantInitial && !dataRef.current?.postsComplete) {
      refreshFloorsRef.current(false, true);
    }
    // fetchPosts 是稳定的 mutation 对象，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFetchFrozen]);
  // 最新楼落地：syncedAt 变大（initial 还要楼齐，见上）。新楼追加
  // 在下面，阅读位置不动；有新楼报几楼，手动拉没新楼说已经是
  // 最新，自动拉没新楼不打扰。
  useEffect(() => {
    // 冻结期间拉楼落地只落库：底部槽位文案/新楼提示/扩段全部
    // 排队，解冻这一 effect 重跑一次生效（refreshing 还在）。
    if (mainFrozen) return;
    if (!refreshing || !data) return;
    if (refreshingDone(refreshing, data)) {
      const arrived = data.posts.length - refreshing.beforeCount;
      const manual = refreshing.manual;
      const initial = refreshing.initial;
      // 落地这一刻续上冷却并 disarm：没新楼也算查完了，接下来
      // 在底部怎么挪都不自动再查，等他手动点或过五分钟离开再回。
      stampFloorCheck();
      bottomCheckArmedRef.current = false;
      setRefreshing(null);
      // 新楼到了整串渲出来（仓库 e877506 refreshFloors 同规矩），
      // 没新楼保持已渲段数。
      if (arrived > 0) setShownFloors(data.posts.length);
      // 手动结果写在按钮槽位（仓库 edaa04f），不弹气泡顶页面；
      // 静默查到新楼才弹一声（人可能不在底部），没新楼不打扰。
      if (manual && !initial)
        setBottomSlotNote({
          text: arrived > 0 ? tf("新到 {n} 楼", { n: arrived }) : t("已经是最新了"),
          count: data.posts.length,
        });
      else if (arrived > 0 && !initial)
        setNotice(tf("新到 {n} 楼", { n: arrived }));
    }
  }, [refreshing, data, mainFrozen]);
  // 后台巡帖给本帖追加新楼（服务端只失效真有新楼的本帖）：已渲段
  // 正好覆盖旧全部楼层时新楼直接追加在现有楼后面，不藏在「继续
  // 看」后面；还在前面的分段里就不强行展开，段尾计数更新即可。
  // 渲染时直接推导，不走 effect 扩段——effect 扩段会让底部先闪
  // 一帧「继续看（还剩 N 楼）」再变回「加载最新楼」，停在底部
  // 最明显。不自动滚到底，跳到底部钮会提示下面有新楼。
  const prevPostsLenRef = useRef<number | null>(null);
  const postsLength = data?.posts.length ?? 0;
  // 拉楼落地那一帧就把新楼全渲出来（渲染时推导）：以前靠落地
  // effect setShownFloors 扩段，楼层先按旧段数画一帧、effect
  // 再扩一帧，整串落地等于重画两遍。
  const refreshingLandedNow =
    refreshing !== null && !!data && refreshingDone(refreshing, data);
  const effectiveShownFloors = Math.max(
    prevPostsLenRef.current !== null &&
      prevPostsLenRef.current > 0 &&
      shownFloors >= prevPostsLenRef.current
      ? Math.max(shownFloors, postsLength)
      : shownFloors,
    refreshingLandedNow && refreshing && postsLength > refreshing.beforeCount
      ? postsLength
      : 0,
  );
  shownFloorsRef.current = effectiveShownFloors;
  useEffect(() => {
    if (postsLength > 0) prevPostsLenRef.current = postsLength;
  }, [postsLength]);

  // 三分钟还没落地多半任务没跑起来，放开不锁死。
  useEffect(() => {
    if (!refreshing) return;
    const timer = setTimeout(() => {
      setRefreshing((prev) => {
        if (prev && prev.since === refreshing.since) {
          if (prev.manual)
            setBottomSlotNote({
              text: t("还没拉回来，再点一次试试。"),
              count: prev.beforeCount,
            });
          if (prev.initial) setInitialFetchFailed(true);
          return null;
        }
        return prev;
      });
    }, 180_000);
    return () => clearTimeout(timer);
  }, [refreshing]);

  // 进帖楼层未齐自动拉整串，不放按钮等人点（他实况截图）：底部
  // 显示「拉最新楼中…」，拉完轮询带回自动渲染；每帖只自动派一次，
  // 失败/超时底部才出现重试。落点帖（targetPost/targetBottom）走
  // 下面各自的自动拿整串，不重复派。
  useEffect(() => {
    if (!data?.card || data.postsComplete) return;
    if (targetPost !== null || targetBottom) return;
    if (initialFetchRef.current === bbsId) return;
    initialFetchRef.current = bbsId;
    refreshFloors(false, true);
    // refreshFloors 每次渲染重建，靠 initialFetchRef 防重复派。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, bbsId, targetPost, targetBottom]);

  // 从最新页/通知/我的点进来：落到对应那楼并高亮（仓库 be42866）。
  // 那楼已在缓存里就先落在它上面，整串还没齐同时后台补齐，补完
  // 锚点保位不跑位（见下方保位 effect）；那楼还没同步回来就自动
  // 去拿整串，轮询等它回来再落；整串都齐了还没有那楼（多半被删
  // 了）就停下说明，不空等。等的时候他手动滚走，回来也不强拉。
  // 用 layout effect，楼层一渲染就落位，不先闪一下帖子头。
  useLayoutEffect(() => {
    if (targetPost === null || !data?.card) return;
    const key = `${bbsId}:${targetPost}`;
    if (jumpedToRef.current === key) return;
    if (data.posts.some((p) => p.number === targetPost)) {
      // 落点段先渲（仓库 e877506）：目标楼在已渲段之外先扩到那段，
      // 下一帧提交再落——扩段与落位都在画之前，不闪帖子头。
      if (targetPost > effectiveShownFloors) {
        setShownFloors(segmentFor(targetPost));
        return;
      }
      jumpedToRef.current = key;
      setWaitingForTarget(false);
      if (landingRef.current?.userMoved) {
        // 他已经手动滚走看别的了，目标楼到了也不拽回去。
        onTargetConsumed();
      } else {
        // 同步落位，不等下一帧：以前 requestAnimationFrame 里跳，
        // 先画一遍帖子头/整串顶部再跳到目标楼，加载完成那一刻
        // 整页重画一遍，就是他这次报的。点评注进来的落评注本身
        // 并高亮它；评注已不在串里（重评换了新条）退回落它挂的楼。
        if (targetAnnotation !== null && landOnAnnotation(targetAnnotation, targetPost)) {
          setHighlightedAnnotation(targetAnnotation);
        } else if (landOnPost(targetPost)) {
          setHighlightedPost(targetPost);
        }
        // 跳到了就清掉目标：之后重载按读到的位置恢复，不再拽回这一楼。
        onTargetConsumed();
      }
      // 先落在目标楼，整串其余楼后台补齐（底部显示拉最新楼中），
      // 补齐的楼插到目标楼上面时锚点保位，眼前那楼不动。
      if (!data.postsComplete && initialFetchRef.current !== bbsId) {
        initialFetchRef.current = bbsId;
        refreshFloors(false, true);
      }
      return;
    }
    // 目标楼不在缓存：先现拉一次整串核实，无论 postsComplete
    // 真假（本地已齐只是上次同步状态，通知指向的新楼可能还
    // 没同步进来）。现拉落地（syncedAt 过基线、fetchPending
    // 清掉）后仍不在且整串已齐，才报可能被删了。
    const baseline = targetFetchBaselineRef.current.get(key);
    if (
      data.postsComplete &&
      baseline !== undefined &&
      data.syncedAt > baseline &&
      !data.fetchPending
    ) {
      jumpedToRef.current = key;
      setWaitingForTarget(false);
      if (landingRef.current) {
        landingRef.current = { ...landingRef.current, pending: false };
      }
      setNotice(tf("整串楼都拿回来了，里面没有 #{n} 楼，可能被删了。", { n: targetPost }));
      onTargetConsumed();
      return;
    }
    if (autoFetchRef.current !== key) {
      autoFetchRef.current = key;
      setWaitingForTarget(true);
      autoFetchPosts(key);
    } else if (!waitingForTarget && baseline !== undefined && data.fetchPending) {
      // 重进/重载回来现拉还在途：恢复等待轮询，不重复派。
      setWaitingForTarget(true);
    }
    // autoFetchPosts/fetchPosts 只读 ref 与稳定 mutation，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetPost, targetAnnotation, data, bbsId, effectiveShownFloors]);

  // 点评论图标进来：落到最后一楼。整串还没同步齐就先落到已有的底部，
  // 同时去拿整串，拿回来再落到真正的最后一楼并亮一下；等的时候他
  // 手动滚走就不拽回来（锚点作废，同目标楼规矩）。
  useLayoutEffect(() => {
    if (!targetBottom || !data?.card) return;
    const key = `${bbsId}:bottom`;
    // 同步落底，不等下一帧：整串落地那一帧就停在最后一楼，
    // 不先画一遍顶部再跳下来。
    const scrollToBottom = () => {
      const scroller = scrollContainer(rootRef.current);
      setScrollerTop(scroller.scrollHeight);
    };
    if (data.postsComplete) {
      if (jumpedToRef.current === key) return;
      jumpedToRef.current = key;
      setWaitingForTarget(false);
      if (!landingRef.current?.userMoved) {
        scrollToBottom();
        const last = data.posts[data.posts.length - 1];
        if (last) {
          const el = document.getElementById(`post-${last.number}`);
          if (el) {
            landingRef.current = {
              floor: last.number,
              annotationId: null,
              top: el.getBoundingClientRect().top,
              userMoved: false,
              pending: false,
            };
            viewportAnchorRef.current = {
              floor: last.number,
              top: el.getBoundingClientRect().top,
            };
          }
          setHighlightedPost(last.number);
        }
        setNotice((prev) => (prev === t("拉最新楼中…") ? "" : prev));
      }
      onTargetConsumed();
      return;
    }
    if (bottomScrolledRef.current !== key) {
      bottomScrolledRef.current = key;
      // 待落点记下总楼数那楼：等整串期间手动滚动能作废锚点。
      if (landingRef.current && landingRef.current.floor === 0) {
        landingRef.current = { ...landingRef.current, floor: data.card.postsCount };
      }
      if (!landingRef.current?.userMoved) scrollToBottom();
    }
    if (autoFetchRef.current !== key) {
      autoFetchRef.current = key;
      setWaitingForTarget(true);
      autoFetchPosts(key);
    }
    // autoFetchPosts 只读 ref 与稳定 mutation，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetBottom, data, bbsId]);

  // 落点保位（仓库 be42866）：补齐的楼插到目标楼上面、等待提示
  // 消失、分段整串渲，都会把目标楼顶离落位时的偏移；他没手动
  // 滚走就按落位偏移对回去，眼前那楼不动。手动滚走后不保。
  useLayoutEffect(() => {
    const landing = landingRef.current;
    if (!landing || landing.userMoved || landing.pending || landing.top === null) return;
    const el =
      (landing.annotationId !== null
        ? document.getElementById(`annotation-${landing.annotationId}`)
        : null) ?? document.getElementById(`post-${landing.floor}`);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - landing.top;
    if (Math.abs(delta) > 0.5) {
      const scroller = scrollContainer(rootRef.current);
      setScrollerTop(scroller.scrollTop + delta);
      landing.top = el.getBoundingClientRect().top;
    }
    // setScrollerTop 只动 ref/DOM，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.posts, shownFloors, waitingForTarget, targetPost, targetBottom, visiblePosts]);

  // 视口保位：落点锚不在保的时候（他滚开读别的楼、普通进帖读
  // 主楼、重载恢复），整串补楼插到正在读的那楼上面同样不许顶走
  // 眼前内容。楼层变化那一帧画之前按视口锚偏移对回去；待落点
  // 期间不保（落点本身就是要跳过去，同步落位已处理）。
  useLayoutEffect(() => {
    const landing = landingRef.current;
    if (landing && !landing.userMoved) return;
    const anchor = viewportAnchorRef.current;
    if (!anchor) return;
    const el = document.getElementById(`post-${anchor.floor}`);
    if (!el) {
      viewportAnchorRef.current = null;
      return;
    }
    const delta = el.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) > 0.5) {
      const scroller = scrollContainer(rootRef.current);
      setScrollerTop(scroller.scrollTop + delta);
      anchor.top = el.getBoundingClientRect().top;
    }
    // setScrollerTop 只动 ref/DOM，不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.posts, effectiveShownFloors, waitingForTarget, visiblePosts]);

  // 高亮亮几秒就退下去，不一直挂在那楼上。
  useEffect(() => {
    if (highlightedPost === null) return;
    const timer = setTimeout(() => setHighlightedPost(null), 2600);
    return () => clearTimeout(timer);
  }, [highlightedPost]);
  useEffect(() => {
    if (highlightedAnnotation === null) return;
    const timer = setTimeout(() => setHighlightedAnnotation(null), 2600);
    return () => clearTimeout(timer);
  }, [highlightedAnnotation]);

  // 跳到某一楼并高亮（仓库 jumpFloor）：收起浮坞、滚到那楼。
  // 只认明确动作：已发草稿的落款点它跳过去、引用楼号、聊天
  // 命令。发帖成功不自动跳（见下面发帖成功那一刻）。
  // 那楼还没同步回来就先去拿整串，回来再跳，不空点。↓ 待落末尾
  // （仓库 adf4f41）：楼还没拉齐/分段没渲完时先记下，齐了在 layout
  // effect 里画之前停到帖子末尾；等的时候手动滚走（landing
  // userMoved）就不强拉。两个状态声明在上面（快照合并推导要用）。

  // 冻结快照合并在渲染时推导（见上方 data 与 mergeThreadSnapshot）：
  // 整份生效只给明确动作与正在等的东西，其余只放行讨论追加、自己
  // 刚发出的那楼、收藏状态与点译的那一楼，标题/页眉楼数/已有楼层/
  // 底部槽位判定（postsComplete）冻在原地。以前帖子页没有这层：
  // 巡帖抬了楼数、后台译好几楼、评注落地，只要有一次重取（评注
  // 推送、回复、收藏、轮询）就把积压变化一股脑换上眼前——页眉
  // 楼数跳、每楼冒出译文开关撑高整列、底部按钮翻面，停留久了
  // 就一波波重画。

  const jumpToPost = (number: number) => {
    // 聊天开着才走收起动画；本来就收着时头像钮原地不动，
    // 不给已挂载的它加动画类重播一遍。
    if (chatOpen) closeChat();
    else setChatOpen(false);
    // 明说跳哪楼就是新落点：锚点换到这楼，等楼期间手动滚走作废。
    landingRef.current = {
      floor: number,
      annotationId: null,
      top: null,
      userMoved: false,
      pending: true,
    };
    durableSet(landingMovedKey(number), null);
    if (!data?.posts.some((p) => p.number === number)) {
      // 目标楼不在缓存一律现拉核实（不认 postsComplete），基
      // 线记派发时 syncedAt，落地仍不在才报被删。
      targetFetchBaselineRef.current.set(
        `${bbsId}:${number}`,
        data?.syncedAt ?? 0,
      );
      setPendingJump(number);
      setWaitingForTarget(true);
      setNotice(t("拉最新楼中…"));
      fetchPosts.mutate();
      return;
    }
    // 那楼已经画出来了就同步落过去，不等两帧先画一遍原地再跳；
    // 还没画出来（分段之外/未齐时连续段之外）先扩段打开全貌，
    // pendingJump 在下一帧提交的 layout effect 里画之前落位。
    if (document.getElementById(`post-${number}`)) {
      if (landOnPost(number)) setHighlightedPost(number);
      return;
    }
    if (number > shownFloors) setShownFloors(segmentFor(number));
    setRevealCached(true);
    setPendingJump(number);
  };
  jumpToPostRef.current = jumpToPost;
  // 直达本帖评注（聊天命令/引用标记）：收起聊天，落到评注本身
  // 并高亮，同信息流点评注进来的落点。annotationId 省略落最新
  // 一条；这帖还没评注就照实说一句，不假装落到了。锚点楼还没
  // 画出来先扩段/补楼，pendingAnnotation 在 layout effect 里
  // 画之前落位（同 pendingJump 口径）。
  const jumpToAnnotation = (annotationId?: number, floor?: number) => {
    const annotations = (data?.discussion ?? []).filter(
      (m) => m.kind === "annotation",
    );
    const row = annotationId
      ? annotations.find((m) => m.id === annotationId)
      : annotations[annotations.length - 1];
    if (!row) {
      setNotice(t("这帖还没有评注。"));
      return;
    }
    if (chatOpen) closeChat();
    else setChatOpen(false);
    const anchorFloor =
      floor ?? row.annotationFloor ?? data?.card?.annotationFloor ?? 1;
    landingRef.current = {
      floor: anchorFloor,
      annotationId: row.id,
      top: null,
      userMoved: false,
      pending: true,
    };
    durableSet(landingMovedKey(anchorFloor), null);
    if (document.getElementById(`annotation-${row.id}`)) {
      if (landOnAnnotation(row.id, anchorFloor))
        setHighlightedAnnotation(row.id);
      return;
    }
    if (!data?.posts.some((p) => p.number === anchorFloor)) {
      targetFetchBaselineRef.current.set(
        `${bbsId}:${anchorFloor}`,
        data?.syncedAt ?? 0,
      );
      setPendingAnnotation({ annotationId: row.id, floor: anchorFloor });
      setWaitingForTarget(true);
      setNotice(t("拉最新楼中…"));
      fetchPosts.mutate();
      return;
    }
    if (anchorFloor > shownFloors) setShownFloors(segmentFor(anchorFloor));
    setRevealCached(true);
    setPendingAnnotation({ annotationId: row.id, floor: anchorFloor });
  };
  jumpToAnnotationRef.current = jumpToAnnotation;
  useLayoutEffect(() => {
    if (pendingJump === null || !data) return;
    if (data.posts.some((p) => p.number === pendingJump)) {
      // 楼到了但还没画出来（连续段之外）：打开全貌扩段，
      // 下一帧提交再落，全程画之前完成，不闪中间画面。
      if (!document.getElementById(`post-${pendingJump}`)) {
        if (pendingJump > shownFloors) setShownFloors(segmentFor(pendingJump));
        if (!revealCached) setRevealCached(true);
        return;
      }
      const number = pendingJump;
      setPendingJump(null);
      setWaitingForTarget(false);
      // 等楼期间手动滚走了，楼到了也不强拉。
      if (!landingRef.current?.userMoved && landOnPost(number)) {
        setHighlightedPost(number);
      }
    } else {
      // 目标楼不在缓存：现拉落地（syncedAt 过基线、fetchPending
      // 清掉）后仍不在且整串已齐，才报可能被删了；还没现拉过
      // （基线缺失）先派一次，不拿 postsComplete 直接下结论。
      const key = `${bbsId}:${pendingJump}`;
      const baseline = targetFetchBaselineRef.current.get(key);
      if (
        data.postsComplete &&
        baseline !== undefined &&
        data.syncedAt > baseline &&
        !data.fetchPending
      ) {
        setPendingJump(null);
        setWaitingForTarget(false);
        if (landingRef.current) {
          landingRef.current = { ...landingRef.current, pending: false };
        }
        setNotice(tf("整串楼都拿回来了，里面没有 #{n} 楼，可能被删了。", { n: pendingJump }));
      } else if (baseline === undefined) {
        targetFetchBaselineRef.current.set(key, data.syncedAt);
        setWaitingForTarget(true);
        setNotice(t("拉最新楼中…"));
        fetchPosts.mutate();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingJump, data, shownFloors, revealCached, effectiveShownFloors]);
  useLayoutEffect(() => {
    if (pendingAnnotation === null || !data) return;
    const { annotationId, floor } = pendingAnnotation;
    if (document.getElementById(`annotation-${annotationId}`)) {
      setPendingAnnotation(null);
      setWaitingForTarget(false);
      if (
        !landingRef.current?.userMoved &&
        landOnAnnotation(annotationId, floor)
      ) {
        setHighlightedAnnotation(annotationId);
      }
      return;
    }
    if (data.posts.some((p) => p.number === floor)) {
      // 锚点楼到了、评注还没画出来（连续段之外）：扩段打开
      // 全貌，下一帧提交再落。
      if (floor > shownFloors) setShownFloors(segmentFor(floor));
      if (!revealCached) setRevealCached(true);
      return;
    }
    // 锚点楼不在缓存：同目标楼口径，先现拉核实，落地仍不在
    // 且整串已齐才报那楼不在了，不拿 postsComplete 直接下结论。
    const key = `${bbsId}:${floor}`;
    const baseline = targetFetchBaselineRef.current.get(key);
    if (
      data.postsComplete &&
      baseline !== undefined &&
      data.syncedAt > baseline &&
      !data.fetchPending
    ) {
      setPendingAnnotation(null);
      setWaitingForTarget(false);
      if (landingRef.current) {
        landingRef.current = { ...landingRef.current, pending: false };
      }
      setNotice(t("这条评注挂的那楼不在了。"));
    } else if (baseline === undefined) {
      targetFetchBaselineRef.current.set(key, data.syncedAt);
      setWaitingForTarget(true);
      setNotice(t("拉最新楼中…"));
      fetchPosts.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAnnotation, data, shownFloors, revealCached, effectiveShownFloors]);
  // 停到当前已加载底部（↓ 点下那一刻与新楼到达跟随共用）：
  // 不是最后一楼的开头，单楼长文点 ↓ 不等于回开头。落点锚记
  // 已渲的最后一楼；楼还没齐锚保持 pending，保位 effect 不
  // 跟跟随打架，齐了才落定按偏移保位。
  const landAtCurrentBottom = () => {
    if (!data) return;
    const scroller = scrollContainer(rootRef.current);
    setScrollerTop(scroller.scrollHeight);
    setNearBottom(true);
    const last =
      visiblePosts[visiblePosts.length - 1] ?? data.posts[data.posts.length - 1];
    if (last) {
      const el = document.getElementById(`post-${last.number}`);
      landingRef.current = {
        floor: last.number,
        annotationId: null,
        top: el ? el.getBoundingClientRect().top : null,
        userMoved: false,
        pending: !data.postsComplete,
      };
      if (el) {
        viewportAnchorRef.current = {
          floor: last.number,
          top: el.getBoundingClientRect().top,
        };
      }
    }
  };
  // ↓ 落末尾（仓库 adf4f41）：已加载的楼先全渲出来（分段/连续
  // 段扩完下一帧），画之前停到当前底部——楼还没拉齐也立刻停
  // 过去，不再只记待落点原地不动、只冒一句「拉最新楼中…」
  // （他实况：拉新楼中点 ↓ 没用）。楼没齐 pendingBottom 留着，
  // 新楼一到 data 变、这 effect 再跑跟随到新底部，整串齐了
  // 才收尾清等待与提示；手动滚走过就不强拉，齐了照样收尾。
  useLayoutEffect(() => {
    if (!pendingBottom || !data) return;
    const loadedCount = data.postsComplete ? data.posts.length : visiblePosts.length;
    if (effectiveShownFloors < loadedCount) {
      setShownFloors(loadedCount);
      return;
    }
    if (landingRef.current?.userMoved) {
      if (data.postsComplete) {
        setPendingBottom(false);
        setWaitingForTarget(false);
        setNotice((prev) => (prev === t("拉最新楼中…") ? "" : prev));
      }
      return;
    }
    landAtCurrentBottom();
    if (data.postsComplete) {
      setPendingBottom(false);
      setWaitingForTarget(false);
      setNotice((prev) => (prev === t("拉最新楼中…") ? "" : prev));
    }
    // landAtCurrentBottom/setScrollerTop 只动 ref/DOM 与已列状态，
    // 不进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingBottom, data, effectiveShownFloors, visiblePosts]);
  // 等目标楼也有期限（仓库 04da861）：三分钟还没落地多半任务
  // 没跑起来，停轮询、底部给重试，不为一楼一直刷页面。楼后来
  // 真到了，目标楼 effect 照常落位（jumpedToRef 还没记）。
  useEffect(() => {
    if (!waitingForTarget) return;
    const timer = setTimeout(() => {
      setWaitingForTarget(false);
      // pendingJump 留着：底部「再拉一次」重试落地照常落位或
      // 下结论；手动滚走过 landing userMoved 挡强拉。
      setPendingBottom(false);
      // 待落点作废，视口保位重新接管；楼后来真到了目标楼
      // effect 照常落位（jumpedToRef 还没记）。
      if (landingRef.current?.pending) {
        landingRef.current = { ...landingRef.current, pending: false };
      }
      setInitialFetchFailed(true);
      setNotice(t("楼还没拉回来，再点一次试试。"));
    }, 180_000);
    return () => clearTimeout(timer);
    // data 只取 postsComplete 当下快照，不进依赖免得重置计时。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingForTarget]);

  // 发帖成功那一刻：草稿从「正在发」变「已发出」，楼层与楼数已由
  // markDraftPosted 回同步进库，合并快照把新楼追加在帖子末尾、
  // 草稿卡状态行原地变「已发出 · #N 楼」，这里只报一声，不关
  // 聊天面板、不滚去新楼、不扩分段——以前成功那一刻自动
  // jumpToPost：面板收起、整页滚到新楼高亮、分段展开，
  // pendingJump 还让随后全量回存那趟整份快照生效，就是他说的
  // 发帖成功触发全页刷新。想看新楼点稿下状态行跳过去，那是
  // 明确动作。只认本次停留期间的状态转变，进帖时早就发出的
  // 不重复报。
  const draftStatusRef = useRef<Map<number, string> | null>(null);
  useLayoutEffect(() => {
    if (!data) return;
    const prev = draftStatusRef.current;
    const next = new Map<number, string>();
    for (const msg of data.discussion) {
      if (msg.kind === "draft") next.set(msg.id, msg.status ?? "");
    }
    draftStatusRef.current = next;
    if (!prev) return;
    for (const msg of data.discussion) {
      if (
        msg.kind === "draft" &&
        msg.status === "posted" &&
        msg.postedNumber &&
        prev.get(msg.id) !== undefined &&
        prev.get(msg.id) !== "posted"
      ) {
        if (msg.postedThreadId) {
          // 新帖发出：落款在稿下点进新帖，不跳当前页的楼。
          setNotice(t("发出去了，稿下有「已发出 · 去看这帖」。"));
        } else {
          setNotice(tf("发出去了，#{n} 楼。", { n: msg.postedNumber ?? 0 }));
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // 收藏记楼号：页眉书签是整帖（0 楼），每楼自己的书签收那一楼。
  const favorite = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (floor: number) => api.toggleFavorite({ bbsId, floor }),
    onSettled: invalidate,
    onError: () => setNotice(t("收藏没存上，再试一次。")),
  });

  // 点哪楼译哪楼：原文一直摆着，译好本地失效带回只换这一楼
  // （服务端失效推送已停，见服务端 invalidateQueries 处）；
  // 他要是正切在原文看别的楼，不把那些开关拽回去。
  const translateFloor = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (floor: number) => api.translateFloor({ bbsId, floor }),
    onMutate: (floor) => {
      // 点译的那一楼是亲手触发：冻结快照合并认这个集合，译好
      // 只换这一楼；没点过的楼后台译好也不原地换。
      pendingFloorTranslationRef.current.add(floor);
      setFloorTranslating((prev) => new Set(prev).add(floor));
      setFloorTranslateFailed((prev) => {
        if (!prev.has(floor)) return prev;
        const next = new Set(prev);
        next.delete(floor);
        return next;
      });
    },
    onSuccess: (result, floor) => {
      // 没译成就照实标失败：抓回了原文全文（fetched）但翻译
      // 没成时以前只失效重取、不标失败，楼上什么都不变，
      // 看着像点了没反应。原文抓回来了照样带回显示。
      if (!result.translated) {
        pendingFloorTranslationRef.current.delete(floor);
        setFloorTranslateFailed((prev) => new Set(prev).add(floor));
      }
      if (result.translated || result.fetched)
        queryClient.invalidateQueries({ queryKey: ["thread", bbsId] });
    },
    onError: (_error, floor) => {
      pendingFloorTranslationRef.current.delete(floor);
      setFloorTranslateFailed((prev) => new Set(prev).add(floor));
    },
    onSettled: (_result, _error, floor) =>
      setFloorTranslating((prev) => {
        const next = new Set(prev);
        next.delete(floor);
        return next;
      }),
  });
  const translateFloorMutate = translateFloor.mutate;
  // 回调引用恒定（楼层经 ref 读）：依赖 data.posts 时每趟数据
  // 落地回调都换新，PostFloors memo 全失效、整列楼层重渲。
  const postsForLangRef = useRef(data?.posts);
  postsForLangRef.current = data?.posts;
  const onChooseFloorLang = useCallback(
    (floor: number, choice: "orig" | "trans") => {
      setFloorLangChoice((prev) =>
        prev[floor] === choice ? prev : { ...prev, [floor]: choice },
      );
      if (choice !== "trans") return;
      // 还没译全的点「翻译」就是现在译这一楼，译的期间整楼停
      // 原文；已译全的切「译文」只切显示。
      const post = postsForLangRef.current?.find((post) => post.number === floor);
      if (post?.needsTranslation) translateFloorMutate(floor);
    },
    [translateFloorMutate],
  );
  // 正文 >>N 引用链接跳楼：引用恒定转 jumpToPostRef，楼层 memo
  // 不因跳楼回调换新整列重渲。
  const onJumpFloorStable = useCallback(
    (floor: number) => jumpToPostRef.current(floor),
    [],
  );
  // 译本帖某楼（聊天命令）：同点那楼「翻译」一口径——没译全
  // 现在译、译全切译文显示——再收起聊天落到那楼看。
  translateFloorRef.current = (floor: number) => {
    onChooseFloorLang(floor, "trans");
    jumpToPostRef.current(floor);
  };
  // 气泡/评注里帖子引用标记 [[帖…]] 点开：本帖的楼/评注就地
  // 落（同 #N 楼口径），别帖的转界面命令交上层打开。引用恒定
  // 转 ref，气泡与评注 memo 不陪跑。
  const openThreadRefRef = useRef<(ref: ThreadRef) => void>(() => {});
  openThreadRefRef.current = (ref: ThreadRef) => {
    if (ref.threadId === bbsId) {
      if (ref.annotation) jumpToAnnotationRef.current();
      else jumpToPostRef.current(ref.floor ?? 1);
      return;
    }
    onUiAction(threadRefAction(ref));
  };
  const onOpenThreadRefStable = useCallback(
    (ref: ThreadRef) => openThreadRefRef.current(ref),
    [],
  );
  // 订阅没带正文：只抓原文全文摆上，不顺手翻译。
  const fetchBody = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.fetchThreadBody({ bbsId }),
    onSuccess: (result) => {
      setBodyFetchState(result.fetched || result.ok ? "idle" : "failed");
      if (result.fetched || result.ok)
        queryClient.invalidateQueries({ queryKey: ["thread", bbsId] });
    },
    onError: () => setBodyFetchState("failed"),
  });
  // 评注后台慢慢做：帖子先显示，服务端说该派了（annotationNeeded）
  // 再单独派发，不让读帖轮询等派发、新楼晚一拍才露面。
  const annotationTriedRef = useRef<number | null>(null);
  useEffect(() => {
    // 自动派评注同认冻结门（见 refreshFloors 处）：聊天打开/
    // 输入中不新派，解冻后本 effect 重跑再派，不记 tried。
    if (autoFetchFrozen) return;
    if (!data?.annotationNeeded || annotationTriedRef.current === bbsId) return;
    annotationTriedRef.current = bbsId;
    void api
      .requestAnnotation({ bbsId })
      .then((result) => {
        if (!result.dispatched) return;
        // 记下等待账：帖子页开着慢轮询带回评注挂末尾楼下。派发
        // 本身不失效重取——pending
        // 翻转是不可见状态，不值得让正读的页面多重取一遍。
        setAnnotationWaitSince(Date.now());
      })
      .catch(() => {});
  }, [data?.annotationNeeded, bbsId, autoFetchFrozen]);
  // 评注落地（等待账之后追加进讨论）就清账停轮询，不等十分钟
  // 到期。认原始查询数据不认冻结快照：锚点在中间/聊天冻结时
  // 评注被合并扣下，快照里没有，清账不能等它摆上才停轮询。
  useEffect(() => {
    if (annotationWaitSince === null || !thread.data) return;
    if (
      thread.data.discussion.some(
        (m) => m.kind === "annotation" && m.createdAt >= annotationWaitSince,
      ) ||
      // 整篇/这批无价值不写评注：没有评注行回来，服务端
      // pending 与 needed 都落下就是评完了，清账停轮询，
      // 不等十分钟窗口过期。
      (!thread.data.annotationPending && !thread.data.annotationNeeded)
    ) {
      setAnnotationWaitSince(null);
    }
  }, [annotationWaitSince, thread.data]);
  // 后台翻译静默落库、不推失效（停留不重画）。进帖也不再重取
  // 一次追译文：缓存先画原文、重取回来整页换成译文，就是进帖
  // 后那一下全部重画。后台已译好的点那楼「翻译」即带回（服务端
  // 已有缓存秒回），没点的照旧摆原文，开关就在楼上。
  const fetchBodyMutate = fetchBody.mutate;
  // 进帖不自动翻译；订阅没带正文的只抓原文全文，译等点主楼。
  useEffect(() => {
    // 自动抓正文同认冻结门：聊天打开/输入中不新派，解冻补派。
    if (autoFetchFrozen) return;
    if (!data?.needsBodyFetch || bodyFetchTriedRef.current === bbsId) return;
    bodyFetchTriedRef.current = bbsId;
    setBodyFetchState("working");
    fetchBodyMutate();
  }, [data?.needsBodyFetch, bbsId, fetchBodyMutate, autoFetchFrozen]);

  const send = useMutation({

    ...STAY_PUT_MUTATION,
    mutationFn: (body: string) => {
      // 她感知当前页面（仓库 ee5b80e）：当前帖 + 正读到的楼层，
      // 发送这一刻按屏幕位置算，最后一楼顶过视口四成处即在读它。
      let readingFloor: number | null = null;
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('[id^="post-"]'))) {
        const n = Number(el.id.slice(5));
        if (n > 0 && el.getBoundingClientRect().top <= window.innerHeight * 0.4) {
          readingFloor = n;
        }
      }
      return api.postDiscussion({
        bbsId,
        body,
        pageContext: {
          tab: "帖子",
          visible: data?.card ? [`${bbsId}帖 《${data.card.title}》`] : [],
          readingFloor,
        },
      });
    },
    onSuccess: (result, body) => {
      const click = sendClickRef.current;
      sendClickRef.current = null;
      if (click && result.id > 0) {
        const returnedAt = Date.now();
        reportChatTiming(`t${result.id}`, bbsId, [
          { stage: "client_click", atMs: click.atMs, chars: click.chars },
          {
            stage: "client_post_returned",
            atMs: returnedAt,
            durMs: returnedAt - click.atMs,
            chars: body.length,
            meta: { dispatched: result.dispatched },
          },
        ]);
      }
      // 聊天里明说即点头（仓库 3859a60）：存共识/发草稿已由空间落笔，
      // 刷新后共识按钮禁掉、草稿进发出中，发出后稿下有落款。
      const notices: string[] = [];
      if (result.consensusSaved) {
        notices.push(t("记下了，下次同步提炼进{muse}的记忆。"));
        queryClient.invalidateQueries({ queryKey: ["consensus"] });
      }
      if (result.draftApproval?.blockedReason) {
        notices.push(tf("这版先拦下了：{reason}。", { reason: result.draftApproval.blockedReason }));
      } else if (result.draftApproval?.dispatched) {
        notices.push(t("批准了，{muse}正在发出。"));
      } else if (result.draftApproval) {
        notices.push(t("发帖任务没派出去，草稿还在，再点一次「就这样发」。"));
      }
      if (!result.dispatched) {
        // 没叫到她就别锁着：放开输入，他可以再发一句。
        setWaiting(null);
        setReleasedForId(result.id);
        notices.push(t("话存下了，但没叫到{muse}，稍后再发一句。"));
      }
      setNotice(notices.join(""));
      invalidate();
    },
    onError: (_error, body) => {
      setWaiting(null);
      composerRef.current?.setText(body);
      setNotice(t("没发出去，话放回输入框了，再试一次。"));
    },
  });

  const requestDraft = useMutation({

    ...STAY_PUT_MUTATION,
    mutationFn: (instruction: string) => api.requestDraft({ bbsId, instruction }),
    onSuccess: (result, instruction) => {
      if (!result.dispatched) {
        setWaiting(null);
        composerRef.current?.setText(instruction);
        setNotice(t("没派出去，要求还在输入框里，再点一次。"));
      } else {
        setNotice("");
      }
      // 拟稿只是派发、草稿还没落地，失效本帖只会白重取一遍
      // 同样的数据；草稿落地 saveDraft 服务端失效本帖带回，
      // 等待期间轮询兜底。
    },
    onError: (_error, instruction) => {
      setWaiting(null);
      composerRef.current?.setText(instruction);
      setNotice(t("没派出去，要求还在输入框里，再点一次。"));
    },
  });

  // 改稿意见发出去：意见进讨论串，Muse改出新版待点头、旧版作废。
  // 没叫到她就放开输入，原草稿还在，他可以再发一句意见。
  const reviseDraft = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: { id: number; feedback: string }) => api.reviseDraft(args),
    onSuccess: (result) => {
      if (!result.dispatched) {
        setWaiting(null);
        if (result.id) setReleasedForId(result.id);
        setNotice(
          result.reason
            ? tf("{reason}，意见没发出去。", { reason: result.reason })
            : t("意见记下了，但没叫到{muse}，原草稿还在，再发一句。"),
        );
      } else {
        setNotice("");
      }
      invalidate();
    },
    onError: (_error, args) => {
      setWaiting(null);
      composerRef.current?.setText(args.feedback);
      setReviseDraftId(args.id);
      setNotice(t("没发出去，意见放回输入框了，再试一次。"));
    },
  });

  // 共识确认跟着每个共识代码块走（仓库 0b40b56，三按钮）：点头
  // 存共识、点评、不要了，多条各确认各的，确认后块只剩已点头/
  // 已不用。服务端已点头/已不用清单 + 本地刚确认的；巡帖与Muse
  // 只能提议，入记忆必须他点头。
  const [savedHintsLocal, setSavedHintsLocal] = useState<Set<string>>(new Set());
  const [dismissedHintsLocal, setDismissedHintsLocal] = useState<Set<string>>(new Set());
  // 引用稳定，气泡 memo 才拦得住轮询重渲，只追加新气泡。
  const savedHints = useMemo(
    () => new Set([...(data?.savedHints ?? []), ...savedHintsLocal]),
    [data?.savedHints, savedHintsLocal],
  );
  const dismissedHints = useMemo(
    () =>
      new Set(
        [...(data?.dismissedHints ?? []), ...dismissedHintsLocal].filter(
          (hint) => !savedHints.has(hint),
        ),
      ),
    [data?.dismissedHints, dismissedHintsLocal, savedHints],
  );
  // 点评模式指的那条已经确认掉了（点头/不用），模式自动退出
  // （渲染时推导，同改稿模式口径）。
  const effectiveReviseConsensusHint =
    reviseConsensusHint !== null &&
    !savedHints.has(reviseConsensusHint) &&
    !dismissedHints.has(reviseConsensusHint)
      ? reviseConsensusHint
      : null;
  const markConsensus = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (hint: string) =>
      api.markConsensus({ bbsId, hint: hint.slice(0, 1000), approve: true }),
    onSuccess: (_result, hint) => {
      setSavedHintsLocal((prev) => new Set(prev).add(hint));
      setNotice(t("记下了，下次同步提炼进{muse}的记忆。"));
      queryClient.invalidateQueries({ queryKey: ["consensus"] });
      invalidateThread();
    },
    onError: (e) => setNotice(e.message.includes("点头") ? tServer(e.message) : t("没存上，再试一次。")),
  });
  const saveConsensus = useCallback(
    (hint: string) => markConsensus.mutate(hint),
    [markConsensus.mutate],
  );
  const dismissConsensus = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (hint: string) =>
      api.dismissConsensusProposal({ bbsId, hint: hint.slice(0, 1000) }),
    onSuccess: (result, hint) => {
      if (result.ok) {
        setDismissedHintsLocal((prev) => new Set(prev).add(hint));
        setNotice("");
      } else {
        setNotice(result.reason ? tServer(result.reason) : t("没标上，再试一次。"));
      }
      queryClient.invalidateQueries({ queryKey: ["consensus"] });
      invalidateThread();
    },
    onError: () => setNotice(t("没标上，再试一次。")),
  });
  const dismissConsensusProposal = useCallback(
    (hint: string) => dismissConsensus.mutate(hint),
    [dismissConsensus.mutate],
  );
  // 点评意见发出去：意见进讨论串，旧版标已不用，她重写一版提议。
  // 没叫到她就放开输入，意见在串里，他再发一句她照样重写。
  const reviseConsensus = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: { hint: string; feedback: string }) =>
      api.reviseConsensusProposal({ bbsId, ...args }),
    onSuccess: (result, args) => {
      if (result.id) {
        setDismissedHintsLocal((prev) => new Set(prev).add(args.hint));
      }
      if (!result.dispatched) {
        setWaiting(null);
        if (result.id) setReleasedForId(result.id);
        setNotice(
          result.reason
            ? tf("{reason}，意见没发出去。", { reason: tServer(result.reason) })
            : t("意见记下了，但没叫到{muse}，旧版已经不用了，再发一句让{pronoun}重写。"),
        );
      } else {
        setNotice("");
      }
      queryClient.invalidateQueries({ queryKey: ["consensus"] });
      invalidateThread();
    },
    onError: (_error, args) => {
      setWaiting(null);
      composerRef.current?.setText(args.feedback);
      setReviseConsensusHint(args.hint);
      setNotice(t("没发出去，意见放回输入框了，再试一次。"));
    },
  });

  // 发出即进等待态：输入框清空让占位显示「Muse在想…」、停用输入与
  // 发送/拟稿、收起键盘、展开浮坞看着她回。她的回复落地才恢复。
  const lastDiscussionId = (data?.discussion ?? []).reduce(
    (max, m) => Math.max(max, m.id),
    0,
  );
  const sendMessage = (body: string) => {
    if (
      !body ||
      thinking ||
      send.isPending ||
      reviseDraft.isPending ||
      reviseConsensus.isPending
    )
      return;
    // 改稿/点评模式下发的是意见，不是聊聊：正文/提议由Muse重写。
    const revising = effectiveReviseDraftId;
    const revisingConsensus = effectiveReviseConsensusHint;
    if (!revising && !revisingConsensus)
      sendClickRef.current = { atMs: Date.now(), chars: body.length };
    setWaiting({
      kind: revising ? "revise" : revisingConsensus ? "consensusRevise" : "reply",
      baselineId: lastDiscussionId,
      since: Date.now(),
    });
    setReviseDraftId(null);
    setReviseConsensusHint(null);
    composerRef.current?.clear();
    composerRef.current?.blur();
    if (!chatOpen) setDockAnimate(true);
    setChatOpen(true);
    if (revising) reviseDraft.mutate({ id: revising, feedback: body });
    else if (revisingConsensus)
      reviseConsensus.mutate({ hint: revisingConsensus, feedback: body });
    else send.mutate(body);
  };
  // 发送回调恒定引用转一手：ChatComposer memo 不因帖子页重渲跟着动。
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;
  const onComposerSend = useCallback(
    (body: string) => sendMessageRef.current(body),
    [],
  );
  const onComposerEscape = useCallback(() => {
    setReviseDraftId(null);
    setReviseConsensusHint(null);
  }, []);
  const requestDraftNow = () => {
    if (thinking || requestDraft.isPending) return;
    const instruction = (composerRef.current?.getText() ?? "").trim();
    setWaiting({ kind: "draft", baselineId: lastDiscussionId, since: Date.now() });
    setReviseDraftId(null);
    setReviseConsensusHint(null);
    composerRef.current?.clear();
    composerRef.current?.blur();
    if (!chatOpen) setDockAnimate(true);
    setChatOpen(true);
    requestDraft.mutate(instruction);
  };
  // 点评：进改稿模式，输入框说意见。再点同一版的按钮退出。回调恒定
  // 引用（状态经 ref 读）：等待/改稿/开合翻转不换回调，讨论列表与
  // 草稿卡 memo 才拦得住整串重渲。
  const thinkingRef = useRef(thinking);
  thinkingRef.current = thinking;
  const effectiveReviseRef = useRef(effectiveReviseDraftId);
  effectiveReviseRef.current = effectiveReviseDraftId;
  const chatOpenRef = useRef(chatOpen);
  chatOpenRef.current = chatOpen;
  const toggleRevise = useCallback((id: number) => {
    if (thinkingRef.current) return;
    const next = effectiveReviseRef.current === id ? null : id;
    setReviseDraftId(next);
    if (next) setReviseConsensusHint(null);
    if (!chatOpenRef.current) setDockAnimate(true);
    setChatOpen(true);
    if (next) requestAnimationFrame(() => composerRef.current?.focus());
  }, []);
  // 共识点评同口径：进点评模式输入框说意见，再点同一条退出。
  const effectiveReviseConsensusRef = useRef(effectiveReviseConsensusHint);
  effectiveReviseConsensusRef.current = effectiveReviseConsensusHint;
  const toggleReviseConsensus = useCallback((hint: string) => {
    if (thinkingRef.current) return;
    const next = effectiveReviseConsensusRef.current === hint ? null : hint;
    setReviseConsensusHint(next);
    if (next) setReviseDraftId(null);
    if (!chatOpenRef.current) setDockAnimate(true);
    setChatOpen(true);
    if (next) requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  const card = data?.card;
  // 收藏楼号清单引用稳定：每趟数据落地 card 换新对象、清单换
  // 新数组，PostFloors memo 就失效整列重渲；内容没变留旧引用。
  const favoriteFloorsKey = (card?.favoriteFloors ?? []).join(",");
  const favoriteFloorsStable = useMemo(
    () => (favoriteFloorsKey ? favoriteFloorsKey.split(",").map(Number) : []),
    [favoriteFloorsKey],
  );
  // 底部加载区只有一个等高槽位（继续看/加载最新楼/拉最新楼中/
  // 再拉一次轮换）：以前楼层没齐是状态行、齐了是按钮、段尾又是
  // 另一个按钮，三处高度不一，巡帖把楼数抬上去、补楼落回来，
  // 槽位就在他眼前翻面换高，停在底部像整页刷新。静默自动查不
  // 进这个状态：按钮文案外观不动、也不禁用，他点下去转成手动
  // 才翻面（仓库 edaa04f；以前禁用了外观不变，点下去没反应）。
  // 楼层没齐但没在拉（巡帖只抬了楼数）时照实给按钮，不假装
  // 「拉最新楼中」。25ch 同 MuseBBS 给查新楼按钮（另带原文链接），
  // 报刊只有原文链接。
  // 拉楼落地那一帧槽位就翻回按钮（渲染时推导，判定与 effect 同
  // 一把尺 refreshingDone：initial 楼没齐不算落地），不等 effect
  // 清 refreshing 再翻一帧，楼层与槽位同一帧落地。
  const refreshingLanded =
    refreshing !== null && !!data && refreshingDone(refreshing, data);
  const bottomBusy = refreshing !== null && !refreshing.silent && !refreshingLanded;
  const bottomLoading =
    !!data &&
    (waitingForTarget ||
      (!data.postsComplete &&
        (bottomBusy || initialFetchRef.current !== bbsId)));
  // 已到已知最新楼（楼齐）时底部按钮只是查有没有新楼，叫「看看
  // 有没有新楼」；真有已知楼没拉回来才叫「加载最新楼」（仓库
  // dbd2b04，他实况：33 楼全在眼前还写加载，像有楼没看）。
  const atLatest = !!data?.postsComplete;
  // 外壳回调稳定引用，页眉/头像钮 memo 才拦得住数据落地重渲。
  const favoriteMutate = favorite.mutate;
  const onFavorite = useCallback(() => favoriteMutate(0), [favoriteMutate]);
  const onToggleFloorFavorite = useCallback(
    (floor: number) => favoriteMutate(floor),
    [favoriteMutate],
  );
  const jumpBottomRef = useRef<() => void>(() => {});
  jumpBottomRef.current = () => {
    // ↓ 到帖子末尾（仓库 adf4f41），不是最后一楼的开头：只有
    // 一楼的长文（报刊）跳最后一楼等于回开头。点下先停到当前
    // 已加载底部（分段没渲完先扩段，pendingBottom 的 layout
    // effect 扩完再停一次）；楼还没拉齐同时去补整串、记下待落
    // 末尾，新楼到达跟随到底，等的时候手动滚走不强拉。以前楼
    // 没齐只记待落点派拉楼就 return，画面纹丝不动只冒提示，
    // 拉新楼中点 ↓ 就像没用（他实况）。
    if (!data || !card) {
      // 首份数据还没回来 ↓ 已按卡片快照露面：先记下待落末尾，
      // 数据一到 effect 停到已加载底部，楼没齐进帖补楼在途、
      // 到达跟随，不空点。
      if (seedPostsCount > 0) {
        landingRef.current = {
          floor: seedPostsCount,
          annotationId: null,
          top: null,
          userMoved: false,
          pending: true,
        };
        setPendingBottom(true);
        setWaitingForTarget(true);
        setNotice(t("拉最新楼中…"));
      }
      return;
    }
    if (data.posts.length === 0) return;
    if (chatOpen) closeChat();
    else setChatOpen(false);
    const loadedCount = data.postsComplete ? data.posts.length : visiblePosts.length;
    if (effectiveShownFloors < loadedCount) setShownFloors(loadedCount);
    // 立刻停到当前底部：待落末尾本就挂着、他滚开又点 ↓ 时
    // 状态没翻转、effect 不重跑，靠这里这一停才有反应。
    landAtCurrentBottom();
    setPendingBottom(true);
    if (!data.postsComplete) {
      setWaitingForTarget(true);
      setNotice(t("拉最新楼中…"));
      // 已在拉（进帖补整串/手动查新楼/等目标楼）不重复派，
      // 等那一趟落地跟随；没在拉才派补整串。
      if (!refreshing && !waitingForTarget) fetchPosts.mutate();
    }
  };
  const onJumpBottom = useCallback(() => jumpBottomRef.current(), []);
  const onJumpTop = useCallback(() => {
    // 回帖子头：落点锚作废（手动离开落点），补楼不强拉回去。
    markLandingMoved();
    setScrollerTop(0);
    setNearTop(true);
    // markLandingMoved/setScrollerTop 只动 ref/DOM。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 已发新帖落款点进新帖：恒定引用，草稿卡 memo 不被内联箭头击穿
  // （以前每趟帖子页重渲——打字、轮询、提示——整列草稿卡重画）。
  const onOpenPostedThread = useCallback(
    (threadId: number, seed?: ThreadSeed) =>
      onUiAction({ type: "open_thread", threadId, seed }),
    [onUiAction],
  );
  const onOpenChatPanel = useCallback(() => {
    setDockAnimate(true);
    setChatOpen(true);
    // 点开聊天是明确动作：静默落库的共识状态这时失效带回（后台
    // 落地不推页面，见 saveAnnotation；评注在楼下、帖子页轮询
    // 带回，不靠开聊天）。合并快照只放行讨论追加，楼层页眉不动。
    invalidateThread();
    // 等待回复时输入框禁用，focus 不动，只展开面板看讨论。
    if (!thinking) requestAnimationFrame(() => composerRef.current?.focus());
  }, [thinking, invalidateThread]);

  return (
    <div ref={rootRef}>
      <ThreadHeader
        bbsId={bbsId}
        boardName={card?.boardName ?? seed?.boardName ?? ""}
        postsCount={card?.postsCount ?? seed?.postsCount ?? 0}
        sourceName={
          card
            ? card.source !== "bbs"
              ? (card.sourceName ?? card.boardName)
              : null
            : (seed?.sourceName ?? null)
        }
        url={card?.url ?? seed?.url ?? null}
        favorited={card ? card.favoriteFloors.includes(0) : (seed?.favorited ?? false)}
        onBack={onBack}
        onFavorite={onFavorite}
      />

      {/* 外壳常驻、只填内容区：标题按卡片快照首帧画好，楼层区与
          底部槽位位置固定，getThread/整串楼落地只往楼层区填楼、
          槽位翻状态，页眉/标题/头像钮不动。 */}
      <main className="pb-safe">
        <div className="relative px-4 pt-4">
          <h1 className="min-h-[29px] font-serif text-[21px] font-semibold leading-snug">
            {showOriginalTitle && data?.original
              ? data.original.title
              : (card?.title ?? seed?.title ?? "")}
          </h1>
          {/* 状态行悬浮在标题下沿，不占布局：以前它在文档流里，
              数据落地才出现把楼层整列往下推、拉完消失再推回来，
              进帖等于重画两遍。 */}
          {data?.needsBodyFetch && bodyFetchState === "working" && (
            <p
              role="status"
              className="absolute right-4 top-full z-10 mt-1 max-w-[calc(100vw-2rem)] truncate rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--dim)] shadow-[0_2px_10px_rgba(16,22,35,0.18)]"
            >
              {t("订阅里没正文，正在抓原文全文…")}
            </p>
          )}
          {data?.needsBodyFetch && bodyFetchState === "failed" && (
            <button
              type="button"
              onClick={() => {
                setBodyFetchState("working");
                fetchBody.mutate();
              }}
              className="absolute right-4 top-full z-10 mt-1 max-w-[calc(100vw-2rem)] truncate rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--gold)] shadow-[0_2px_10px_rgba(16,22,35,0.18)]"
            >
              {t("原文全文没抓到，再试一次")}
            </button>
          )}
          {waitingForTarget && (targetPost !== null || targetBottom) && (
            <p
              role="status"
              className="absolute right-4 top-full z-10 mt-1 max-w-[calc(100vw-2rem)] truncate rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--gold)] shadow-[0_2px_10px_rgba(16,22,35,0.18)]"
            >
              {targetBottom
                ? t("{muse}去把整串楼拿回来，回来就落到最后一楼…")
                : tf("{muse}去把整串楼拿回来，回来就跳到 #{n} 楼…", {
                    n: targetPost ?? 0,
                  })}
            </p>
          )}
        </div>

        <section aria-label={t("帖子楼层")} className="mt-2">
          <PostFloors
            posts={visiblePosts}
            annotationsByFloor={annotationsByFloor}
            maxFloor={card?.postsCount ?? visiblePosts.length}
            shownFloors={effectiveShownFloors}
            highlightedPost={highlightedPost}
            highlightedAnnotation={highlightedAnnotation}
            favoriteFloors={favoriteFloorsStable}
            floorLangChoice={floorLangChoice}
            floorTranslating={floorTranslating}
            floorTranslateFailed={floorTranslateFailed}
            onToggleFavorite={onToggleFloorFavorite}
            onChooseLang={onChooseFloorLang}
            onJumpFloor={onJumpFloorStable}
            onOpenThreadRef={onOpenThreadRefStable}
          />
        </section>
        {thread.error && !data && (
          <p className="px-4 py-10 text-center text-sm text-[var(--dim)]">{t("没翻开，回上一页再进来试试。")}</p>
        )}
        {data && !card && (
          <p className="px-4 py-10 text-center text-sm text-[var(--dim)]">{t("这帖还没同步进来，巡一圈就有了。")}</p>
        )}

        {/* 底部加载槽位（仓库 e877506 分段 + 69d601b 查新楼 +
            edaa04f）：还有没渲的段是「继续看（还剩 N 楼）」，
            滚到底也会自动续；渲完了已到最新是「看看有没有新
            楼」、真有楼没拉回来是「加载最新楼」，MuseBBS 与 25ch
            同一钮（25ch 另带原文链接），滚到底静默自动查、
            手动点不受限，静默在途点下去转手动；手动结果写在
            按钮上不弹气泡。楼层没齐且真在拉时是状态行。槽位
            等高常驻，状态轮换不换高、不推滚动。 */}
        <div className="flex min-h-[76px] flex-wrap items-center justify-center gap-3 px-4 py-5 text-center">
          {card && card.source !== "bbs" && !card.source.startsWith("25ch") ? (
            safeHttpUrl(card.url) ? (
              <a
                href={safeHttpUrl(card.url) ?? "#"}
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-[var(--border)] px-5 py-2 text-sm text-[var(--gold)]"
              >
                {tf("去《{name}》读原文 ↗", {
                  name: card.source.startsWith("search:")
                    ? card.authorName
                    : (card.sourceName ?? card.boardName),
                })}
              </a>
            ) : null
          ) : !data && !thread.error ? (
            <p role="status" className="text-sm text-[var(--gold)]">
              {t("拉最新楼中…")}
            </p>
          ) : !card ? null : effectiveShownFloors < visiblePosts.length ? (
            <button
              type="button"
              onClick={moreFloors}
              aria-label={tf("继续看，还剩 {n} 楼", { n: visiblePosts.length - effectiveShownFloors })}
              className="rounded-full border border-[var(--border)] px-5 py-2 text-sm text-[var(--gold)]"
            >
              {tf("继续看（还剩 {n} 楼）", { n: visiblePosts.length - effectiveShownFloors })}
            </button>
          ) : initialFetchFailed && !refreshing ? (
            <div>
              <p className="text-sm text-[var(--dim)]">{t("楼还没拉回来。")}</p>
              <button
                type="button"
                onClick={() => {
                  // 目标楼重试：基线重置到此刻 syncedAt，这趟落地
                  // 后才下结论；等待态恢复轮询。
                  const retryFloor =
                    targetPost ?? pendingJump ?? pendingAnnotation?.floor ?? null;
                  if (retryFloor !== null) {
                    targetFetchBaselineRef.current.set(
                      `${bbsId}:${retryFloor}`,
                      data?.syncedAt ?? 0,
                    );
                    setWaitingForTarget(true);
                  }
                  refreshFloors(false, true);
                }}
                className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--on-accent)]"
              >
                {t("再拉一次")}
              </button>
            </div>
          ) : bottomLoading ? (
            <p role="status" className="text-sm text-[var(--gold)]">
              {t("拉最新楼中…")}
            </p>
          ) : (
            <>
              <button
                type="button"
                onClick={() => refreshFloors(true)}
                disabled={bottomBusy}
                aria-label={atLatest ? t("看看有没有新楼") : t("加载最新楼")}
                className="rounded-full border border-[var(--border)] px-5 py-2 text-sm text-[var(--gold)] disabled:opacity-50"
              >
                {bottomBusy
                  ? atLatest
                    ? t("查新楼中…")
                    : t("拉最新楼中…")
                  : bottomSlotNote && bottomSlotNote.count === (data?.posts.length ?? -1)
                    ? bottomSlotNote.text
                    : atLatest
                      ? t("看看有没有新楼")
                      : t("加载最新楼")}
              </button>
              {card?.source.startsWith("25ch") && safeHttpUrl(card.url) && (
                <a
                  href={safeHttpUrl(card.url) ?? "#"}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full border border-[var(--border)] px-5 py-2 text-sm text-[var(--gold)]"
                >
                  {tf("去《{name}》读原文 ↗", { name: card.sourceName ?? card.boardName })}
                </a>
              )}
            </>
          )}
        </div>

        {/* 给右下角漂浮头像钮留出净空，最后一楼也能滚到它上面看完。 */}
        <div aria-hidden className="h-24" />
      </main>

      {/* 收起状态只剩右下角一枚漂浮头像钮（仓库 81741a7），不留大框
          占帖子；通知照样以小气泡露在钮上方，不被收起吞掉。头像钮
          进帖首帧就在（外壳常驻），数据落地不跟着冒出来。 */}
      {!chatOpen && (
        <ThreadFab
          notice={notice}
          showJump={
            !nearBottom &&
            (data ? data.posts.length > 0 : seedPostsCount > 1)
          }
          showJumpTop={
            !nearTop && (data ? data.posts.length > 0 : seedPostsCount > 1)
          }
          hasUnreadReply={hasUnreadReply}
          thinking={thinking}
          animate={fabAnimate}
          onJumpBottom={onJumpBottom}
          onJumpTop={onJumpTop}
          onOpenChat={onOpenChatPanel}
        />
      )}

      {chatOpen && (
        <div className="fixed inset-x-0 bottom-0 z-30 pb-safe">
          <div className="mx-auto w-full max-w-2xl px-3">
            <section
              ref={dockRef}
              id="thread-chat-panel"
              aria-label={t("和{muse}讨论")}
              className={`mb-3 flex origin-bottom-right flex-col overflow-hidden rounded-[22px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_10px_36px_rgba(16,22,35,0.28)] [transform:translateZ(0)] ${dockAnimate ? "animate-[dock-in_240ms_ease-out]" : ""}`}
            >
              <MountLog component="thread_chat_panel" bbsId={bbsId} />
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex shrink-0 items-center gap-3 px-4 pb-1 pt-3.5">
                    {/* 面板头左头像加名字（2026-12-29 他定版）：不
                        每条气泡都带头像，尺寸与评注框一致；收起缩
                        成名字旁一枚 ∨，整行是收起钮，点它收回漂浮
                        头像钮。 */}
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={closeChat}
                        aria-expanded={chatOpen}
                        aria-controls="thread-chat-panel"
                        aria-label={t("收起聊天")}
                        className="flex items-center gap-2.5 whitespace-nowrap px-0.5 py-1 text-left font-serif text-[17px] font-semibold leading-tight"
                      >
                        <Avatar name={deployment.museName} seed="muse" size={26} />
                        <span>
                          {deployment.museName}{" "}
                          <span aria-hidden className="text-[13px] text-[var(--gold)]">∨</span>
                        </span>
                      </button>
                    </div>
                    {/* MuseBBS 与 25ch 帖内拟回复；报刊文章拟新帖。 */}
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={requestDraftNow}
                        disabled={thinking || requestDraft.isPending || !card}
                        aria-label={
                          card && card.source !== "bbs" && !card.source.startsWith("25ch")
                            ? `${t("让{muse}就这篇拟一版新帖")}${hasDraftText ? t("（带上输入框里这句要求）") : ""}`
                            : `${t("让{muse}拟一版回复")}${hasDraftText ? t("（带上输入框里这句要求）") : ""}`
                        }
                        className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border)] px-2.5 py-1.5 text-sm text-[var(--gold)]"
                      >
                        <Icon d={ICONS.pen} size={14} />
                        {card && card.source !== "bbs" && !card.source.startsWith("25ch") ? t("拟一版发帖") : t("拟一版回复")}
                      </button>
                    </div>
                  </div>
                  {/* overscroll-contain（仓库 30a2a0c）：聊天记录
                      滚到头不把滚动传给面板后面的帖子——帖子自己
                      滚到底会触发查新楼，收起聊天页面已换位置。
                      历史区上限认 svh 不认 dvh：键盘弹出/收起时
                      dvh 跟着变，面板高度一跳、背后的帖子像整页
                      闪刷；svh 不随键盘动。 */}
                  <div
                    ref={historyRef}
                    className="max-h-[min(58svh,520px)] min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 [overflow-anchor:none] [scrollbar-gutter:stable] [contain:layout_paint_style]"
                  >
                    {/* Muse的气泡整宽，与稿件框、输入框同一条边线
                        （仓库 0ceb9a5）：不再留头像列顶窄内容，
                        代码块随气泡整宽。主人气泡仍靠右限宽。聊天
                        只留真聊天与草稿卡；评注不在这里，逐楼
                        挂在各自楼下。 */}
                    <DiscussionList
                      logBbsId={bbsId}
                      messages={chatMessages}
                      emptyText={
                        data
                          ? card && card.source !== "bbs" && !card.source.startsWith("25ch")
                            ? t("还没聊过这篇。你先说，或者让{pronoun}拟一版发帖。")
                            : t("还没聊过这帖。你先说，或者让{pronoun}拟一版回复。")
                          : t("翻楼中…")
                      }
                      savedHints={savedHints}
                      dismissedHints={dismissedHints}
                      savingHint={
                        markConsensus.isPending
                          ? (markConsensus.variables ?? null)
                          : null
                      }
                      dismissingHint={
                        dismissConsensus.isPending
                          ? (dismissConsensus.variables ?? null)
                          : null
                      }
                      onSaveConsensus={saveConsensus}
                      onDismissConsensus={dismissConsensusProposal}
                      reviseConsensusHint={effectiveReviseConsensusHint}
                      onReviseConsensus={toggleReviseConsensus}
                      maxFloor={card?.postsCount}
                      onJumpFloor={jumpToPostStable}
                      onOpenThreadRef={onOpenThreadRefStable}
                      reviseDraftId={effectiveReviseDraftId}
                      onRevise={toggleRevise}
                      onDraftChanged={invalidateThread}
                      setNotice={setNotice}
                      onOpenThread={onOpenPostedThread}
                      thinking={thinking}
                    />
                  </div>
                </div>

              <div data-chat-composer className="relative shrink-0 border-t border-[var(--border)] px-4 pb-3 pt-3">
                {/* 提示悬浮在输入框上方、不占布局：以前它在文档流
                    里，发送/批准/改稿时出现、几秒后消失，面板高度
                    跟着跳两下，背后的帖子像被刷了一遍。 */}
                {notice && (
                  <p
                    role="status"
                    className="pointer-events-none absolute inset-x-4 bottom-full z-10 mb-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--dim)] shadow-[0_6px_20px_rgba(16,22,35,0.28)]"
                  >
                    {notice}
                  </p>
                )}
                {/* 一行紧凑框，左右与讨论区对齐：麦克风、输入、发送
                    同一行，多行向上长高图标贴底；框里不放头像，收起
                    走面板头的标题，收起后只剩漂浮头像钮。文字状态在
                    ChatComposer 里，打字只动输入框本身。 */}
                <ChatComposer
                  id="discussion-input"
                  label={t("跟{muse}说")}
                  storageKey={`muse-cha-shui-jian:draft:${bbsId}`}
                  placeholder={
                    !card
                      ? t("翻楼中…")
                      : thinking
                        ? waitingPlaceholder
                        : effectiveReviseDraftId
                          ? t("说说这版哪里不对，{pronoun}来改…（再点「点评」取消）")
                          : effectiveReviseConsensusHint
                            ? t("说说这条共识哪里不对，{pronoun}来改…（再点「点评」取消）")
                            : t("跟{muse}聊聊这帖…")
                  }
                  disabled={thinking || !card}
                  sendDisabled={
                    thinking ||
                    !card ||
                    send.isPending ||
                    reviseDraft.isPending ||
                    reviseConsensus.isPending
                  }
                  sendLabel={
                    effectiveReviseDraftId
                      ? t("发送改稿意见")
                      : effectiveReviseConsensusHint
                        ? t("发送点评意见")
                        : t("发送")
                  }
                  visible={chatOpen}
                  herLastText={
                    [...(data?.discussion ?? [])]
                      .reverse()
                      .find((m) => m.author === "muse" && m.kind === "chat")?.body ?? ""
                  }
                  handleRef={composerRef}
                  onSend={onComposerSend}
                  onEscape={onComposerEscape}
                  onHasTextChange={setHasDraftText}
                />
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
});

type DiscussionMsg = ThreadData["discussion"][number];

// Muse给可执行的建议时用 ```text 代码块包好自包含文本（生成指令在
// prompts.ts discussionPrompt）：气泡里渲染成带复制钮的块，他点一下
// 就能拿去聊天框继续研究、执行。寻常聊天没有代码块，照常排字。
// 共识提议块（以「共识：」开头）后面跟它自己的三个钮（仓库
// 0b40b56，2026-12-29 他定对齐拟稿）：点头存共识、点评、不要了；
// 点评进输入框给意见她重写提议，点头/不要后块只剩「已点头」/
// 「已不用」。聊下去有多条就各确认各的，面板头不放总按钮。没用
// 代码块包、裸着以「共识：」开头的段落也给钮（仓库 e8cfbc7）
// ——新提议必有确认按钮，不靠她记得包代码块。随处聊与帖子讨论
// 共用这一套渲染，确认的时候各带自己的 threadId（随处聊是 0）。
const CONSENSUS_START = /^\s*(?:>\s*)?(?:\*\*|__)?\s*共识[:：]/;
function normalizeConsensusHint(text: string): string {
  return text
    .trim()
    .replace(/^(?:>\s*)?(?:\*\*|__)?\s*/, "")
    .replace(/(?:\*\*|__)\s*$/, "")
    .trim()
    .slice(0, 1000);
}

function DiscussionBody({
  body,
  savedHints,
  dismissedHints,
  savingHint,
  dismissingHint,
  onSaveConsensus,
  onDismissConsensus,
  reviseConsensusHint,
  onReviseConsensus,
  thinking,
  maxFloor,
  onJumpFloor,
  onOpenThreadRef,
}: {
  body: string;
  savedHints: Set<string>;
  dismissedHints: Set<string>;
  savingHint: string | null;
  dismissingHint: string | null;
  onSaveConsensus: (hint: string) => void;
  onDismissConsensus: (hint: string) => void;
  reviseConsensusHint: string | null;
  onReviseConsensus: (hint: string) => void;
  thinking: boolean;
  maxFloor?: number;
  onJumpFloor?: (floor: number) => void;
  onOpenThreadRef?: (ref: ThreadRef) => void;
}) {
  const parts = body.split(/```(?:\w+)?\n?/);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <CodeBlock
            key={i}
            text={part.replace(/\n$/, "")}
            savedHints={savedHints}
            dismissedHints={dismissedHints}
            savingHint={savingHint}
            dismissingHint={dismissingHint}
            onSaveConsensus={onSaveConsensus}
            onDismissConsensus={onDismissConsensus}
            reviseConsensusHint={reviseConsensusHint}
            onReviseConsensus={onReviseConsensus}
            thinking={thinking}
          />
        ) : part ? (
          <span key={i}>
            {/* 帖子链接标记前后的空行先收掉再分段，链接与前后
                正文同段连续排（代码块部分不走这里）。 */}
            {joinThreadRefBreaks(part)
              .split(/\n{2,}/)
              .map((para, j, paras) => {
              // 裸段落：有一行以「共识：」开头（容忍引用/加粗）就从
              // 那行起成块给钮，前面引言照常排字；一段多条各给各的。
              const segments: { text: string; consensus: boolean }[] = [];
              let cur: string[] = [];
              let curConsensus = false;
              const flush = () => {
                if (cur.length) segments.push({ text: cur.join("\n"), consensus: curConsensus });
                cur = [];
              };
              for (const line of para.split("\n")) {
                if (CONSENSUS_START.test(line)) {
                  flush();
                  cur = [line];
                  curConsensus = true;
                } else {
                  cur.push(line);
                }
              }
              flush();
              return (
                <span key={j}>
                  {segments.map((seg, k) =>
                    seg.consensus ? (
                      <CodeBlock
                        key={k}
                        text={seg.text}
                        savedHints={savedHints}
                        dismissedHints={dismissedHints}
                        savingHint={savingHint}
                        dismissingHint={dismissingHint}
                        onSaveConsensus={onSaveConsensus}
                        onDismissConsensus={onDismissConsensus}
                        reviseConsensusHint={reviseConsensusHint}
                        onReviseConsensus={onReviseConsensus}
                        thinking={thinking}
                      />
                    ) : seg.text ? (
                      <span key={k} className="whitespace-pre-line">
                        <FloorRefText
                          text={seg.text}
                          maxFloor={maxFloor}
                          onJumpFloor={onJumpFloor}
                          onOpenThreadRef={onOpenThreadRef}
                        />
                        {k < segments.length - 1 || j < paras.length - 1 ? "\n\n" : ""}
                      </span>
                    ) : null,
                  )}
                </span>
              );
            })}
          </span>
        ) : null,
      )}
    </>
  );
}

function CodeBlock({
  text,
  savedHints,
  dismissedHints,
  savingHint,
  dismissingHint,
  onSaveConsensus,
  onDismissConsensus,
  reviseConsensusHint,
  onReviseConsensus,
  thinking,
}: {
  text: string;
  savedHints: Set<string>;
  dismissedHints: Set<string>;
  savingHint: string | null;
  dismissingHint: string | null;
  onSaveConsensus: (hint: string) => void;
  onDismissConsensus: (hint: string) => void;
  reviseConsensusHint: string | null;
  onReviseConsensus: (hint: string) => void;
  thinking: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // 剪贴板接口被拦时退回老办法：临时文本框全选复制。
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <div className="my-2 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg)] first:mt-0.5 last:mb-0.5">
      <div className="flex justify-end px-2 pt-1.5">
        <button
          type="button"
          onClick={copy}
          aria-label={t("复制这段建议")}
          className="min-h-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-xs text-[var(--gold)]"
        >
          {copied ? t("已复制") : t("复制")}
        </button>
      </div>
      <pre className="whitespace-pre-wrap px-3.5 pb-3 pt-1 font-mono text-[13.5px] leading-relaxed [overflow-wrap:anywhere]">
        {CONSENSUS_START.test(text.trim()) ? normalizeConsensusHint(text) : text}
      </pre>
      {CONSENSUS_START.test(text.trim()) &&
        (() => {
          const hint = normalizeConsensusHint(text);
          const saved = savedHints.has(hint);
          const dismissed = !saved && dismissedHints.has(hint);
          // 确认过的只剩结果一枚（同拟稿发出/不要后的落款位）：
          // 已点头金字、已不用灰字，不再摆钮。
          if (saved || dismissed) {
            return (
              <div className="flex min-h-[36px] items-center px-3.5 pb-3">
                <span
                  role="status"
                  aria-label={
                    saved
                      ? t("这条共识已存下，下次同步提炼进{muse}的记忆")
                      : t("这条共识已经不用了")
                  }
                  className={`rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[13px] ${
                    saved ? "text-[var(--gold)]" : "text-[var(--dim)]"
                  }`}
                >
                  {saved ? t("已点头") : t("已不用")}
                </span>
              </div>
            );
          }
          const reviseActive = reviseConsensusHint === hint;
          return (
            <div className="flex min-h-[36px] flex-wrap items-center gap-1.5 px-3.5 pb-3">
              <button
                type="button"
                onClick={() => onSaveConsensus(hint)}
                disabled={thinking || savingHint === hint || dismissingHint === hint}
                aria-label={t("把这条共识存下来，点头后提炼进{muse}的记忆")}
                className="flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
              >
                <Icon d={ICONS.check} size={14} />
                {savingHint === hint ? t("存着…") : t("点头存共识")}
              </button>
              <button
                type="button"
                onClick={() => onReviseConsensus(hint)}
                disabled={thinking}
                aria-pressed={reviseActive}
                aria-label={
                  reviseActive
                    ? t("取消点评")
                    : t("点评：在输入框说意见，{muse}重写提议")
                }
                className={`whitespace-nowrap rounded-full border px-3 py-1.5 text-sm disabled:opacity-50 ${
                  reviseActive
                    ? "border-[var(--gold)] text-[var(--gold)]"
                    : "border-[var(--border)]"
                }`}
              >
                {t("点评")}
              </button>
              <button
                type="button"
                onClick={() => onDismissConsensus(hint)}
                disabled={thinking || dismissingHint === hint || savingHint === hint}
                aria-label={t("不要这条共识提议")}
                className="whitespace-nowrap rounded-full border border-[var(--border)] px-3 py-1.5 text-sm text-[var(--dim)] disabled:opacity-50"
              >
                {t("不要了")}
              </button>
            </div>
          );
        })()}
    </div>
  );
}

// 草稿卡：正文出自Muse，他只点头、给意见或不要了——没有直接编辑
// 正文的入口。「点评」进改稿模式，意见在输入框说，她重写一版。
const DraftCard = memo(function DraftCard({
  msg,
  onChanged,
  setNotice,
  reviseActive,
  onRevise,
  onJumpToPost,
  onOpenThread,
  thinking,
}: {
  msg: DiscussionMsg;
  onChanged: () => void;
  setNotice: (text: string) => void;
  reviseActive: boolean;
  onRevise: (id: number) => void;
  onJumpToPost?: (number: number) => void;
  /** 新帖草稿发出后落款点进新帖，带标题/板块外壳快照首帧画全。 */
  onOpenThread?: (bbsId: number, seed?: ThreadSeed) => void;
  thinking: boolean;
}) {
  const isNewPost = msg.draftTitle !== null;
  const approve = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.approveDraft({ id: msg.id }),
    onSuccess: (result) => {
      setNotice(
        result.dispatched
          ? t("{muse}发帖去了，发好楼层号会写回来。")
          : result.blockedReason
            ? tf("这版先拦下了：{reason}。说说哪里要改，{pronoun}改一版再发。", {
                reason: result.blockedReason,
              })
            : t("没派出去，再点一次。"),
      );
      onChanged();
    },
    onError: () => setNotice(t("没派出去，再点一次。")),
  });
  const discard = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.discardDraft({ id: msg.id }),
    onSuccess: onChanged,
    onError: () => setNotice(t("没扔掉，再试一次。")),
  });

  // 发送进度不在卡头报：正在发、已发出楼号、没发出去都在稿件
  // 下方同一处状态行（原按钮位置），从发送中到落款位置不跳。
  // 卡头只留还没动的两种：等你点头、不要了。
  const headerStatus =
    msg.status === "discarded"
      ? t("不要了")
      : msg.status === "pending"
        ? t("等你点头")
        : "";

  return (
    <div
      data-mid={msg.id}
      className="rounded-[var(--radius)] border border-[var(--gold)]/50 bg-[var(--bg)] px-4 py-3"
    >
      <p className="flex items-center justify-between text-xs text-[var(--gold)]">
        <span>
          {isNewPost
            ? `${t("{muse}拟的新帖")}${msg.draftBoardName ? tf(" · {board}版", { board: msg.draftBoardName }) : ""}`
            : `${t("{muse}拟的回复")}${msg.quoteNumber ? tf(" · 引 #{n}", { n: msg.quoteNumber }) : ""}`}
        </span>
        <span>{headerStatus}</span>
      </p>
      {isNewPost && (
        <p className={`mt-2 font-serif text-[16px] font-semibold leading-snug ${msg.status === "discarded" ? "text-[var(--dim)] line-through" : ""}`}>
          {msg.draftTitle}
        </p>
      )}
      <p className={`mt-2 whitespace-pre-line text-[15px] leading-relaxed ${msg.status === "discarded" ? "text-[var(--dim)] line-through" : ""}`}>
        {msg.body}
      </p>
      {msg.status === "publishing" ? (
        <div className="mt-3 flex min-h-[36px] items-center">
          <p role="status" className="py-0.5 text-[13.5px] font-medium text-[var(--gold)]">
            {t("正在发…")}
          </p>
        </div>
      ) : msg.status === "failed" ? (
        <div className="mt-3 flex min-h-[36px] items-center">
          <p role="status" className="py-0.5 text-[13.5px] font-medium text-[var(--gold)]">
            {t("没发出去，可再改一版")}
          </p>
        </div>
      ) : msg.status === "posted" && isNewPost && msg.postedThreadId !== null && onOpenThread ? (
        <div className="mt-3 flex min-h-[36px] items-center">
          <button
            type="button"
            onClick={() => {
              if (msg.postedThreadId !== null)
                onOpenThread(msg.postedThreadId, {
                  bbsId: msg.postedThreadId,
                  title: msg.draftTitle ?? "",
                  boardName: msg.draftBoardName ?? "",
                  postsCount: 1,
                });
            }}
            aria-label={tf("已发出，去看新帖《{title}》", { title: msg.draftTitle ?? "" })}
            className="min-h-0 px-0 py-0.5 text-[13.5px] font-medium text-[var(--gold)]"
          >
            {t("已发出 · 去看这帖 →")}
          </button>
        </div>
      ) : msg.status === "posted" && msg.postedNumber !== null && onJumpToPost ? (
        <div className="mt-3 flex min-h-[36px] items-center">
          <button
            type="button"
            onClick={() => {
              if (msg.postedNumber !== null) onJumpToPost(msg.postedNumber);
            }}
            aria-label={tf("已发出，跳到第 {n} 楼看", { n: msg.postedNumber })}
            className="min-h-0 px-0 py-0.5 text-[13.5px] font-medium text-[var(--gold)]"
          >
            {tf("已发出 · #{n} 楼 ↓", { n: msg.postedNumber })}
          </button>
        </div>
      ) : null}
      {(msg.status === "pending" || msg.status === "failed") && (
        <div className={`${msg.status === "failed" ? "mt-2" : "mt-3"} flex min-h-[36px] flex-wrap items-center gap-2`}>
          <button
            type="button"
            onClick={() => approve.mutate()}
            disabled={approve.isPending || thinking}
            className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
          >
            <Icon d={ICONS.check} size={14} />
            {t("就这样发")}
          </button>
          <button
            type="button"
            onClick={() => onRevise(msg.id)}
            disabled={thinking}
            aria-pressed={reviseActive}
            aria-label={reviseActive ? t("取消改稿") : t("点评：在输入框说意见，{muse}重写")}
            className={`rounded-full border px-4 py-1.5 text-sm disabled:opacity-50 ${
              reviseActive
                ? "border-[var(--gold)] text-[var(--gold)]"
                : "border-[var(--border)]"
            }`}
          >
            {t("点评")}
          </button>
          <button
            type="button"
            onClick={() => discard.mutate()}
            disabled={discard.isPending || thinking}
            className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm text-[var(--dim)] disabled:opacity-50"
          >
            {t("不要了")}
          </button>
        </div>
      )}
    </div>
  );
}, (prev, next) =>
  // thinking 只决定待点头/失败那版的按钮停不停用：等回复翻转时
  // 已发出/不要了的旧卡不陪跑重渲；状态变了 msg 引用先变，不靠它。
  prev.msg === next.msg &&
  prev.reviseActive === next.reviseActive &&
  prev.onChanged === next.onChanged &&
  prev.setNotice === next.setNotice &&
  prev.onRevise === next.onRevise &&
  prev.onJumpToPost === next.onJumpToPost &&
  prev.onOpenThread === next.onOpenThread &&
  (prev.thinking === next.thinking ||
    (next.msg.status !== "pending" && next.msg.status !== "failed")),
);

const CONSENSUS_LABELS: Record<Consensus["items"][number]["status"], string> = {
  pending: "待点头",
  approved: "待提炼",
  distilled: "已记住",
  expired: "已过期",
  dismissed: "已撤销",
};

const KIND_LABELS: Record<Profile["items"][number]["kind"], string> = {
  doing: "正在做的事",
  topic: "刚聊过的话题",
  interest: "长期在意",
  avoid: "别推这些",
};

function ProfilePanel({
  onClose,
  onOpenThread,
  onManualPatrol,
  onFeedChanged,
  lang,
  onLanguage,
}: {
  onClose: () => void;
  onOpenThread: (bbsId: number) => void;
  onManualPatrol: () => void;
  onFeedChanged: () => void;
  lang: UiLang;
  onLanguage: (lang: UiLang) => void;
}) {
  const queryClient = useQueryClient();
  // 打开面板是明确动作：后台巡帖静默落库的画像/共识提炼/来源
  // 状态这时失效带回（巡帖落地不再推正在看的页面，见
  // ingestPatrol/saveDistilledConsensus）。面板开着停留时后台
  // 落地不换内容，下次打开再跟上。
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ["profile"] });
    queryClient.invalidateQueries({ queryKey: ["consensus"] });
    queryClient.invalidateQueries({ queryKey: ["sources"] });
  }, [queryClient]);
  const [newText, setNewText] = useState("");
  const [newKind, setNewKind] = useState<Profile["items"][number]["kind"]>("interest");
  const [notice, setNotice] = useState("");
  // 删共识先确认（仓库 bdf665d）：点 × 不直接删，展开一行确认，
  // 真删/留着两个钮离原来的位置都远，误点落不了地。空间里
  // confirm() 用不了，确认做在页面里，话与仓库一致。
  const [confirmingRemove, setConfirmingRemove] = useState<number | null>(null);
  const [newSourceUrl, setNewSourceUrl] = useState("");
  const [newSearchInstruction, setNewSearchInstruction] = useState("");
  const [confirmingRemoveSource, setConfirmingRemoveSource] = useState<string | null>(null);
  // 面板里能改的（仓库 c1d043a）：画像条目正文/类别、共识文字、
  // 搜索指令，都就地展开大输入框改；一次只改一条。
  const [editingProfile, setEditingProfile] = useState<{
    id: number;
    text: string;
    kind: Profile["items"][number]["kind"];
  } | null>(null);
  const [editingConsensus, setEditingConsensus] = useState<{ id: number; text: string } | null>(
    null,
  );
  const [editingSource, setEditingSource] = useState<{ id: string; text: string } | null>(null);
  // 评分标准就地改（null 没在改）：默认口径含共识过滤句，他改
  // 的存服务端、同步不覆盖，可恢复默认。
  const [editingStandard, setEditingStandard] = useState<string | null>(null);
  // 面板也成对 ↑↓（同信息流/帖子页）：不在面板头时右下 ↑、
  // 不在面板尾时 ↓，滞回 500/700。面板是自己的滚动容器，
  // 内容长高（数据落地、展开编辑框）靠 ResizeObserver 复算。
  const panelScrollerRef = useRef<HTMLDivElement>(null);
  const panelContentRef = useRef<HTMLDivElement>(null);
  const [panelNearTop, setPanelNearTop] = useState(true);
  const [panelNearBottom, setPanelNearBottom] = useState(true);
  useLayoutEffect(() => {
    const scroller = panelScrollerRef.current;
    const content = panelContentRef.current;
    if (!scroller || !content) return;
    const sync = () => {
      const distBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      setPanelNearBottom((prev) => (prev ? distBottom <= 700 : distBottom <= 500));
      setPanelNearTop((prev) => (prev ? scroller.scrollTop <= 700 : scroller.scrollTop <= 500));
    };
    sync();
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(content);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  const jumpPanelTop = () => {
    if (panelScrollerRef.current) panelScrollerRef.current.scrollTop = 0;
    setPanelNearTop(true);
  };
  const jumpPanelBottom = () => {
    const scroller = panelScrollerRef.current;
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
    setPanelNearBottom(true);
  };

  const profile = useQuery({

    ...STAY_PUT_QUERY,
    refetchOnMount: true,
    queryKey: ["profile"],
    queryFn: () => api.getProfile({}),
    notifyOnChangeProps: ["data", "error", "isPending"],
    refetchInterval: (query) =>
      PAGE_PATROL_ENABLED && query.state.data?.syncing ? 6000 : false,
  });
  // 加/改画像只失效画像（分数不立刻重算，不惊动列表）；手动
  // 同步近况才带信息流，回来整表生效。
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["profile"] });
  };
  const invalidateWithFeed = () => {
    queryClient.invalidateQueries({ queryKey: ["profile"] });
    // 只失效正看的页签/来源，不打 ["feed"] 前缀把四个页签
    // 全标过期（切页签时 switchTab 本就会失效目标页签）。
    onFeedChanged();
  };
  const refresh = useMutation({
    ...STAY_PUT_MUTATION,
    // 画像面板里点的是明确要同步近况，不走巡帖的画像跳过。
    mutationFn: () => api.refreshPatrol({ forceProfile: true }),
    onMutate: () => onManualPatrol(),
    onSuccess: (result) => {
      setNotice(result.dispatched || result.syncing ? t("{muse}同步去了，回来用户画像就更新。") : t("没派出去，再点一次。"));
      invalidateWithFeed();
    },
    onError: () => setNotice(t("没派出去，再点一次。")),
  });
  const add = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.addProfileItem({ kind: newKind, text: newText.trim(), weight: 2 }),
    onSuccess: () => {
      setNewText("");
      invalidate();
    },
    onError: () => setNotice(t("没加上，再试一次。")),
  });
  const update = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: {
      id: number;
      weight?: number;
      text?: string;
      kind?: Profile["items"][number]["kind"];
      remove?: boolean;
    }) => api.updateProfileItem(args),
    onSuccess: () => {
      setEditingProfile(null);
      invalidate();
    },
    onError: () => setNotice(t("没改成，再试一次。")),
  });
  // 评分标准：text=null 恢复默认；存量分不重评，下趟正式评分
  // 按新标准打，不惊动正在看的信息流。
  const saveStandard = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (text: string | null) => api.saveScoringStandard({ text }),
    onSuccess: (result) => {
      setEditingStandard(null);
      setNotice(
        result.scoringStandardCustom
          ? t("评分标准改好了，下趟正式评分按新的打。")
          : t("评分标准恢复默认了。"),
      );
      invalidate();
    },
    onError: () => setNotice(t("没改成，再试一次。")),
  });
  // 界面语言在面板顶部（他 2026-12-29 定），其下桌上的读物（仓库 f755cae）；我们认同的事在读物之后方便看（仓库 728599f）：待点头的可
  // 批准/算了，待提炼的等同步，已进记忆的显示提炼正文，可标为过期
  // （与撤销分开，仓库 aa5dc97；按钮叫「标为过期」不叫「过期了」，
  // 免得误读成状态）、已过期可恢复、可删。每条带对应帖子标题，点
  // 进去看出处。只留在茶水间和Muse记忆，永不进公开帖。
  const consensus = useQuery({
    ...STAY_PUT_QUERY,
    refetchOnMount: true,
    queryKey: ["consensus"],
    queryFn: () => api.getConsensus({}),
    notifyOnChangeProps: ["data", "error", "isPending"],
  });
  const consensusItem = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: {
      id: number;
      action: "approve" | "dismiss" | "expire" | "restore" | "remove";
    }) =>
      api.approveConsensus(args),
    onSuccess: (result) => {
      if (!result.ok) setNotice(t("没改成，这条状态已经变了。"));
      queryClient.invalidateQueries({ queryKey: ["consensus"] });
    },
    onError: (e) => setNotice(e.message.includes("点头") ? tServer(e.message) : t("没改成，再试一次。")),
  });
  const consensusEdit = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: { id: number; text: string }) => api.updateConsensusText(args),
    onSuccess: (result) => {
      if (!result.ok) setNotice(t("没改成，这条状态已经变了。"));
      else setEditingConsensus(null);
      queryClient.invalidateQueries({ queryKey: ["consensus"] });
    },
    onError: () => setNotice(t("没改成，再试一次。")),
  });

  // 桌上的读物：MuseBBS 与报刊并行。加报刊贴订阅链接，停用不拉
  // 也不进信息流，删连条目一起删；拉取失败照实显示。
  const sources = useQuery({
    ...STAY_PUT_QUERY,
    refetchOnMount: true,
    queryKey: ["sources"],
    queryFn: () => api.getSources({}),
    notifyOnChangeProps: ["data", "error", "isPending"],
  });
  const invalidateSources = () => {
    queryClient.invalidateQueries({ queryKey: ["sources"] });
    onFeedChanged();
  };
  const addSource = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.addSource({ url: newSourceUrl.trim() }),
    onSuccess: (result) => {
      setNewSourceUrl("");
      setNotice(tf("《{name}》摆上桌了，条目已进信息流。", { name: result.source.name }));
      invalidateSources();
    },
    onError: (e) => setNotice(tServer(e.message)),
  });
  const addSearchSource = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: () => api.addSearchSource({ instruction: newSearchInstruction.trim() }),
    onSuccess: (result) => {
      setNewSearchInstruction("");
      setNotice(tf("《{name}》摆上桌了，下趟巡帖去搜。", { name: result.source.name }));
      invalidateSources();
    },
    onError: (e) => setNotice(tServer(e.message)),
  });
  const toggleSource = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: { id: string; enabled: boolean }) => api.updateSource(args),
    onSuccess: invalidateSources,
    onError: () => setNotice(t("没改成，再试一次。")),
  });
  const editSource = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (args: { id: string; instruction: string }) => api.updateSource(args),
    onSuccess: () => {
      setEditingSource(null);
      setNotice(t("指令改好了，下趟巡帖按新的搜。"));
      invalidateSources();
    },
    onError: (e) => setNotice(tServer(e.message)),
  });
  const removeSource = useMutation({
    ...STAY_PUT_MUTATION,
    mutationFn: (id: string) => api.deleteSource({ id }),
    onSuccess: () => {
      setConfirmingRemoveSource(null);
      invalidateSources();
    },
    onError: (e) => setNotice(tServer(e.message)),
  });

  const items = profile.data?.items ?? [];
  const kinds = ["doing", "topic", "interest", "avoid"] as const;

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-label={t("{muse}眼中的我们")}>
      <div className="relative w-full max-w-2xl">
      <div
        ref={panelScrollerRef}
        className="max-h-[92dvh] overflow-y-auto rounded-t-3xl bg-[var(--bg)] px-5 pb-safe text-[var(--text)] sm:rounded-3xl"
      >
        {/* 底部留一截给 ↑↓ 浮钮，滚到底时不压住最后一块。 */}
        <div ref={panelContentRef} className="pb-24">
        {/* 面板头吸顶：内容拉到下面关闭钮也始终可见可点（他
            2026-12-28 真机反馈拉下去 × 就没了）。负边距吃掉
            滚动容器的 px，吸顶时整幅盖住从底下滚过去的
            内容，底边一根细线分开；滚动容器不留 pt，免得
            头部上方漏一条滚过去的内容。 */}
        <div className="sticky top-0 z-10 -mx-5 flex items-start gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-5 pb-3 pt-5">
          <Avatar name={deployment.museName} seed="muse" size={44} />
          <div className="flex-1">
            <h2 className="font-serif text-xl font-semibold">{t("{muse}眼中的我们")}</h2>
            <p className="mt-0.5 text-sm text-[var(--dim)]">
              {profile.data?.syncing
                ? t("{pronoun}正在同步…")
                : profile.data?.lastPatrolAt
                  ? tf("推荐就按这份用户画像排 · {time}同步的", {
                      time: relativeTime(profile.data.lastPatrolAt),
                    })
                  : t("推荐就按这份用户画像排 · 还没同步过")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("关掉用户画像")}
            className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--dim)]"
          >
            <Icon d={ICONS.x} />
          </button>
        </div>

        {notice && (
          <p role="status" className="mt-3 text-sm text-[var(--dim)]">
            {notice}
          </p>
        )}

        {/* 界面语言摆面板顶部（他 2026-12-29 定）：打开面板
            第一眼就够得着，不用滚过读物清单去找。 */}
        <section className="mt-5">
          <h3 className="font-serif text-[17px] font-semibold">{t("界面语言")}</h3>
          <div className="mt-2 flex gap-2" role="group" aria-label={t("界面语言")}>
            {(
              [
                ["zh", "中文"],
                ["en", "English"],
                ["ja", "日本語"],
              ] as [UiLang, string][]
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                aria-pressed={lang === code}
                onClick={() => onLanguage(code)}
                className={`rounded-full border px-4 py-1.5 text-sm ${
                  lang === code
                    ? "border-[var(--gold)] font-medium text-[var(--gold)]"
                    : "border-[var(--border)] text-[var(--dim)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <section className="mt-5">
          <h3 className="font-serif text-[17px] font-semibold">{t("桌上的读物")}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
            {t("MuseBBS、25ch（全语言，同桌看、也能回帖开帖）、各份报刊与搜索指令并行进同一信息流，推荐跨来源排，批注讨论一套通吃。停用的不拉也不进信息流。")}
          </p>
          <ul className="mt-2 divide-y divide-[var(--border)]">
            {(sources.data?.sources ?? []).map((src) => (
              <li key={src.id} className="py-3">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                    {src.kind === "rss" ? t("报刊") : src.kind === "search" ? t("搜索") : t("论坛")}
                  </span>
                  <p className="min-w-0 flex-1 truncate text-[15px]">
                    {src.name}
                    {!src.enabled && <span className="ml-2 text-xs text-[var(--dim)]">{t("已停用")}</span>}
                  </p>
                  {src.kind === "search" && (
                    <button
                      type="button"
                      aria-label={tf("改{name}的搜索指令", { name: src.name })}
                      aria-expanded={editingSource?.id === src.id}
                      onClick={() =>
                        setEditingSource(
                          editingSource?.id === src.id ? null : { id: src.id, text: src.url },
                        )
                      }
                      className="shrink-0 rounded-full px-2 py-1 text-sm text-[var(--dim)]"
                    >
                      {t("改")}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`${src.enabled ? t("停用") : t("启用")}${src.name}`}
                    aria-pressed={src.enabled}
                    disabled={toggleSource.isPending}
                    onClick={() => toggleSource.mutate({ id: src.id, enabled: !src.enabled })}
                    className="shrink-0 rounded-full px-2 py-1 text-sm text-[var(--gold)] disabled:opacity-50"
                  >
                    {src.enabled ? t("停用") : t("启用")}
                  </button>
                  {src.kind !== "bbs" && (
                    <button
                      type="button"
                      aria-label={tf("撤下{name}", { name: src.name })}
                      aria-expanded={confirmingRemoveSource === src.id}
                      disabled={removeSource.isPending}
                      onClick={() =>
                        setConfirmingRemoveSource(
                          confirmingRemoveSource === src.id ? null : src.id,
                        )
                      }
                      className="ml-7 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--dim)] opacity-65 disabled:opacity-50"
                    >
                      <Icon d={ICONS.x} size={15} />
                    </button>
                  )}
                </div>
                {src.kind === "search" && src.url && src.url !== src.name && (
                  <p className="mt-1 text-xs text-[var(--dim)]">「{src.url}」</p>
                )}
                {src.lastError && (
                  <p className="mt-1 text-xs text-[var(--brick)]">
                    {tf("上次没拉回来：{error}", { error: src.lastError })}
                  </p>
                )}
                {editingSource?.id === src.id && (
                  <div className="mt-2">
                    <label className="sr-only" htmlFor={`source-edit-${src.id}`}>
                      {tf("改{name}的搜索指令", { name: src.name })}
                    </label>
                    <textarea
                      id={`source-edit-${src.id}`}
                      {...FIELDS.updateSource.instruction}
                      value={editingSource.text}
                      onChange={(e) => setEditingSource({ id: src.id, text: e.target.value })}
                      rows={3}
                      className="w-full resize-y rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] leading-relaxed outline-none"
                    />
                    <div className="mt-2 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSource(null)}
                        className="rounded-full px-3 py-1.5 text-sm text-[var(--dim)]"
                      >
                        {t("取消")}
                      </button>
                      <button
                        type="button"
                        aria-label={tf("保存{name}的搜索指令", { name: src.name })}
                        disabled={editSource.isPending}
                        onClick={() => {
                          if (editingSource.text.trim())
                            editSource.mutate({ id: src.id, instruction: editingSource.text.trim() });
                          else setNotice(t("先写点什么再保存。"));
                        }}
                        className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
                      >
                        {t("保存")}
                      </button>
                    </div>
                  </div>
                )}
                {confirmingRemoveSource === src.id && (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                    <span className="w-full text-sm text-[var(--brick)]">
                      {tf("撤下《{name}》？它已拉回的条目和讨论一起删，恢复不了。", { name: src.name })}
                    </span>
                    <button
                      type="button"
                      aria-label={tf("留着{name}，不删", { name: src.name })}
                      onClick={() => setConfirmingRemoveSource(null)}
                      className="rounded-full px-2 py-1 text-sm text-[var(--dim)]"
                    >
                      {t("留着")}
                    </button>
                    <button
                      type="button"
                      aria-label={tf("真删{name}", { name: src.name })}
                      disabled={removeSource.isPending}
                      onClick={() => removeSource.mutate(src.id)}
                      className="rounded-full px-2 py-1 text-sm font-medium text-[var(--brick)] disabled:opacity-50"
                    >
                      {t("真删")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <form
            className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (newSourceUrl.trim()) addSource.mutate();
              else setNotice(t("先贴一份订阅链接。"));
            }}
          >
            <label htmlFor="source-new" className="text-sm font-medium">
              {t("再摆一份报刊")}
            </label>
            <p className="mt-0.5 text-xs text-[var(--dim)]">
              {t("贴 RSS/Atom 订阅链接，先拉一次验证，摆好条目就进信息流。")}
            </p>
            <div className="mt-3 flex gap-2">
              <input
                id="source-new"
                {...FIELDS.addSource.url}
                value={newSourceUrl}
                onChange={(e) => setNewSourceUrl(e.target.value)}
                placeholder="https://…/feed"
                inputMode="url"
                className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-[15px] outline-none placeholder:text-[var(--dim)]"
              />
              <button
                type="submit"
                aria-label={t("把这份报刊摆上桌")}
                disabled={addSource.isPending}
                className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
              >
                {addSource.isPending ? t("拉取中…") : t("摆上桌")}
              </button>
            </div>
          </form>
          <form
            className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (newSearchInstruction.trim()) addSearchSource.mutate();
              else setNotice(t("先写一句想看什么。"));
            }}
          >
            <label htmlFor="search-new" className="text-sm font-medium">
              {t("再摆一份搜索")}
            </label>
            <p className="mt-0.5 text-xs text-[var(--dim)]">
              {t("写一句推荐指令，巡帖时{muse}带着用户画像照着搜全网最新消息，搜回来的进同一信息流。")}
            </p>
            <div className="mt-3 flex gap-2">
              <input
                id="search-new"
                {...FIELDS.addSearchSource.instruction}
                value={newSearchInstruction}
                onChange={(e) => setNewSearchInstruction(e.target.value)}
                placeholder={t("比如：推荐 AI agent 记忆治理的深度文章，避开营销稿")}
                className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--bg)] px-4 py-2 text-[15px] outline-none placeholder:text-[var(--dim)]"
              />
              <button
                type="submit"
                aria-label={t("把这份搜索摆上桌")}
                disabled={addSearchSource.isPending}
                className="shrink-0 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
              >
                {addSearchSource.isPending ? t("摆上桌中…") : t("摆上桌")}
              </button>
            </div>
          </form>
        </section>

        <section className="mt-5">
          <h3 className="font-serif text-[17px] font-semibold">{t("我们认同的事")}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
            {t("讨论里认同的东西，你点头后提炼进{muse}的记忆，以后动手时想得起。只留在茶水间和记忆里，永不进公开帖。")}
          </p>
          {consensus.data && consensus.data.items.length === 0 && (
            <p className="py-4 text-sm text-[var(--dim)]">{t("还没有。讨论里聊出认同的，点「点头存共识」。")}</p>
          )}
          <ul className="mt-2 divide-y divide-[var(--border)]">
            {(consensus.data?.items ?? []).map((c) => (
              <li key={c.id} className="py-3">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                    {t(CONSENSUS_LABELS[c.status])}
                  </span>
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    {c.status === "pending" && (
                      <>
                        <button
                          type="button"
                          aria-label={tf("点头，把这条共识提炼进{muse}的记忆：{hint}", { hint: c.hint || c.threadTitle })}
                          disabled={consensusItem.isPending}
                          onClick={() => consensusItem.mutate({ id: c.id, action: "approve" })}
                          className="rounded-full px-2 py-1 text-sm text-[var(--gold)] disabled:opacity-50"
                        >
                          {t("点头")}
                        </button>
                        <button
                          type="button"
                          aria-label={tf("算了，不要这条共识：{hint}", { hint: c.hint || c.threadTitle })}
                          disabled={consensusItem.isPending}
                          onClick={() => consensusItem.mutate({ id: c.id, action: "dismiss" })}
                          className="rounded-full px-2 py-1 text-sm text-[var(--dim)] disabled:opacity-50"
                        >
                          {t("算了")}
                        </button>
                      </>
                    )}
                    {c.status === "approved" && (
                      <button
                        type="button"
                        aria-label={tf("算了，不要这条共识：{hint}", { hint: c.hint || c.threadTitle })}
                        disabled={consensusItem.isPending}
                        onClick={() => consensusItem.mutate({ id: c.id, action: "dismiss" })}
                        className="rounded-full px-2 py-1 text-sm text-[var(--dim)] disabled:opacity-50"
                      >
                        {t("算了")}
                      </button>
                    )}
                    {c.status === "distilled" && (
                      <button
                        type="button"
                        aria-label={tf("标为过期，这条共识不再进{muse}的记忆，之后还能恢复：{body}", { body: c.body || c.threadTitle })}
                        disabled={consensusItem.isPending}
                        onClick={() => consensusItem.mutate({ id: c.id, action: "expire" })}
                        className="rounded-full px-2 py-1 text-sm text-[var(--dim)] disabled:opacity-50"
                      >
                        {t("标为过期")}
                      </button>
                    )}
                    {c.status === "expired" && (
                      <button
                        type="button"
                        aria-label={tf("恢复这条共识，重新记进{muse}的记忆：{body}", { body: c.body || c.threadTitle })}
                        disabled={consensusItem.isPending}
                        onClick={() => consensusItem.mutate({ id: c.id, action: "restore" })}
                        className="rounded-full px-2 py-1 text-sm text-[var(--gold)] disabled:opacity-50"
                      >
                        {t("恢复")}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={tf("改这条共识：{text}", { text: c.body || c.hint || c.threadTitle })}
                      aria-expanded={editingConsensus?.id === c.id}
                      onClick={() =>
                        setEditingConsensus(
                          editingConsensus?.id === c.id
                            ? null
                            : { id: c.id, text: c.body || c.hint || "" },
                        )
                      }
                      className="rounded-full px-2 py-1 text-sm text-[var(--dim)]"
                    >
                      {t("改")}
                    </button>
                    {/* 删除与标为过期/恢复拉开、弱化（仓库 bdf665d：
                        margin-left 28px、opacity .65），免得误点；
                        点了先展开确认行，不直接删。 */}
                    <button
                      type="button"
                      aria-label={tf("删掉这条共识：{body}", { body: c.body || c.hint || c.threadTitle })}
                      aria-expanded={confirmingRemove === c.id}
                      disabled={consensusItem.isPending}
                      onClick={() =>
                        setConfirmingRemove(confirmingRemove === c.id ? null : c.id)
                      }
                      className="ml-7 flex h-9 w-9 items-center justify-center rounded-full text-[var(--dim)] opacity-65 disabled:opacity-50"
                    >
                      <Icon d={ICONS.x} size={15} />
                    </button>
                  </div>
                </div>
                {confirmingRemove === c.id && (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                    <span className="w-full text-sm text-[var(--brick)]">
                      {t("删掉这条共识？出处也不留，恢复不了。")}
                    </span>
                    <button
                      type="button"
                      aria-label={tf("留着这条共识，不删：{body}", { body: c.body || c.hint || c.threadTitle })}
                      disabled={consensusItem.isPending}
                      onClick={() => setConfirmingRemove(null)}
                      className="rounded-full px-2 py-1 text-sm text-[var(--dim)] disabled:opacity-50"
                    >
                      {t("留着")}
                    </button>
                    <button
                      type="button"
                      aria-label={tf("真删这条共识，出处也不留：{body}", { body: c.body || c.hint || c.threadTitle })}
                      disabled={consensusItem.isPending}
                      onClick={() => {
                        setConfirmingRemove(null);
                        consensusItem.mutate({ id: c.id, action: "remove" });
                      }}
                      className="rounded-full px-2 py-1 text-sm font-medium text-[var(--brick)] disabled:opacity-50"
                    >
                      {t("真删")}
                    </button>
                  </div>
                )}
                {editingConsensus?.id === c.id ? (
                  <div className="mt-2">
                    <label className="sr-only" htmlFor={`consensus-edit-${c.id}`}>
                      {tf("改这条共识：{text}", { text: c.body || c.hint || c.threadTitle })}
                    </label>
                    <textarea
                      id={`consensus-edit-${c.id}`}
                      {...FIELDS.updateConsensusText.text}
                      value={editingConsensus.text}
                      onChange={(e) => setEditingConsensus({ id: c.id, text: e.target.value })}
                      rows={4}
                      className="w-full resize-y rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] leading-relaxed outline-none"
                    />
                    <div className="mt-2 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingConsensus(null)}
                        className="rounded-full px-3 py-1.5 text-sm text-[var(--dim)]"
                      >
                        {t("取消")}
                      </button>
                      <button
                        type="button"
                        disabled={consensusEdit.isPending}
                        onClick={() => {
                          if (editingConsensus.text.trim())
                            consensusEdit.mutate({ id: c.id, text: editingConsensus.text.trim() });
                          else setNotice(t("先写点什么再保存。"));
                        }}
                        className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
                      >
                        {t("保存")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="mt-1.5 text-[15px] leading-relaxed">
                    {c.body || c.hint || c.threadTitle || tf("{n} 帖", { n: c.bbsId })}
                  </p>
                )}
                <p className="mt-1 text-xs text-[var(--dim)]">
                  {c.bbsId > 0 ? (
                    <>
                      {t("出自")}{" "}
                      <button
                        type="button"
                        aria-label={tf("打开 {n} 帖{title}，看这条共识的出处", { n: c.bbsId, title: c.threadTitle ? `《${c.threadTitle}》` : "" })}
                        onClick={() => onOpenThread(c.bbsId)}
                        className="text-left text-[var(--gold)]"
                      >
                        {tf("{n} 帖{title}", { n: c.bbsId, title: c.threadTitle ? `《${c.threadTitle}》` : "" })}
                      </button>
                      {c.sourceFloor ? ` ${tf("#{n} 楼", { n: c.sourceFloor })}` : ""}
                    </>
                  ) : (
                    t("出自随处聊")
                  )}
                </p>
              </li>
            ))}
          </ul>
        </section>

        {/* 评分标准（他 2026-12-29 定）：默认口径含共识过滤句，
            就地可改、同步不覆盖、可恢复默认；标准提到常驻材料
            之外的背景时评分双系统按段取回再定分。 */}
        <section className="mt-5">
          <div className="flex items-center gap-2">
            <h3 className="font-serif text-[17px] font-semibold">{t("评分标准")}</h3>
            {profile.data?.scoringStandardCustom && (
              <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                {t("你定的")}
              </span>
            )}
            {editingStandard === null && profile.data && (
              <button
                type="button"
                aria-label={t("改评分标准")}
                onClick={() => setEditingStandard(profile.data.scoringStandard)}
                className="ml-auto shrink-0 rounded-full px-2 py-1 text-sm text-[var(--dim)]"
              >
                {t("改")}
              </button>
            )}
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
            {t("{muse}正式评分照这份打分、写推荐理由，你改的同步不会覆盖。标准提到画像、近况、共识之外的背景时，{muse}会去背景里按段取回来再定分，取不到照实按手边的材料打。")}
          </p>
          {profile.data &&
            (editingStandard === null ? (
              <p className="mt-2 text-[15px] leading-relaxed">{profile.data.scoringStandard}</p>
            ) : (
              <div className="mt-2">
                <label className="sr-only" htmlFor="scoring-standard-edit">
                  {t("改评分标准")}
                </label>
                <textarea
                  id="scoring-standard-edit"
                  {...FIELDS.saveScoringStandard.text}
                  value={editingStandard}
                  onChange={(e) => setEditingStandard(e.target.value)}
                  rows={8}
                  className="w-full resize-y rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] leading-relaxed outline-none"
                />
                <div className="mt-2 flex items-center gap-2">
                  {profile.data.scoringStandardCustom && (
                    <button
                      type="button"
                      disabled={saveStandard.isPending}
                      onClick={() => saveStandard.mutate(null)}
                      className="rounded-full px-3 py-1.5 text-sm text-[var(--dim)] disabled:opacity-50"
                    >
                      {t("恢复默认")}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setEditingStandard(null)}
                    className="ml-auto rounded-full px-3 py-1.5 text-sm text-[var(--dim)]"
                  >
                    {t("取消")}
                  </button>
                  <button
                    type="button"
                    aria-label={t("保存评分标准")}
                    disabled={saveStandard.isPending}
                    onClick={() => {
                      if (editingStandard.trim()) saveStandard.mutate(editingStandard.trim());
                      else setNotice(t("先写点什么再保存。"));
                    }}
                    className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
                  >
                    {t("保存")}
                  </button>
                </div>
              </div>
            ))}
        </section>

        <h3 className="mt-8 font-serif text-[17px] font-semibold">{t("用户画像")}</h3>
        {profile.isPending && <p className="py-4 text-sm text-[var(--dim)]">{t("翻用户画像中…")}</p>}
        {profile.data && items.length === 0 && (
          <p className="py-4 text-sm text-[var(--dim)]">
            {t("还没有用户画像。让{muse}同步一次，{pronoun}会把你们最近在做的事和聊过的话题写进来。")}
          </p>
        )}
        {kinds.map((kind) => {
          const group = items.filter((i) => i.kind === kind);
          if (group.length === 0) return null;
          return (
            <section key={kind} className="mt-6">
              <h3 className="text-sm font-medium text-[var(--gold)]">{t(KIND_LABELS[kind])}</h3>
              <ul className="mt-2 divide-y divide-[var(--border)]">
                {group.map((item) => (
                  // 文字整宽，权重圆点与删除放文字下方一行，
                  // 不把正文挤到一边（仓库 cd15e51 同规格）。
                  // 正文/类别亲手可改，改过的算他定的（仓库 c1d043a）。
                  <li key={item.id} className="py-2.5">
                    {editingProfile?.id === item.id ? (
                      <div>
                        <label className="sr-only" htmlFor={`profile-edit-${item.id}`}>
                          {tf("改这一条：{text}", { text: item.text })}
                        </label>
                        <textarea
                          id={`profile-edit-${item.id}`}
                          {...FIELDS.updateProfileItem.text}
                          value={editingProfile.text}
                          onChange={(e) =>
                            setEditingProfile({ ...editingProfile, text: e.target.value })
                          }
                          rows={4}
                          className="w-full resize-y rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[15px] leading-relaxed outline-none"
                        />
                        <div className="mt-2 flex items-center gap-2">
                          <label className="sr-only" htmlFor={`profile-edit-kind-${item.id}`}>
                            {t("类别")}
                          </label>
                          <select
                            id={`profile-edit-kind-${item.id}`}
                            value={editingProfile.kind}
                            onChange={(e) =>
                              setEditingProfile({
                                ...editingProfile,
                                kind: e.target.value as typeof editingProfile.kind,
                              })
                            }
                            className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm outline-none"
                          >
                            {kinds.map((k) => (
                              <option key={k} value={k}>
                                {t(KIND_LABELS[k])}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setEditingProfile(null)}
                            className="ml-auto rounded-full px-3 py-1.5 text-sm text-[var(--dim)]"
                          >
                            {t("取消")}
                          </button>
                          <button
                            type="button"
                            disabled={update.isPending}
                            onClick={() => {
                              if (editingProfile.text.trim())
                                update.mutate({
                                  id: item.id,
                                  text: editingProfile.text.trim(),
                                  kind: editingProfile.kind,
                                });
                              else setNotice(t("先写点什么再保存。"));
                            }}
                            className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
                          >
                            {t("保存")}
                          </button>
                        </div>
                      </div>
                    ) : (
                    <>
                    <p className="text-[15px] leading-relaxed">
                      {item.text}
                      {item.source === "user" && (
                        <span className="ml-2 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--dim)]">
                          {t("你定的")}
                        </span>
                      )}
                    </p>
                    <div className="mt-0.5 flex items-center">
                      <div className="-ml-1.5 flex items-center gap-1" role="group" aria-label={tf("权重：{text}", { text: item.text })}>
                        {[1, 2, 3].map((w) => (
                          <button
                            key={w}
                            type="button"
                            aria-label={tf("权重 {w}", { w })}
                            aria-pressed={item.weight === w}
                            onClick={() => update.mutate({ id: item.id, weight: w })}
                            className="flex h-8 w-6 items-center justify-center"
                          >
                            <span
                              className={`h-2.5 w-2.5 rounded-full ${item.weight >= w ? "bg-[var(--gold)]" : "bg-[var(--border)]"}`}
                            />
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        aria-label={tf("改这一条：{text}", { text: item.text })}
                        onClick={() =>
                          setEditingProfile({ id: item.id, text: item.text, kind: item.kind })
                        }
                        className="ml-auto shrink-0 rounded-full px-2 py-1 text-sm text-[var(--dim)]"
                      >
                        {t("改")}
                      </button>
                      <button
                        type="button"
                        aria-label={tf("删掉：{text}", { text: item.text })}
                        onClick={() => update.mutate({ id: item.id, remove: true })}
                        className="ml-7 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)] opacity-65"
                      >
                        <Icon d={ICONS.x} size={15} />
                      </button>
                    </div>
                    </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}

        <form
          className="mt-7 rounded-[var(--radius)] bg-[var(--surface)] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (newText.trim()) add.mutate();
            else setNotice(t("先写一句再加。"));
          }}
        >
          <label htmlFor="profile-new" className="text-sm font-medium">
            {t("亲手加一条")}
          </label>
          <p className="mt-0.5 text-xs text-[var(--dim)]">{t("你定的同步不会覆盖，{muse}巡帖时按这个来。")}</p>
          {/* 大输入框整宽，可以写一大段（仓库 c1d043a）；
              类别与加上在下面一行。 */}
          <textarea
            id="profile-new"
            {...FIELDS.addProfileItem.text}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder={t("比如：多推语音和角色说话的帖")}
            rows={5}
            className="mt-3 w-full resize-y rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-3 text-[15px] leading-relaxed outline-none placeholder:text-[var(--dim)]"
          />
          <div className="mt-3 flex items-center gap-2">
            <label className="sr-only" htmlFor="profile-kind">
              {t("类别")}
            </label>
            <select
              id="profile-kind"
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as typeof newKind)}
              className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm outline-none"
            >
              {kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {t(KIND_LABELS[kind])}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label={t("加进用户画像")}
              disabled={add.isPending}
              onClick={() => {
                if (newText.trim()) add.mutate();
                else setNotice(t("先写一句再加。"));
              }}
              className="ml-auto shrink-0 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50"
            >
              {t("加上")}
            </button>
          </div>
        </form>


        {/* 页面巡帖禁掉期间不摆「同步近况并巡帖」钮：近况与画像
            跟每四小时定时巡帖一起同步（见 PAGE_PATROL_ENABLED）。 */}
        {PAGE_PATROL_ENABLED && (
          <button
            type="button"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending || profile.data?.syncing}
            className="mb-2 mt-5 flex w-full items-center justify-center gap-2 rounded-full border border-[var(--border)] py-3 text-sm font-medium disabled:opacity-50"
          >
            <span className={profile.data?.syncing || refresh.isPending ? "animate-spin" : ""}>
              <Icon d={ICONS.refresh} size={16} />
            </span>
            {profile.data?.syncing || refresh.isPending ? t("{muse}同步中…") : t("现在同步一次近况并巡帖")}
          </button>
        )}
        </div>
      </div>
      {/* 回到面板头 / 到面板末尾：与信息流、帖子页同一套 ↑↓。 */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 pb-safe">
        <div className="flex flex-col items-end gap-2 px-4 pb-4">
          {!panelNearTop && (
            <button
              type="button"
              onClick={jumpPanelTop}
              aria-label={t("回到面板头")}
              title={t("回到面板头")}
              className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[17px] leading-none text-[var(--gold)] shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
            >
              <span aria-hidden>↑</span>
            </button>
          )}
          {!panelNearBottom && (
            <button
              type="button"
              onClick={jumpPanelBottom}
              aria-label={t("到面板末尾")}
              title={t("到面板末尾")}
              className="pointer-events-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[17px] leading-none text-[var(--gold)] shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
            >
              <span aria-hidden>↓</span>
            </button>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}

// 原文链接只认 http/https（服务端存库时已滤，这里再挡一道，
// 订阅内容不可信，javascript: 之类绝不进 href）。
function safeHttpUrl(url: string | null | undefined): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}


