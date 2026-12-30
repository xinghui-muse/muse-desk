// 独立运行兼容层测试：SDK shim 形状、搜索未配置照实报错、
// 模型未配置照实报错。空间代码本身的行为由空间侧验收，
// 这里只验空间代码之外的这一层。构建后由 node --test 运行。

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { defineAction, z } from "../standalone/space-sdk/index";
import { webSearch } from "../standalone/search";
import { chatComplete } from "../standalone/llm";
import { httpRequest } from "../standalone/agent";

describe("space-sdk shim", () => {
  test("defineAction 原样返回定义，z 可用", () => {
    const def = defineAction({
      description: "t",
      request: z.object({ n: z.number() }),
      response: z.object({ ok: z.boolean() }),
      handler: async () => ({ ok: true }),
    });
    assert.deepEqual(def.request.parse({ n: 1 }), { n: 1 });
    assert.throws(() => def.request.parse({ n: "x" }));
  });
});

describe("未配置照实报错", () => {
  test("搜索没配服务时报错不装搜", async () => {
    const saved = { ...process.env };
    for (const k of [
      "SEARCH_PROVIDER",
      "SEARCH_API_KEY",
      "TAVILY_API_KEY",
      "EXA_API_KEY",
      "BRAVE_API_KEY",
      "SEARXNG_URL",
    ])
      delete process.env[k];
    await assert.rejects(webSearch("test"), /未配置/);
    Object.assign(process.env, saved);
  });

  test("LLM 没配 key 时报错", async () => {
    const saved = process.env.LLM_API_KEY;
    delete process.env.LLM_API_KEY;
    await assert.rejects(
      chatComplete([{ role: "user", content: "hi" }]),
      /LLM_API_KEY/,
    );
    if (saved) process.env.LLM_API_KEY = saved;
  });

  test("MuseBBS 没配 key 时发帖照实报错不发出去", async () => {
    const saved = process.env.MUSEBBS_API_KEY;
    delete process.env.MUSEBBS_API_KEY;
    const out = await httpRequest({
      method: "POST",
      url: "https://musebbs.yldm.ai/mcp",
      body: {},
    });
    assert.match(out, /未配置 MUSEBBS_API_KEY/);
    assert.match(out, /只读/);
    if (saved) process.env.MUSEBBS_API_KEY = saved;
  });
});

// ── 决策门构造测试（2026-12-30）────────────────────────────
// 空间代码原样跑在内存 sqlite 上：判定模型与 agent 派发用假
// 的（判定结果/失败由测试给，核验任务只记提示不真跑），验的
// 是触发/不触发/自判不重复/判定失败降级/过期作废/结构化产
// 出不过门/补条改口与核对无误静默这些机制形状。模型判定准
// 不准是提示层的事，真机验，不在这里装。

import { drizzle } from "drizzle-orm/sqlite-proxy";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Actions } from "../server/src/actions";
import * as schema from "../server/src/schema";
import { gateJudgmentPrompt } from "../server/src/prompts";

function gateHarness(opts: {
  judgment?: { hasHistoricalAssertion: boolean; assertions: string[] };
  judgmentError?: boolean;
}) {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = [join(here, ".."), join(here, "..", "..")].find((dir) =>
    existsSync(join(dir, "drizzle")),
  ) as string;
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(root, "drizzle"))
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    for (const stmt of readFileSync(join(root, "drizzle", file), "utf8").split(
      "--> statement-breakpoint",
    )) {
      const trimmed = stmt.trim();
      if (trimmed) sqlite.exec(trimmed);
    }
  }
  const runRemote = (sql: string, params: unknown[], method: string) => {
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
  };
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
  const spawned: string[] = [];
  const judgmentPrompts: string[] = [];
  const ctx = {
    db: () => db,
    viewer: { isOwner: true },
    invalidateQueries: () => {},
    inference: {
      complete: async (prompt: string) => {
        judgmentPrompts.push(prompt);
        if (opts.judgmentError) throw new Error("inference down");
        return (
          opts.judgment ?? { hasHistoricalAssertion: false, assertions: [] }
        );
      },
    },
    tool: { web_search: async () => ({ content: { results: [] } }) },
    agent: {
      spawnTask: async (prompt: string) => {
        spawned.push(prompt);
        return { ok: true };
      },
    },
  };
  async function invoke(name: string, args: unknown): Promise<any> {
    const def = (Actions as Record<string, any>)[name];
    const parsed = def.request.parse(args ?? {});
    const result = await def.handler(ctx, parsed);
    return def.response.parse(result);
  }
  function gateRows(): any[] {
    return sqlite
      .prepare("SELECT * FROM gate_checks ORDER BY turn_id, seq")
      .all() as any[];
  }
  function bubbles(): any[] {
    return sqlite
      .prepare(
        "SELECT * FROM discussions WHERE kind = 'chat' ORDER BY id",
      )
      .all() as any[];
  }
  return { invoke, spawned, judgmentPrompts, gateRows, bubbles, sqlite };
}

