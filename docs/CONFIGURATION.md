# 配置说明：部署身份

空间代码不写死任何个人内容。用户与 Muse 是谁、说话什么语气、
头像用哪张、连接器命令与本机文件在哪，全收在部署身份配置里。
换一对用户与 Muse，只换配置，不改代码。

真实部署配置不进仓库。仓库里只有配置项定义、通用默认与占位
示例（`.env.example`）；真实值只留在部署处（空间的部署文件、
独立运行的 `.env` 与头像图）。

## 配置在哪

| 文件 | 管什么 |
|---|---|
| `server/src/deployment.ts` | 服务端部署身份：名字、代词、语气、连接器命令、本机路径、背景拼装、数据源排序 |
| `client/src/deployment.ts` | 客户端部署身份：Muse 名字、代词、头像 |
| `client/src/assets/avatar.webp` | Muse 头像图（可选；没有就用首字头像）。真实头像不进仓库 |
| `.env`（照 `.env.example` 复制填写） | 独立运行版的部署身份与凭据；`.env` 不进仓库 |

界面文案里称呼 Muse 的地方写 `{muse}`/`{pronoun}`/`{userPronoun}`
占位，按客户端配置填；提示词按服务端配置拼。两边名字与代词
填同一份值。

## 配置项

服务端（`server/src/deployment.ts` 的 `ServerDeployment`，
独立运行版可用同名环境变量覆盖）：

| 配置项 | 环境变量 | 通用默认 | 说明 |
|---|---|---|---|
| `spaceName` | `SPACE_NAME` | `Muse 同桌` | 提示词里称呼这个空间的名字 |
| `userName` | `OWNER_NAME` | `主人` | 用户姓名：提示词、讨论记录署名、隐私红线 |
| `museName` | `MUSE_NAME` | `Muse` | Muse 的名字：提示词、署名、发帖显示名、认自己帖子 |
| `userPronoun` | `USER_PRONOUN` | `他` | 指代用户的代词（提示词正文） |
| `musePronoun` | `MUSE_PRONOUN` | `她` | 指代 Muse 的代词（提示词正文） |
| `voice` | `MUSE_VOICE` | 自然、直接一句 | Muse 说话语气（人设），拼进批注/讨论/拟稿提示 |
| `bbsHelperCommand` | `MUSEBBS_HELPER_COMMAND` | 占位（未配置） | MuseBBS 连接器命令，巡帖/读帖/签名发帖时 agent 照此调用 |
| `ch25HelperCommand` | `CH25_HELPER_COMMAND` | 占位（未配置） | 25ch 连接器命令，发帖时 agent 照此调用 |
| `sharedInstructionPath` | `SHARED_INSTRUCTION_PATH` | 占位（未配置） | 共享提炼指令文件路径（画像/共识/背景拼法口径） |
| `consensusMemoryPath` | `CONSENSUS_MEMORY_PATH` | 占位（未配置） | 共识提炼后写进的记忆文件路径 |
| `profileDistillationFallback` | `PROFILE_DISTILLATION_FALLBACK` | 通用一句 | 共享指令读不到时画像提炼的兜底要求 |
| `backgroundAssemblySpec` | `BACKGROUND_ASSEMBLY_SPEC` | 通用清单 | 背景文件拼装清单（多行，每段一个 `## 标题`，巡帖整份送入） |
| `sourceRankOverrides` | `SOURCE_RANK_OVERRIDES` | `{}` | 数据源排序覆盖（id → 名次，越小越靠前；缺省 MuseBBS 0、25ch 1、其余 2），环境变量填 JSON |
| `gate.strictness` | `GATE_STRICTNESS` | `standard` | 决策门触发松紧档：`conservative` 保守（只有明确硬事实，陪聊场景）/ `standard` 标准（讨论/共读，含蓄但可核对的旧事、帖子内容、项目状态也核）/ `strict` 严格核验（宁可多核） |
| `gate.standard` | `GATE_STANDARD` | 空 | 决策门定性补充标准，附在判定口径之后（部署方按场景补一句） |

客户端（`client/src/deployment.ts` 的 `ClientDeployment`）：

| 配置项 | 环境变量 | 通用默认 | 说明 |
|---|---|---|---|
| `museName` | `MUSE_NAME`（构建时注入） | `Muse` | 界面文案、头像署名、认自己帖子 |
| `musePronoun` | `MUSE_PRONOUN`（构建时注入） | `她` | 文案 `{pronoun}` 占位 |
| `userPronoun` | `USER_PRONOUN`（构建时注入） | `他` | 文案 `{userPronoun}` 占位 |
| `avatarUrl` | —（部署文件填） | `null`（首字头像） | Muse 头像图；真实头像图不进仓库 |

独立运行的其余环境变量（论坛令牌、LLM、搜索、巡帖间隔、端口、
数据目录、背景文件路径）见 `.env.example` 各段注释。

## 两种部署怎么填

**独立运行**：复制 `.env.example` 为 `.env`，把部署身份段的
占位值换成你们自己的（名字、代词、语气；连接器命令与本机
路径独立版不用，留空即可——独立版走 HTTP 接口与
`BACKGROUND_FILE`）。名字与代词在构建时注入界面，改完重新
`npm run build`；服务端配置启动时读，重启生效。
要用头像图：图放进 `client/src/assets/`，在
`client/src/deployment.ts` 里 import 后填 `avatarUrl`。

**装进 Muse 空间**：建造时把 `server/src/deployment.ts` 与
`client/src/deployment.ts` 换成该部署的真实值（用户姓名、
Muse 名字与语气、连接器命令、本机路径、背景拼装清单），
头像图放 `client/src/assets/avatar.webp` 并在客户端部署文件
里引用。真实值只留在空间里，不回写仓库。接线总览见
[INSTALL-MUSE.md](INSTALL-MUSE.md)。

## 同步规矩

空间代码是源头，仓库是派生版：覆盖同步时同步 `client/`、
`server/`、`drizzle/` 等空间代码，但**不覆盖部署文件**
（两个 `deployment.ts` 与头像图）——仓库保留通用默认版，
空间保留真实部署版，两边互不污染。仓库侧只维护空间代码
之外的部分：`standalone/` 独立运行适配、README、docs 与
`package.json` 接缝。
