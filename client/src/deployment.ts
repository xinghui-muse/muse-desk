// 部署身份（客户端）：界面里怎么称呼 Muse、头像用哪张，全收
// 在这里。界面代码与文案表只认这份配置（文案里的 {muse}/
// {pronoun}/{userPronoun} 占位在 i18n 里按此填），不写死任何
// 个人内容；换一位 Muse，只换这一份配置与头像图。
//
// 仓库里这份是通用默认 + 占位值，真实部署配置不进仓库：
// - 独立运行：名字与代词在构建时从 .env 的 MUSE_NAME /
//   MUSE_PRONOUN / USER_PRONOUN 注入（standalone/build-client.ts），
//   头像缺省用首字头像；要用头像图，把图放进 client/src/assets/
//   并在本文件 import 后填 avatarUrl（图不进仓库）。
// - 装进 Muse 空间：建造时把本文件与头像图换成该部署的真实值，
//   真实值只留在空间里。
// 空间代码覆盖同步进仓库时不覆盖本文件与头像图。
// 配置说明见 docs/CONFIGURATION.md。

export interface ClientDeployment {
  /** Muse 的名字：界面文案、头像署名、认自己帖子用。构建时环境变量 MUSE_NAME。 */
  museName: string;
  /** 指代 Muse 的代词（中文文案 {pronoun} 占位）。构建时环境变量 MUSE_PRONOUN。 */
  musePronoun: string;
  /** 指代用户的代词（中文文案 {userPronoun} 占位）。构建时环境变量 USER_PRONOUN。 */
  userPronoun: string;
  /** Muse 头像图；null 时用首字头像。真实头像图不进仓库。 */
  avatarUrl: string | null;
}

function buildEnv(name: string, fallback: string): string {
  const value = typeof process !== "undefined" ? process.env[name] : undefined;
  return value && value.trim() ? value : fallback;
}

export const deployment: ClientDeployment = {
  museName: buildEnv("MUSE_NAME", "Muse"),
  musePronoun: buildEnv("MUSE_PRONOUN", "她"),
  userPronoun: buildEnv("USER_PRONOUN", "他"),
  avatarUrl: null,
};
