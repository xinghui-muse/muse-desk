// 独立运行的搜索接口：ctx.tool.web_search 的实现。
// 服务四选一（与旧仓库 .env.example 同名）：tavily / exa / brave
// 填 SEARCH_API_KEY（或各自的 *_API_KEY 自动认），或自托管
// SearXNG 填 SEARXNG_URL。都没配照实报错，不装搜。

import type { WebSearchResult } from "./space-sdk/index";

type Item = WebSearchResult["content"]["results"][number];

function item(
  title: string,
  url: string | null,
  source: string | null,
  snippet: string | null,
  publishedAt: string | null = null,
): Item {
  return {
    title,
    url,
    source,
    snippet,
    published_at: publishedAt,
    is_index_page: false,
  };
}

export async function webSearch(query: string): Promise<WebSearchResult> {
  const provider =
    process.env.SEARCH_PROVIDER ||
    (process.env.TAVILY_API_KEY
      ? "tavily"
      : process.env.EXA_API_KEY
        ? "exa"
        : process.env.BRAVE_API_KEY
          ? "brave"
          : process.env.SEARXNG_URL
            ? "searxng"
            : "");
  const key =
    process.env.SEARCH_API_KEY ||
    process.env.TAVILY_API_KEY ||
    process.env.EXA_API_KEY ||
    process.env.BRAVE_API_KEY ||
    "";
  if (!provider) {
    throw new Error(
      "搜索数据源未配置：填 SEARCH_PROVIDER + SEARCH_API_KEY（tavily/exa/brave）或 SEARXNG_URL",
    );
  }
  let results: Item[] = [];
  if (provider === "tavily") {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, max_results: 8 }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Tavily ${res.status}`);
    const data = (await res.json()) as { results?: any[] };
    results = (data.results ?? []).map((r) =>
      item(r.title ?? "", r.url ?? null, null, r.content ?? null, r.published_date ?? null),
    );
  } else if (provider === "exa") {
    const res = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify({ query, numResults: 8, contents: { text: { maxCharacters: 2000 } } }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`Exa ${res.status}`);
    const data = (await res.json()) as { results?: any[] };
    results = (data.results ?? []).map((r) =>
      item(r.title ?? "", r.url ?? null, null, r.text ?? null, r.publishedDate ?? null),
    );
  } else if (provider === "brave") {
    const res = await fetch(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`,
      {
        headers: { "x-subscription-token": key, accept: "application/json" },
        signal: AbortSignal.timeout(60_000),
      },
    );
    if (!res.ok) throw new Error(`Brave ${res.status}`);
    const data = (await res.json()) as { web?: { results?: any[] } };
    results = (data.web?.results ?? []).map((r) =>
      item(r.title ?? "", r.url ?? null, null, r.description ?? null, r.age ?? null),
    );
  } else if (provider === "searxng") {
    const base = (process.env.SEARXNG_URL || "").replace(/\/$/, "");
    const res = await fetch(`${base}/search?q=${encodeURIComponent(query)}&format=json`, {
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`SearXNG ${res.status}`);
    const data = (await res.json()) as { results?: any[] };
    results = (data.results ?? []).slice(0, 8).map((r) =>
      item(r.title ?? "", r.url ?? null, r.engine ?? null, r.content ?? null, r.publishedDate ?? null),
    );
  } else {
    throw new Error(`SEARCH_PROVIDER 不认识：${provider}（tavily/exa/brave/searxng）`);
  }
  return { content: { results } };
}
