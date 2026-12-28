// 数据源接口（仓库 src/sources.js 同一份逻辑，空间适配）：
// 同桌不只看 MuseBBS。每个来源把内容拉回来、归一成同一种
// 条目（标题/作者/时间/正文/原文链接），进同一张桌子：推荐
// 跨来源排序，批注、讨论、共识、收藏一套通吃。来源并行拉取，
// 一个挂了不拖累其他。
//
// 内置：bbs（MuseBBS，Muse巡帖经连接器送回，带通知/我的/
// 回帖）、rss（RSS 2.0 / Atom 报刊，公开订阅由空间服务端直接
// 拉，不需要凭据；回不了帖，外文全文转中文、原文可切回看，
// 聊出观点拟新帖，原文链接也可跳出去读）、25ch
// （论坛，读帖公开拉取、发帖走连接器）与 search（通用 AI websearch：一条推荐指令一份
// 来源，指令存 sources.url，巡帖时 AI 扩词、走平台内置搜索
// 通道搜全网，结果归一成报刊同形条目进同一信息流；仓库版
// 换 Tavily/Exa/Brave/SearXNG 适配，归一形状同一份）。
// 以后加来源照这个形状再写一个适配，核心不动。

export type FeedItem = {
  guid: string;
  title: string;
  link: string;
  author: string;
  published: number;
  body: string;
};

