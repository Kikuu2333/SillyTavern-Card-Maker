import { genId } from "../utils/id";
import {
  newPreset,
  type Preset,
  type PresetPrompt,
  type PromptRole,
} from "../types/preset";
import { tryParseJsonObject } from "../utils/json";

/**
 * SillyTavern Chat Completion Preset JSON 转换。
 * ST 结构：顶层参数 + prompts[]（含 identifier/marker）+ prompt_order[]（顺序与启用）。
 * 我们读取 prompt_order（character_id 100000 优先）展开为有序列表，
 * 导出时按内部顺序重排 prompts 与 prompt_order；未知字段原样保留。
 */

const KNOWN_TOP = new Set([
  "temperature",
  "top_p",
  "max_tokens",
  "prompts",
  "prompt_order",
  "name",
]);

const KNOWN_PROMPT = new Set([
  "name",
  "role",
  "content",
  "identifier",
  "marker",
]);

function asStr(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function parsePrompt(raw: unknown): PresetPrompt {
  const o = asRecord(raw);
  const marker = o.marker === true || (asStr(o.identifier) === "chatHistory");
  const role = (["system", "user", "assistant"] as const).includes(
    o.role as PromptRole,
  )
    ? (o.role as PromptRole)
    : "system";
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (!KNOWN_PROMPT.has(k)) extra[k] = v;
  }
  return {
    id: genId(),
    identifier: asStr(o.identifier) || genId(),
    name: asStr(o.name),
    role,
    content: asStr(o.content),
    enabled: true, // 顺序/启用由 prompt_order 决定，下面再合并
    marker,
    extra,
  };
}

export function parsePreset(raw: string): Preset {
  const obj = tryParseJsonObject(raw);
  if (!obj) throw new Error("不是有效的 JSON");
  if (!Array.isArray(obj.prompts))
    throw new Error("缺少 prompts 数组，不是有效的 Chat Completion Preset");

  const all = (obj.prompts as unknown[]).map(parsePrompt);

  // prompt_order：优先 character_id === 100000（默认角色），否则第一条
  type OrderItem = { identifier?: unknown; enabled?: unknown };
  let orderList: OrderItem[] | null = null;
  if (Array.isArray(obj.prompt_order)) {
    const orders = obj.prompt_order as Record<string, unknown>[];
    const chosen = orders.find((o) => asRecord(o).character_id === 100000) ?? orders[0];
    if (chosen && Array.isArray(chosen.order))
      orderList = chosen.order as OrderItem[];
  }

  const preset = newPreset();
  preset.name = asStr(obj.name);
  preset.temperature = typeof obj.temperature === "number" ? obj.temperature : null;
  preset.topP = typeof obj.top_p === "number" ? obj.top_p : null;
  preset.maxTokens = typeof obj.max_tokens === "number" ? obj.max_tokens : null;

  if (orderList && orderList.length > 0) {
    const byId = new Map(all.map((p) => [p.identifier, p]));
    const ordered: PresetPrompt[] = [];
    for (const item of orderList) {
      const id = asStr(asRecord(item).identifier);
      const p = byId.get(id);
      if (p) {
        p.enabled = asRecord(item).enabled !== false;
        ordered.push(p);
        byId.delete(id);
      }
    }
    // 不在 order 中的（禁用历史 prompt 等）追加，默认禁用
    for (const p of byId.values()) {
      p.enabled = false;
      ordered.push(p);
    }
    preset.prompts = ordered;
  } else {
    preset.prompts = all;
  }

  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!KNOWN_TOP.has(k)) extra[k] = v;
  }
  preset.extra = extra;
  if (Array.isArray(obj.prompt_order)) preset.originalPromptOrder = obj.prompt_order;
  return preset;
}

export function buildPresetJson(p: Preset): Record<string, unknown> {
  const prompts = p.prompts.map((prompt) => ({
    name: prompt.name,
    role: prompt.role,
    content: prompt.content,
    identifier: prompt.identifier,
    ...(prompt.marker ? { marker: true } : {}),
    ...prompt.extra,
  }));
  const importedOrder = p.originalPromptOrder ?? [];
  const chosenIndex = importedOrder.findIndex((item) => asRecord(item).character_id === 100000);
  const activeIndex = chosenIndex >= 0 ? chosenIndex : 0;
  const source = asRecord(importedOrder[activeIndex]);
  const oldRows = Array.isArray(source.order) ? source.order.map(asRecord) : [];
  const byIdentifier = new Map(oldRows.map((item) => [item.identifier, item]));
  const order = p.prompts.map((prompt) => ({
    ...byIdentifier.get(prompt.identifier),
    identifier: prompt.identifier,
    enabled: prompt.enabled,
  }));
  const activeOrder = { character_id: 100000, ...source, order };
  const promptOrder = importedOrder.length ? importedOrder.map((item, index) => index === activeIndex ? activeOrder : item) : [activeOrder];
  return {
    ...p.extra,
    name: p.name,
    temperature: p.temperature ?? 1,
    top_p: p.topP ?? 1,
    max_tokens: p.maxTokens ?? 800,
    prompts,
    prompt_order: promptOrder,
  };
}

export function presetToJsonText(p: Preset): string {
  return JSON.stringify(buildPresetJson(p), null, 2);
}

/** AI JSON → prompt patch（modify：按 name 匹配） */
export function promptPatchFromAi(
  raw: Record<string, unknown>,
): {
  name: string;
  patch: Partial<PresetPrompt>;
} {
  const patch: Partial<PresetPrompt> = {};
  if (typeof raw.name === "string") patch.name = raw.name;
  if (typeof raw.content === "string") patch.content = raw.content;
  if (typeof raw.role === "string" && ["system", "user", "assistant"].includes(raw.role))
    patch.role = raw.role as PromptRole;
  if (typeof raw.enabled === "boolean") patch.enabled = raw.enabled;
  const name =
    typeof raw.name === "string" && raw.name
      ? raw.name
      : asStr(raw.match_name) || asStr(raw.target);
  return { name, patch };
}