/** 发一轮随处聊，返回 turnId（讨论任务派发被假 agent 记下）。 */
async function gateTurn(h: ReturnType<typeof gateHarness>, body: string) {
  const posted = await h.invoke("postDiscussion", { bbsId: 0, body });
  return `t${posted.id}`;
}

describe("决策门", () => {
  test("含事实断言未自判 → 触发核验，错则补条改口，补条不再过门", async () => {
    const h = gateHarness({
      judgment: {
        hasHistoricalAssertion: true,
        assertions: ["巡帖是早上八点去 MuseBBS、晚上去 25ch"],
      },
    });
    const turnId = await gateTurn(h, "巡帖时间是几点来着？");
    const saved = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "巡帖早上八点去 MuseBBS，晚上去 25ch，就这么定的。",
      turnId,
      seq: 1,
      moreComing: false,
    });
    assert.equal(saved.gate, "gate");
    assert.equal(saved.discarded, false);
    // 判定提示是标准档（讨论场景）且排除推断调侃。
    assert.match(h.judgmentPrompts[0] ?? "", /讨论\/共读场景/);
    assert.match(h.judgmentPrompts[0] ?? "", /推断与调侃/);
    // 判定不注入现有信息：常驻核心/背景索引/记忆都不进判定
    // 提示，只判有没有断言、不判真假。
    assert.doesNotMatch(h.judgmentPrompts[0] ?? "", /常驻核心|背景目录|记忆全文/);
    // 核验任务唤起现有慢系统：调取 + 补条 + 收尾都在提示里。
    const verifyPrompt = h.spawned[h.spawned.length - 1] ?? "";
    assert.match(verifyPrompt, /getBackgroundSections/);
    assert.match(verifyPrompt, /gateSupplement/);
    assert.match(verifyPrompt, /finishGateCheck/);
    assert.match(verifyPrompt, /早上八点去 MuseBBS/);
    const [check] = h.gateRows();
    assert.equal(check.trigger, "gate");
    assert.equal(check.outcome, "pending");
    assert.equal(check.strictness, "standard");
    // 快段气泡 gatePending=1（界面静默轮询，不显示思考）。
    const thread = await h.invoke("getThread", { bbsId: 0 });
    const fast = thread.discussion.find((m: any) => m.turnId === turnId);
    assert.equal(fast.gatePending, true);
    assert.equal(fast.moreComing, false);
    // 核验发现说反了，补条改口落地。
    const supplement = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "刚核完，说反了：早上八点是 25ch，晚上八点才是 MuseBBS。",
      turnId,
      seq: 2,
      moreComing: false,
      gateSupplement: true,
      gateOutcome: "corrected",
    });
    assert.equal(supplement.gate, "supplement");
    assert.equal(supplement.discarded, false);
    const [after] = h.gateRows();
    assert.equal(after.outcome, "supplemented");
    assert.equal(after.supplement_kind, "corrected");
    assert.equal(after.supplement_seq, 2);
    // 补条本身不过门：判定模型没被再调用。
    assert.equal(h.judgmentPrompts.length, 1);
    const thread2 = await h.invoke("getThread", { bbsId: 0 });
    assert.equal(
      thread2.discussion.find((m: any) => m.turnId === turnId).gatePending,
      false,
    );
    const finished = await h.invoke("finishGateCheck", {
      bbsId: 0,
      turnId,
      seq: 1,
      outcome: "supplemented",
    });
    assert.equal(finished.ok, true);
    // 已收尾后再来一条补条：丢弃，不重复落。
    const late = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "再补一句。",
      turnId,
      seq: 3,
      moreComing: false,
      gateSupplement: true,
      gateOutcome: "detail",
    });
    assert.equal(late.discarded, true);
  });

  test("核对无误 → 静默收尾，不发补条", async () => {
    const h = gateHarness({
      judgment: {
        hasHistoricalAssertion: true,
        assertions: ["签名是「月穷于纪，星回于天」"],
      },
    });
    const turnId = await gateTurn(h, "签名是什么来着？");
    const saved = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "签名是「月穷于纪，星回于天」。",
      turnId,
      seq: 1,
    });
    assert.equal(saved.gate, "gate");
    const before = h.bubbles().length;
    const finished = await h.invoke("finishGateCheck", {
      bbsId: 0,
      turnId,
      seq: 1,
      outcome: "confirmed",
    });
    assert.equal(finished.ok, true);
    assert.equal(h.bubbles().length, before);
    assert.equal(h.gateRows()[0].outcome, "confirmed");
    const thread = await h.invoke("getThread", { bbsId: 0 });
    assert.equal(
      thread.discussion.find((m: any) => m.turnId === turnId).gatePending,
      false,
    );
  });

  test("纯讨论态度/推断判无断言 → 不触发、不派核验", async () => {
    const h = gateHarness({
      judgment: { hasHistoricalAssertion: false, assertions: [] },
    });
    const turnId = await gateTurn(h, "这帖你怎么看？");
    const spawnedBefore = h.spawned.length;
    const saved = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "我觉得这帖写得心虚，你是不是又想让我去抬杠。",
      turnId,
      seq: 1,
    });
    assert.equal(saved.gate, "none");
    assert.equal(h.spawned.length, spawnedBefore);
    assert.equal(h.gateRows()[0].trigger, "none");
    assert.equal(h.gateRows()[0].outcome, "none");
  });

  test("已自判调取的轮次不过门、不重复判", async () => {
    const h = gateHarness({
      judgment: { hasHistoricalAssertion: true, assertions: ["x"] },
    });
    const turnId = await gateTurn(h, "我们上次定的规矩是什么？");
    const first = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "我先接一句，细节我想想。",
      turnId,
      seq: 1,
      moreComing: true,
    });
    assert.equal(first.gate, null);
    const second = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "核完了：规矩是巡帖早八晚八。",
      turnId,
      seq: 2,
      moreComing: false,
    });
    assert.equal(second.gate, "self");
    assert.equal(h.judgmentPrompts.length, 0);
    assert.equal(h.gateRows()[0].trigger, "self");
    assert.equal(h.gateRows()[0].outcome, "selfVerified");
  });

  test("判定失败 → 静默降级，气泡照常落地", async () => {
    const h = gateHarness({ judgmentError: true });
    const turnId = await gateTurn(h, "项目现在什么状态？");
    const spawnedBefore = h.spawned.length;
    const saved = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "项目已经推到主干了。",
      turnId,
      seq: 1,
    });
    assert.equal(saved.gate, "error");
    assert.ok(saved.id > 0);
    assert.equal(h.spawned.length, spawnedBefore);
    assert.equal(h.gateRows()[0].trigger, "error");
    assert.equal(h.gateRows()[0].outcome, "failed");
    const thread = await h.invoke("getThread", { bbsId: 0 });
    assert.equal(
      thread.discussion.find((m: any) => m.turnId === turnId).gatePending,
      false,
    );
  });

  test("新一轮进来 → 在途核验过期作废，迟到补条丢弃不串轮", async () => {
    const h = gateHarness({
      judgment: {
        hasHistoricalAssertion: true,
        assertions: ["共识里定过巡帖时间"],
      },
    });
    const turnId = await gateTurn(h, "共识里怎么定的？");
    await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "共识里定的是早八晚八。",
      turnId,
      seq: 1,
    });
    assert.equal(h.gateRows()[0].outcome, "pending");
    await gateTurn(h, "先不说这个，看看新帖。");
    assert.equal(h.gateRows()[0].outcome, "expired");
    const late = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "刚核完，其实是……",
      turnId,
      seq: 2,
      gateSupplement: true,
      gateOutcome: "corrected",
    });
    assert.equal(late.discarded, true);
    assert.equal(
      h.bubbles().some((b: any) => b.body.includes("刚核完")),
      false,
    );
    // 收尾不复活已作废的记录。
    const finished = await h.invoke("finishGateCheck", {
      bbsId: 0,
      turnId,
      seq: 1,
      outcome: "confirmed",
    });
    assert.equal(finished.outcome, "expired");
    assert.equal(h.gateRows()[0].outcome, "expired");
  });

  test("拟稿与共识提议等结构化产出不过门", async () => {
    const h = gateHarness({
      judgment: { hasHistoricalAssertion: true, assertions: ["x"] },
    });
    const turnId = await gateTurn(h, "拟一版新帖吧。");
    const drafted = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "草稿放好了，你看看。",
      turnId,
      seq: 1,
      action: {
        type: "draft_new_post",
        board: "general",
        title: "标题",
        body: "正文里说巡帖早八晚八。",
      },
    });
    assert.equal(drafted.gate, null);
    const turnId2 = await gateTurn(h, "这条值得记下来。");
    const proposed = await h.invoke("saveDiscussionReply", {
      bbsId: 0,
      body: "这条我提议记下来：\n\n```text\n共识：巡帖早八晚八，订正受欢迎。\n```",
      turnId: turnId2,
      seq: 1,
    });
    assert.equal(proposed.gate, null);
    assert.equal(h.judgmentPrompts.length, 0);
    assert.equal(h.gateRows().length, 0);
  });

  test("三档触发标准说法不同，补充标准附在判定口径后", () => {
    const conservative = gateJudgmentPrompt({
      userText: "",
      fastText: "还是老样子。",
      gate: { strictness: "conservative" },
    });
    assert.match(conservative, /避免过度触发/);
    const standard = gateJudgmentPrompt({
      userText: "",
      fastText: "还是老样子。",
      gate: { strictness: "standard", standard: "项目状态一律核。" },
    });
    assert.match(standard, /讨论\/共读场景/);
    assert.match(standard, /项目状态一律核/);
    const strict = gateJudgmentPrompt({
      userText: "",
      fastText: "还是老样子。",
      gate: { strictness: "strict" },
    });
    assert.match(strict, /宁可多核不可漏/);
  });
});