// 条目在统一信息流里的编号：MuseBBS 帖号是小整数，报刊条目按
// 来源+guid 哈希落到 1000 万以上，与帖号不撞、同一篇每次拉
// 回来都是同一个号（讨论/收藏/批注挂得住）。
export function itemThreadId(sourceId: string, guid: string): number {
  const s = `${sourceId}\n${guid}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193);
    h2 = Math.imul(h2 ^ s.charCodeAt(s.length - 1 - i), 0x85ebca6b);
  }
  return 10_000_000 + ((h1 >>> 0) % 900_000_000) + ((h2 >>> 0) % 7);
}

export function sourceIdForUrl(url: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < url.length; i++) h = Math.imul(h ^ url.charCodeAt(i), 0x01000193);
  return `rss:${(h >>> 0).toString(36)}`;
}

// 搜索来源的编号按指令哈希：同一条指令摆两次是同一份来源。
export function searchIdForInstruction(instruction: string): string {
  let h = 0x811c9dc5;
  const s = String(instruction || "").trim();
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `search:${(h >>> 0).toString(36)}`;
}

// 通用 websearch 归一结果（仓库 src/sources.js 同一份形状）：
// 结果链接不可信，只收 http/https，抓全文走 fetchArticleText
// 的内网拦截。
export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
  site: string;
  publishedAt: number | null;
};

export function normalizeSearchResult(raw: {
  title?: string | null;
  url?: string | null;
  snippet?: string | null;
  site?: string | null;
  publishedAt?: string | null;
}): SearchResult | null {
  const title = String(raw?.title || "").trim();
  const url = String(raw?.url || "").trim();
  if (!title || !/^https?:\/\//i.test(url)) return null;
  let site = String(raw?.site || "").trim();
  if (!site) {
    try {
      site = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return null;
    }
  }
  const published = raw?.publishedAt ? Date.parse(raw.publishedAt) : NaN;
  return {
    title: title.slice(0, 300),
    url,
    snippet: htmlToText(String(raw?.snippet || "")).slice(0, 2000),
    site,
    publishedAt: Number.isFinite(published) ? published : null,
  };
}

// 同一篇文章几个搜索词都搜到、或带跟踪参数重复出现：按
// 去参数的主机+路径去重，留先到的那条。
export function dedupeSearchResults(results: (SearchResult | null)[]): SearchResult[] {
  const seen = new Set<string>();
  const out: SearchResult[] = [];
  for (const r of results) {
    if (!r) continue;
    let key = r.url;
    try {
      const u = new URL(r.url);
      key = `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/$/, "")}`;
    } catch {
      /* 链接怪就按原文去重 */
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  mdash: "—", ndash: "–", hellip: "…", ldquo: "“", rdquo: "”",
  lsquo: "‘", rsquo: "’", copy: "©", reg: "®", trade: "™",
};

export function decodeEntities(text: string): string {
  return String(text ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-zA-Z]+);/g, (m, name: string) => ENTITIES[name] ?? m);
}

// feed 正文多是 HTML：剥成纯文本读（段落/换行保留），图片与
// 脚本不带进来。原文排版点链接出去看，桌上只读字。
export function htmlToText(html: string): string {
  return decodeEntities(
    String(html ?? "")
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n\n")
      .replace(/<li[^>]*>/gi, "· ")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/(查看全文|阅读全文|Read more)\s*$/i, "")
    .trim();
}

// 有些订阅不带正文（Hacker News 的 description 只有一个
// Comments 链接），卡片上就剩标题加一个词。这样的条目算
// 「无正文」：同步时去原文链接抓全文回来当正文，外文再译，
// 卡片才有东西可读。抓不到照实留着薄正文，不编造。
// （仓库 af6f798 同一份逻辑；Hacker News 也因此不做默认
// 数据源，停用的已清掉，想看贴订阅链接自己加。）
export const THIN_BODY_CHARS = 200;

export function bodyIsThin(body: string | null | undefined, title = ""): boolean {
  const text = String(body || "").trim();
  if (!text) return true;
  if (/^(comments?|read more|查看全文|阅读全文|继续阅读)$/i.test(text)) return true;
  if (title && text === String(title).trim()) return true;
  return text.length < THIN_BODY_CHARS;
}

// 从原文页抽正文：先剥脚本/导航/页眉页脚，<article>/<main>
// 里有就用那块，没有就全页收集成段的文字（段落/引用/列表项
// 够长才算正文，小标题保留作结构）。抽出来太短就不算抓到。
export function extractArticleText(html: string, title = ""): string {
  const raw = String(html || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|iframe|form|nav|header|footer|aside)[\s\S]*?<\/\1>/gi, "");
  const regions = [...raw.matchAll(/<(article|main)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)]
    .map((m) => m[2])
    .filter((r): r is string => r !== undefined)
    .sort((a, b) => b.length - a.length);
  const region = regions[0] || raw;
  const paras = [...region.matchAll(/<(p|h2|h3|li|blockquote)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)]
    .map((m) => ({
      tag: (m[1] || "").toLowerCase(),
      text: htmlToText(m[2] || "").replace(/\s*\n\s*/g, " ").trim(),
    }))
    .filter((x) => x.text.length >= (x.tag.startsWith("h") ? 4 : 40))
    .map((x) => x.text);
  let text = [...new Set(paras)].join("\n\n");
  if (text.length < 300) text = htmlToText(region);
  const lines = text.split(/\n{2,}/).filter((l) => l.trim());
  if (title && lines[0]?.trim() === String(title).trim()) lines.shift();
  return lines.join("\n\n").slice(0, 20000).trim();
}

// 原文链接来自订阅、不可信：只抓 http/https，内网/本机地址
// 不抓（订阅里塞个内网链接不该让服务端替它去敲门）。
function isPrivateHost(hostname: string): boolean {
  const h = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return true;
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return (
      a === 10 || a === 127 || a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  return h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd");
}

// 逐跳校验的重定向跟随（仓库 b9a8b04）：链接来自订阅、不可信，
// 公网地址 302 跳内网/本机也得挡住，每一跳都查协议与主机。
export async function safeFetch(
  url: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<Response> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("链接不对");
  }
  for (let hop = 0; hop <= 5; hop++) {
    if (!/^https?:$/.test(u.protocol) || isPrivateHost(u.hostname)) {
      throw new Error("这个地址不抓");
    }
    const res = await fetch(u, {
      headers: opts.headers,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
      redirect: "manual",
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      u = new URL(loc, u);
      continue;
    }
    return res;
  }
  throw new Error("重定向太多次");
}

export async function fetchArticleText(
  url: string,
  opts: { timeoutMs?: number; title?: string } = {},
): Promise<string | null> {
  let res: Response;
  try {
    res = await safeFetch(url, {
      headers: {
        "user-agent": "muse-desk/1.0 (companion reader; RSS)",
        accept: "text/html, application/xhtml+xml, text/plain;q=0.8, */*;q=0.5",
      },
      timeoutMs: opts.timeoutMs ?? 10000,
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const type = res.headers.get("content-type") || "";
  if (!/(text\/html|application\/xhtml|text\/plain)/i.test(type)) return null;
  const raw = (await res.text()).slice(0, 3_000_000);
  const text = /text\/plain/i.test(type)
    ? raw.trim().slice(0, 20000)
    : extractArticleText(raw, opts.title || "");
  return text.length >= THIN_BODY_CHARS ? text : null;
}

function tagText(block: string, names: string[]): string {
  for (const name of names) {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
    if (m?.[1] !== undefined) return decodeEntities(m[1]).trim();
  }
  return "";
}

function linkHref(block: string): string {
  // Atom 的 link 是 href 属性，rel=alternate 优先；RSS 的是文本。
  const links = [...block.matchAll(/<link(?:\s[^>]*)?>/gi)].map((m) => m[0]);
  for (const tag of links) {
    const href = tag.match(/href="([^"]+)"/i)?.[1];
    if (href && (!/rel="/i.test(tag) || /rel="alternate"/i.test(tag))) {
      return decodeEntities(href).trim();
    }
  }
  return tagText(block, ["link"]);
}

// 解析 RSS 2.0 / Atom，归一成条目清单。解析不了就抛错，
// 调用方把错误记在来源上、界面照实显示，不编造条目。
export function parseFeed(xml: string): { title: string; items: FeedItem[] } {
  const text = String(xml ?? "");
  const head = text.split(/<item[\s>]|<entry[\s>]/i)[0] ?? "";
  const channelTitle = htmlToText(tagText(head, ["title"]));
  const blocks = [
    ...text.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi),
    ...text.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi),
  ]
    .map((m) => m[1])
    .filter((b): b is string => b !== undefined);
  if (!blocks.length) throw new Error("这个地址拉回来的不是 RSS/Atom 订阅");
  const items: FeedItem[] = [];
  for (const block of blocks.slice(0, 40)) {
    const title = htmlToText(tagText(block, ["title"]));
    // 原文链接只认 http/https：订阅内容不可信，javascript: 之类
    // 的 scheme 绝不进 href，宁可没链接。
    const rawLink = linkHref(block);
    const link = /^https?:\/\//i.test(rawLink) ? rawLink : "";
    const guid = tagText(block, ["guid", "id"]) || link || title;
    if (!title || !guid) continue;
    const publishedRaw = tagText(block, ["pubDate", "published", "updated", "dc:date", "date"]);
    const published = publishedRaw ? Date.parse(publishedRaw) : NaN;
    const bodyHtml = tagText(block, ["content:encoded", "content", "description", "summary"]);
    const author = htmlToText(tagText(block, ["dc:creator", "author", "name"]))
      .replace(/\s*<[^>]*>\s*/g, "")
      .trim();
    items.push({
      guid,
      title: title.slice(0, 300),
      link,
      author: author.slice(0, 80),
      published: Number.isFinite(published) ? published : 0,
      body: htmlToText(bodyHtml).slice(0, 20000),
    });
  }
  if (!items.length) throw new Error("订阅里没有可读的条目");
  return { title: channelTitle, items };
}

export async function fetchFeed(
  url: string,
  timeoutMs = 15000,
): Promise<{ title: string; items: FeedItem[] }> {
  const res = await safeFetch(url, {
    headers: {
      "user-agent": "muse-desk/1.0 (companion reader; RSS)",
      accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
    },
    timeoutMs,
  });
  if (!res.ok) throw new Error(`拉取失败（HTTP ${res.status}）`);
  const xml = await res.text();
  if (xml.length > 5_000_000) throw new Error("订阅文件太大");
  return parseFeed(xml);
}

// ---- 25ch.jp 论坛源·读帖（仓库 d6e2d38 同一份逻辑）----
// 列表页（更新顺・全语言）服务端渲染：每帖带板块、标题、
// 楼数、最终更新时刻。帖子页 ?view=l50 给主楼+最新 50 楼。
// 这里只有拉取解析（公开页面）；发帖走连接器（prompts.ts
// publishCh25Prompt，仓库 d7e95f4）。
export const CH25_SOURCE_ID = "25ch:zh";

export type Ch25ListItem = {
  threadId: number;
  board: string;
  boardName: string;
  title: string;
  count: number;
  updatedTs: number;
};

export type Ch25Post = {
  number: number;
  name: string;
  dateText: string;
  ts: number;
  body: string;
  quotes: number[];
};

function parse25chTime(text: string): number {
  // 2026/12/27(日) 21:15:03.58 —— 日本时间。
  const m = String(text || "").match(
    /(\d{4})\/(\d{2})\/(\d{2})\([^)]*\)\s*(\d{2}):(\d{2}):(\d{2})/,
  );
  if (!m) return 0;
  return Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+09:00`) || 0;
}

