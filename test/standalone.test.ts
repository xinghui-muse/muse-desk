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