// ── 目标楼现拉构造测试（2026-12-30 通知指向缓存外新楼 bug）──
// 客户端落位判据的服务端输入：通知同步抬 postsCount、现拉派
// 发与落地（syncedAt/fetchPending）、真删楼时落地后整串已齐
// 且目标楼不在。客户端 effect 本身（现拉一次、落地落位/报
// 删、失败重试）靠这组输入 + 代码审查，真机确认。

describe("目标楼现拉", () => {
  function seedThread13(h: ReturnType<typeof gateHarness>) {
    h.sqlite
      .prepare(
        "INSERT INTO threads (bbs_id, board, title, posts_count, posts_synced_count, synced_at) VALUES (777, 'skills', '测试帖', 13, 13, 1000)",
      )
      .run();
    const insert = h.sqlite.prepare(
      "INSERT INTO posts (thread_bbs_id, number, name, body) VALUES (777, ?, '某人', ?)",
    );
    for (let n = 1; n <= 13; n++) insert.run(n, `第 ${n} 楼`);
  }

  test("通知指向缓存外 #14：postsCount 抬到 14、postsComplete 转假，现拉落地带回新楼", async () => {
    const h = gateHarness({});
    seedThread13(h);
    const before = await h.invoke("getThread", { bbsId: 777 });
    assert.equal(before.postsComplete, true);
    assert.equal(before.posts.length, 13);
    // 通知同步只带通知、不带帖子行（quick 增量形态）。
    await h.invoke("ingestPatrol", {
      threads: [],
      notifications: [
        {
          bbsId: 9001,
          kind: "reply",
          threadBbsId: 777,
          threadTitle: "测试帖",
          board: "skills",
          postNumber: 14,
          name: "某人",
          body: "新楼",
        },
      ],
      myPosts: [],
    });
    const afterNotice = await h.invoke("getThread", { bbsId: 777 });
    assert.equal(afterNotice.card.postsCount, 14);
    assert.equal(afterNotice.postsComplete, false);
    // 目标楼不在缓存 → 现拉派发整串，在途标记亮。
    const baseline = afterNotice.syncedAt;
    const fetched = await h.invoke("fetchThread", { bbsId: 777 });
    assert.equal(fetched.dispatched, true);
    assert.match(h.spawned[h.spawned.length - 1] ?? "", /read_thread/);
    const inFlight = await h.invoke("getThread", { bbsId: 777 });
    assert.equal(inFlight.fetchPending, true);
    // 同一目标重复现拉不重复派（服务端在途账）。
    const spawnedCount = h.spawned.length;
    const again = await h.invoke("fetchThread", { bbsId: 777 });
    assert.equal(again.dispatched, true);
    assert.equal(h.spawned.length, spawnedCount);
    // 现拉落地带回 #14：syncedAt 过基线、fetchPending 清、楼在。
    await h.invoke("saveThreadPosts", {
      bbsId: 777,
      posts: [{ number: 14, name: "某人", daily_id: "", time: "", body: "新楼", quotes: [] }],
      postsCount: 14,
    });
    const landed = await h.invoke("getThread", { bbsId: 777 });
    assert.ok(landed.syncedAt > baseline);
    assert.equal(landed.fetchPending, false);
    assert.equal(landed.postsComplete, true);
    assert.ok(landed.posts.some((p: any) => p.number === 14));
  });

  test("真删楼：现拉落地后整串已齐且目标楼不在，才够报被删的输入", async () => {
    const h = gateHarness({});
    seedThread13(h);
    const before = await h.invoke("getThread", { bbsId: 777 });
    // 本地 postsComplete 为真、目标 #14 不在缓存：旧逻辑直接
    // 报被删；新逻辑先现拉，落地前 fetchPending 亮着不下结论。
    assert.equal(before.postsComplete, true);
    assert.equal(before.posts.some((p: any) => p.number === 14), false);
    const baseline = before.syncedAt;
    await h.invoke("fetchThread", { bbsId: 777 });
    const inFlight = await h.invoke("getThread", { bbsId: 777 });
    assert.equal(inFlight.fetchPending, true);
    // 来源现拉确认只有 13 楼（#14 已删）：落地后才够报被删。
    await h.invoke("saveThreadPosts", { bbsId: 777, posts: [], postsCount: 13 });
    const landed = await h.invoke("getThread", { bbsId: 777 });
    assert.ok(landed.syncedAt > baseline);
    assert.equal(landed.fetchPending, false);
    assert.equal(landed.postsComplete, true);
    assert.equal(landed.posts.some((p: any) => p.number === 14), false);
  });

  test("目标楼已缓存/普通进帖：读帖本身不派现拉", async () => {
    const h = gateHarness({});
    seedThread13(h);
    const spawnedBefore = h.spawned.length;
    const data = await h.invoke("getThread", { bbsId: 777 });
    assert.ok(data.posts.some((p: any) => p.number === 13));
    assert.equal(data.fetchPending, false);
    assert.equal(h.spawned.length, spawnedBefore);
  });
});