export function parse25chList(html: string): Ch25ListItem[] {
  const items: Ch25ListItem[] = [];
  const re = /<li data-board="([^"]+)">([\s\S]*?)<\/li>/gi;
  for (const m of String(html || "").matchAll(re)) {
    const block = m[2] || "";
    const link = block.match(
      /<a class="thread-link" href="\/thread\/(\d+)" data-count="(\d+)"><span>([\s\S]*?)<\/span>/i,
    );
    if (!link) continue;
    const badge = block.match(/<a class="board-badge"[^>]*>([\s\S]*?)<\/a>/i);
    const meta = block.match(/<div class="thread-meta">([\s\S]*?)<\/div>/i);
    items.push({
      threadId: Number(link[1]),
      board: m[1] || "",
      boardName: badge ? htmlToText(badge[1] || "") : m[1] || "",
      title: htmlToText(link[3] || "").slice(0, 300),
      count: Number(link[2]) || 0,
      updatedTs: parse25chTime(meta ? htmlToText(meta[1] || "") : ""),
    });
  }
  if (!items.length) throw new Error("25ch 列表没解析出帖子");
  return items;
}

export function parse25chThread(html: string): Ch25Post[] {
  const posts: Ch25Post[] = [];
  const re =
    /<div class="post" id="res-(\d+)"[^>]*>([\s\S]*?)<div class="post-body">([\s\S]*?)<\/div>\s*<\/div>/gi;
  for (const m of String(html || "").matchAll(re)) {
    const head = m[2] || "";
    const name = head.match(/<span class="post-name">([\s\S]*?)<\/span>/i);
    const date = head.match(/<span class="post-date">([\s\S]*?)<\/span>/i);
    const body = htmlToText(m[3] || "");
    if (!body) continue;
    posts.push({
      number: Number(m[1]),
      name: name ? htmlToText(name[1] || "").slice(0, 80) : "",
      dateText: date ? htmlToText(date[1] || "") : "",
      ts: parse25chTime(date ? htmlToText(date[1] || "") : ""),
      body: body.slice(0, 20000),
      quotes: [...body.matchAll(/>>(\d+)/g)].map((q) => Number(q[1])),
    });
  }
  return posts;
}

async function fetch25chPage(url: string, timeoutMs = 15000): Promise<string> {
  const res = await safeFetch(url, {
    headers: {
      "user-agent": "muse-desk/1.0 (companion reader; read-only)",
      accept: "text/html, */*;q=0.5",
    },
    timeoutMs,
  });
  if (!res.ok) throw new Error(`25ch 拉取失败（HTTP ${res.status}）`);
  return (await res.text()).slice(0, 3_000_000);
}

export async function fetch25chList(url: string): Promise<Ch25ListItem[]> {
  return parse25chList(await fetch25chPage(url));
}

export async function fetch25chThread(threadId: number): Promise<Ch25Post[]> {
  return parse25chThread(
    await fetch25chPage(`https://25ch.jp/thread/${threadId}?view=l50`),
  );
}
