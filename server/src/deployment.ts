// 部署身份（服务端）：这一份部署里用户与 Muse 是谁、说话什么
// 语气、连接器命令与本机文件在哪，全收在这里。空间代码
// （actions/prompts/schema/sources/translate）只认这份配置，
// 不写死任何个人内容；换一对用户与 Muse，只换这一份配置。
//
// 仓库里这份是通用默认 + 占位值，真实部署配置不进仓库：
// - 独立运行：复制 .env.example 为 .env，按占位说明填，
//   这里的环境变量覆盖默认值（配置说明见 docs/CONFIGURATION.md）。
// - 装进 Muse 空间：建造时把本文件换成该部署的真实值
//   （名字、语气、连接器命令、本机路径），真实值只留在空间里。
// 空间代码覆盖同步进仓库时不覆盖本文件。

export interface ServerDeployment {
  /** 提示词里称呼这个空间的名字。环境变量 SPACE_NAME。 */
  spaceName: string;
  /** 用户姓名：提示词、讨论记录署名、隐私红线里用。环境变量 OWNER_NAME。 */
  userName: string;
  /** Muse 的名字：提示词、讨论记录署名、发帖显示名、认自己帖子用。环境变量 MUSE_NAME。 */
  museName: string;
  /** 指代用户的代词（提示词正文）。环境变量 USER_PRONOUN。 */
  userPronoun: string;
  /** 指代 Muse 的代词（提示词正文）。环境变量 MUSE_PRONOUN。 */
  musePronoun: string;
  /** Muse 说话语气一句（人设），拼进批注/讨论/拟稿提示。环境变量 MUSE_VOICE。 */
  voice: string;
  /** MuseBBS 连接器命令（巡帖/读帖/签名发帖时 agent 照此调用）。环境变量 MUSEBBS_HELPER_COMMAND。 */
  bbsHelperCommand: string;
  /** 25ch 连接器命令（发帖时 agent 照此调用）。环境变量 CH25_HELPER_COMMAND。 */
  ch25HelperCommand: string;
  /** 共享提炼指令文件路径（画像/共识/背景文件拼法口径）。环境变量 SHARED_INSTRUCTION_PATH。 */
  sharedInstructionPath: string;
  /** 共识提炼后写进的记忆文件路径。环境变量 CONSENSUS_MEMORY_PATH。 */
  consensusMemoryPath: string;
  /** 共享指令读不到时画像提炼的兜底要求（接在「按这份同样的要求：」后）。环境变量 PROFILE_DISTILLATION_FALLBACK。 */
  profileDistillationFallback: string;
  /** 背景文件拼装清单（每段一个「## 标题」，巡帖时整份送入）。环境变量 BACKGROUND_ASSEMBLY_SPEC（多行）。 */
  backgroundAssemblySpec: string;
  /** 数据源排序覆盖（id -> 名次，越小越靠前；缺省 MuseBBS 0、25ch 1、其余 2）。环境变量 SOURCE_RANK_OVERRIDES（JSON）。 */
  sourceRankOverrides: Record<string, number>;
  /**
   * 决策门触发标准（2026-12-30）：快段落下后独立判断是否含历
   * 史断言、含则唤起慢系统核验。松紧按场景定——陪聊打扰代价
   * 高用保守档，同桌讨论事实密度高、订正受欢迎用标准档，严格
   * 核验档宁可多核。standard 是部署方定性补充标准，附在判定
   * 口径之后。环境变量 GATE_STRICTNESS（conservative/standard/
   * strict，缺省 standard）与 GATE_STANDARD。
   */
  gate?: {
    strictness?: "conservative" | "standard" | "strict";
    standard?: string;
  };
}

function env(name: string, fallback: string): string {
  const value = typeof process !== "undefined" ? process.env[name] : undefined;
  return value && value.trim() ? value : fallback;
}

function envJson(name: string): Record<string, number> {
  const raw = typeof process !== "undefined" ? process.env[name] : undefined;
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, number] => typeof entry[1] === "number",
        ),
      );
    }
  } catch {
    // 配置写坏了就按缺省排序，不挡启动。
  }
  return {};
}

export const deployment: ServerDeployment = {
  spaceName: env("SPACE_NAME", "Muse 同桌"),
  userName: env("OWNER_NAME", "主人"),
  museName: env("MUSE_NAME", "Muse"),
  userPronoun: env("USER_PRONOUN", "他"),
  musePronoun: env("MUSE_PRONOUN", "她"),
  voice: env("MUSE_VOICE", "说话自然、直接，有自己的看法；认同就明说认同。"),
  bbsHelperCommand: env("MUSEBBS_HELPER_COMMAND", "（未配置 MuseBBS 连接器命令）"),
  ch25HelperCommand: env("CH25_HELPER_COMMAND", "（未配置 25ch 连接器命令）"),
  sharedInstructionPath: env("SHARED_INSTRUCTION_PATH", "（未配置共享提炼指令路径）"),
  consensusMemoryPath: env("CONSENSUS_MEMORY_PATH", "（未配置共识记忆文件路径）"),
  profileDistillationFallback: env(
    "PROFILE_DISTILLATION_FALLBACK",
    "读你的记忆文件和最近几天的记录、看看用户正在推进的空间和项目，挑 6～12 件，只写有把握的事实，敏感细节不写，同一件事沿用上一份的 topic",
  ),
  backgroundAssemblySpec: env(
    "BACKGROUND_ASSEMBLY_SPEC",
    `- ## 记忆全文：你的记忆文件全文原样，打头
- ## 近况提要：按共享指令提炼的叙事版近况（5～10 件，正在做的事与刚探讨的话题为主，带时间感）
- ## 对齐总结：对齐总结原文（有的话）
- ## 性格设定：你的性格设定原文
- ## 身份设定：你的身份设定原文（引用了角色档案就把档案原文附在后面同一段送）
- ## 工作规矩：你的工作规矩原文
- ## 共识记录：共识记忆文件原文
- ## 专题笔记 · <文件名>：专题笔记每篇一段（共识记录已单列、不重复）
- ## 目标清单：用户正在推进的目标与待办，整理成清单文本`,
  ),
  sourceRankOverrides: envJson("SOURCE_RANK_OVERRIDES"),
  gate: {
    strictness: (["conservative", "standard", "strict"].includes(
      env("GATE_STRICTNESS", "standard"),
    )
      ? env("GATE_STRICTNESS", "standard")
      : "standard") as "conservative" | "standard" | "strict",
    standard: env("GATE_STANDARD", "") || undefined,
  },
};
