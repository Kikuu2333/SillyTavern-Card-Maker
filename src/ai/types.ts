import { genId } from "../utils/id";

/** AI 域共享类型 */

export type ProviderType = "openai" | "gemini" | "anthropic";

export const PROVIDER_LABELS: Record<ProviderType, string> = {
  openai: "OpenAI Compatible",
  gemini: "Google Gemini",
  anthropic: "Anthropic Claude",
};

export interface ApiProfile {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  apiKey: string;
  /** 一个配置可对应多个模型；第一个为默认（用于测试连接） */
  models: string[];
  /** 高级参数（需求四十二：默认只暴露这两个） */
  temperature: number | null;
  maxTokens: number | null;
  /** 模型上下文长度（上下文容量显示用，默认 128000） */
  contextTokens: number | null;
  /** 单模型窗口；旧配置继续用 profile 共用窗口。 */
  modelContextTokens?: Record<string, number>;
}

export type FeatureKey = "character" | "worldbook" | "preset" | "regex" | "protocol" | "json";

/** 思考强度（reasoning effort / thinking budget） */
export type ReasoningEffort = "off" | "low" | "medium" | "high";

export const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  off: "关闭",
  low: "低",
  medium: "中",
  high: "高",
};

export function newApiProfile(type: ProviderType = "openai"): ApiProfile {
  const defaults: Record<ProviderType, string> = {
    openai: "https://api.openai.com/v1",
    gemini: "https://generativelanguage.googleapis.com",
    anthropic: "https://api.anthropic.com",
  };
  return {
    id: genId(),
    name: "",
    type,
    baseUrl: defaults[type],
    apiKey: "",
    models: [],
    temperature: null,
    maxTokens: null,
    contextTokens: null,
  };
}

/** 从磁盘读取时的兜底与旧格式迁移（旧 model: string → models: string[]） */
export function normalizeApiProfiles(input: unknown): ApiProfile[] {
  if (!Array.isArray(input)) return [];
  return input.map((raw) => {
    const base = newApiProfile();
    if (!raw || typeof raw !== "object") return base;
    const obj = raw as Record<string, unknown>;
    const legacyModel =
      typeof obj.model === "string" && obj.model.trim() ? [obj.model.trim()] : [];
    const models = Array.isArray(obj.models)
      ? (obj.models as unknown[]).map(String).filter((m) => m.trim())
      : legacyModel;
    const type = (["openai", "gemini", "anthropic"] as const).includes(
      obj.type as ProviderType,
    )
      ? (obj.type as ProviderType)
      : "openai";
    return {
      ...base,
      id: typeof obj.id === "string" && obj.id ? obj.id : base.id,
      name: typeof obj.name === "string" ? obj.name : "",
      type,
      baseUrl: typeof obj.baseUrl === "string" ? obj.baseUrl : base.baseUrl,
      apiKey: typeof obj.apiKey === "string" ? obj.apiKey : "",
      models,
      temperature: typeof obj.temperature === "number" ? obj.temperature : null,
      maxTokens: typeof obj.maxTokens === "number" ? obj.maxTokens : null,
      contextTokens: typeof obj.contextTokens === "number" ? obj.contextTokens : null,
      modelContextTokens: obj.modelContextTokens && typeof obj.modelContextTokens === "object"
        ? Object.fromEntries(Object.entries(obj.modelContextTokens).filter(([, tokens]) =>
          typeof tokens === "number" && Number.isFinite(tokens) && tokens > 0))
        : undefined,
    };
  });
}
