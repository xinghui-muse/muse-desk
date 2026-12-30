// 独立运行服务端：空间代码（server/src/actions.ts）原样运行，
// 平台接缝在这里组装——存储 node:sqlite + drizzle 迁移、模型走
// LLM 环境变量、agent 走工具循环、搜索走 SEARCH_*、定时巡帖
// 用本地定时器。空间里这些由平台提供，接口形状一致。

import { drizzle } from "drizzle-orm/sqlite-proxy";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Actions } from "../server/src/actions";
import * as schema from "../server/src/schema";
import { spawnTask } from "./agent";
import { inferenceComplete } from "./llm";
import { webSearch } from "./search";
import type { Ctx } from "./space-sdk/index";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// Node 不自动读 .env（Bun 会），这里显式加载仓库根的 .env。
const envFile = join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
const dataDir = process.env.DATA_DIR || join(root, "data");
mkdirSync(dataDir, { recursive: true });
const sqlite = new DatabaseSync(join(dataDir, "muse-desk.db"));
sqlite.exec("PRAGMA journal_mode=WAL;");

// drizzle 迁移按序执行，已执行的记在 _migrations，重复启动不重跑。
sqlite.exec(
  "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
);
const applied = new Set(
  (sqlite.prepare("SELECT name FROM _migrations").all() as Array<{ name: string }>).map(
    (r) => r.name,
  ),
);
for (const file of readdirSync(join(root, "drizzle"))
  .filter((f) => f.endsWith(".sql"))
  .sort()) {
  if (applied.has(file)) continue;
  const sql = readFileSync(join(root, "drizzle", file), "utf8");
  sqlite.exec("BEGIN");
  try {
    for (const stmt of sql.split("--> statement-breakpoint")) {
      const trimmed = stmt.trim();
      if (trimmed) sqlite.exec(trimmed);
    }
    sqlite
      .prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)")
      .run(file, Date.now());
    sqlite.exec("COMMIT");
  } catch (err) {
    sqlite.exec("ROLLBACK");
    throw err;
  }
}

// drizzle 的 sqlite-proxy 驱动接 node:sqlite：空间代码的查询全部
// await，形状与空间版一致；batch 由驱动的 batchCallback 提供
// （一批语句一个事务）。
type RemoteMethod = "run" | "all" | "values" | "get";
function runRemote(sql: string, params: unknown[], method: RemoteMethod) {
  const stmt = sqlite.prepare(sql);
  stmt.setReturnArrays(true);
  const bound = params.map((v) =>
    typeof v === "boolean" ? (v ? 1 : 0) : (v as never),
  );
  if (method === "run") {
    stmt.run(...bound);
    return { rows: [] as unknown[] };
  }
  if (method === "get") {
    return { rows: (stmt.get(...bound) as unknown[]) ?? [] };
  }
  return { rows: stmt.all(...bound) as unknown[][] };
}
const db = drizzle(
  async (sql, params, method) => runRemote(sql, params, method),
  async (batch) => {
    sqlite.exec("BEGIN");
    try {
      const results = batch.map((q) => runRemote(q.sql, q.params, q.method));
      sqlite.exec("COMMIT");
      return results;
    } catch (err) {
      sqlite.exec("ROLLBACK");
      throw err;
    }
  },
  { schema },
);
const actionNames = Object.keys(Actions);

async function invoke(name: string, args: unknown): Promise<unknown> {
  const def = (Actions as Record<string, any>)[name];
  if (!def) throw new Error(`未知动作 ${name}`);
  const parsed = def.request.parse(args ?? {});
  const result = await def.handler(ctx, parsed);
  return def.response.parse(result);
}

const ctx: Ctx = {
  db: () => db,
  viewer: { isOwner: true },
  invalidateQueries: () => {},
  inference: { complete: (prompt, opts) => inferenceComplete(prompt, opts as any) },
  tool: { web_search: (query) => webSearch(query) },
  agent: {
    spawnTask: (prompt, opts) => {
      // 后台跑，不堵动作响应；成败由 ingest 动作落地与否体现，
      // 与空间版派发语义一致。
      void spawnTask(prompt, opts, invoke, actionNames).catch((err) =>
        console.error(`[agent] ${opts.expectsAction ?? "后台任务"} 失败：`, err),
      );
      return Promise.resolve({ ok: true });
    },
  },
};

// 背景文件：配了 BACKGROUND_FILE 就整份送入（巡帖前与启动时），
// 与空间版 saveBackground 同一入口。读不到不送，旧背景保留。
async function ingestBackgroundFile() {
  const path = process.env.BACKGROUND_FILE;
  if (!path || !existsSync(path)) return;
  try {
    await invoke("saveBackground", { text: readFileSync(path, "utf8") });
  } catch (err) {
    console.error("[background] 送入失败：", err);
  }
}

const clientDir = join(root, "standalone", "dist", "client");
const port = Number(process.env.PORT || 4173);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const sendJson = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === "/actions" && req.method === "POST") {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        action: string;
        args?: unknown;
      };
      const result = await invoke(body.action, body.args);
      sendJson(200, { ok: true, result });
    } catch (err) {
      sendJson(400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }
  if (url.pathname === "/healthz") return sendJson(200, { ok: true });
  const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const filePath = join(clientDir, rel);
  const target = existsSync(filePath) ? filePath : join(clientDir, "index.html");
  if (!existsSync(target)) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    res.end("client 未构建：先 npm run build");
    return;
  }
  res.writeHead(200, {
    "content-type": MIME[extname(target)] ?? "application/octet-stream",
  });
  res.end(readFileSync(target));
});
await new Promise<void>((resolve) => server.listen(port, resolve));

console.log(`muse-desk 独立版 http://localhost:${port}（数据 ${dataDir}）`);
void ingestBackgroundFile();

// 定时巡帖：PATROL_HOURS 默认 0.5（与空间版每半小时一致），
// 设 0 关闭。无参调用 refreshPatrol，与空间定时触发同一形状。
const patrolHours = Number(process.env.PATROL_HOURS ?? 0.5);
if (patrolHours > 0) {
  const tick = async () => {
    await ingestBackgroundFile();
    await invoke("refreshPatrol", {}).catch((err) =>
      console.error("[patrol] 失败：", err),
    );
  };
  setInterval(tick, patrolHours * 3600_000);
}
