import type { RegexAssociation } from "./regex";
import { genId } from "../utils/id";

/**
 * 程序内部的 SillyTavern Chat Completion Preset 模型。
 * 顺序即 prompts 数组顺序（导入时按 prompt_order 展开）。
 */

export type PromptRole = "system" | "user" | "assistant";

export interface PresetPrompt {
  id: string;
  /** ST identifier（导入保留原值，新建生成） */
  identifier: string;
  name: string;
  role: PromptRole;
  content: string;
  enabled: boolean;
  /** 系统 marker（如 chatHistory），不可编辑内容 */
  marker: boolean;
  /** 未知字段保留（system_prompt/injection_position 等），导出写回 */
  extra: Record<string, unknown>;
}

export interface Preset {
  id: string;
  name: string;
  temperature: number | null;
  topP: number | null;
  maxTokens: number | null;
  prompts: PresetPrompt[];
  regexAssociations?: RegexAssociation[];
  embeddedRegexIds?: (string | null)[];
  originalPromptOrder?: unknown[];
  /** 顶层未知字段保留（chat_completion_source 等） */
  extra: Record<string, unknown>;
}

export function newPrompt(): PresetPrompt {
  return {
    id: genId(),
    identifier: genId(),
    name: "",
    role: "system",
    content: "",
    enabled: true,
    marker: false,
    extra: {},
  };
}

export function chatHistoryMarker(): PresetPrompt {
  return {
    id: genId(),
    identifier: "chatHistory",
    name: "Chat History",
    role: "system",
    content: "",
    enabled: true,
    marker: true,
    extra: { marker: true },
  };
}

export function newPreset(): Preset {
  return {
    id: genId(),
    name: "",
    temperature: null,
    topP: null,
    maxTokens: null,
    prompts: [chatHistoryMarker()],
    extra: {},
  };
}
