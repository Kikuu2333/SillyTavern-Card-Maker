import type { ApiProfile } from "./types";

export const CONTEXT_LABELS = {
  system: "系统提示词",
  skill: "Skill",
  attachment: "手动附件",
  workspace: "工作区文件",
  linked: "自动联动资料",
  manual: "手动世界书参考",
  target: "精准修改目标",
  precision: "精准修改参考",
  structure: "世界书目录与条目标识",
  history: "聊天历史",
  input: "当前用户输入",
  other: "其他（编辑内容、消息格式等）",
} as const;

export type ContextCategory = keyof typeof CONTEXT_LABELS;
export interface ContextPart {
  category: ContextCategory;
  text: string;
}

export interface ContextBudget {
  input: number;
  outputReserve: number;
  window: number;
  excess: number;
  categories: { category: ContextCategory; tokens: number }[];
}

export const DEFAULT_CONTEXT_WINDOW = 128000;
export const DEFAULT_OUTPUT_RESERVE = 4096;

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

function estimateWeight(text: string) {
  let wide = 0;
  let units = 0;
  cjk.lastIndex = 0;
  for (let match = cjk.exec(text); match; match = cjk.exec(text)) {
    wide++;
    units += match[0].length;
  }
  return wide * 0.9 + (text.length - units) / 4;
}

export function estimateContext(
  profile: ApiProfile,
  model: string,
  outputReserve: number,
  system: ContextPart[],
  messages: ContextPart[][],
): ContextBudget {
  const weights = new Map<ContextCategory, number>();
  for (const parts of [system, ...messages]) {
    for (const { category, text } of parts) {
      weights.set(category, (weights.get(category) ?? 0) + estimateWeight(text));
    }
  }
  // 服务商的消息封装、角色和回复起始标记也会占用上下文。
  weights.set("other", (weights.get("other") ?? 0) + (messages.length + 1) * 4 + 2);
  const categories = [...weights]
    .map(([category, weight]) => ({ category, tokens: Math.ceil(weight) }))
    .filter(({ tokens }) => tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);
  const input = categories.reduce((total, { tokens }) => total + tokens, 0);
  const window = [profile.modelContextTokens?.[model], profile.contextTokens]
    .find((tokens): tokens is number => typeof tokens === "number" && Number.isFinite(tokens) && tokens > 0)
    ?? DEFAULT_CONTEXT_WINDOW;
  return { input, outputReserve, window, excess: Math.max(0, input + outputReserve - window), categories };
}

export function contextWarning(budget: ContextBudget): string {
  const n = (value: number) => value.toLocaleString("zh-CN");
  return [
    "预计超出模型上下文窗口（Token 为估算值）。",
    "",
    `模型上下文容量：${n(budget.window)} Token`,
    `预计输入占用：${n(budget.input)} Token`,
    `输出预留：${n(budget.outputReserve)} Token`,
    `预计超出：${n(budget.excess)} Token`,
    "",
    "主要占用来源",
    ...budget.categories.slice(0, 4).map(({ category, tokens }) => `${CONTEXT_LABELS[category]}：${n(tokens)} Token`),
    "",
    "取消可返回调整资料和设置。确定将按当前内容继续发送。",
  ].join("\n");
}
