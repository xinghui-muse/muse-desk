// 独立运行的模型接口：OpenAI 兼容 chat completions。
// 凭据走环境变量（LLM_BASE_URL / LLM_API_KEY / LLM_MODEL），
// 与旧仓库 .env.example 同名。没配 LLM_API_KEY 时照实报错，
// 不装有模型。

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export interface ChatTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export function llmConfigured(): boolean {
  return Boolean(process.env.LLM_API_KEY);
}

export async function chatComplete(
  messages: ChatMessage[],
  opts: { tools?: ChatTool[]; timeoutMs?: number; json?: boolean } = {},
): Promise<ChatMessage> {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    throw new Error("LLM_API_KEY 未配置：独立版的模型调用需要自备 OpenAI 兼容接口凭据");
  }
  const base = (process.env.LLM_BASE_URL || "https://api.deepseek.com/v1").replace(/\/$/, "");
  const model = process.env.LLM_MODEL || "deepseek-chat";
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages,
      ...(opts.tools?.length ? { tools: opts.tools } : {}),
      ...(opts.json ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 180_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`LLM 接口 ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: ChatMessage }>;
  };
  const message = data.choices?.[0]?.message;
  if (!message) throw new Error("LLM 接口没有返回 message");
  return message;
}

// ctx.inference.complete 的独立版实现：schema 形状写进 system，
// 要求只回 JSON，回来用同一 schema 校验。
export async function inferenceComplete<T>(
  prompt: string,
  opts: {
    schema: { parse: (v: unknown) => T; shape?: Record<string, unknown> };
    system?: string;
    timeout_secs?: number;
  },
): Promise<T> {
  const keys = opts.schema.shape ? Object.keys(opts.schema.shape) : [];
  const system = [
    opts.system ?? "",
    `只输出一个 JSON 对象${keys.length ? `，字段：${keys.join("、")}` : ""}，不要 markdown 代码块，不要解释。`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const message = await chatComplete(
    [
      { role: "system", content: system },
      { role: "user", content: prompt },
    ],
    { json: true, timeoutMs: (opts.timeout_secs ?? 180) * 1000 },
  );
  const text = (message.content ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  return opts.schema.parse(JSON.parse(text));
}
