import { emptyCharacterCard, type CharacterCard } from "../types/character";
import { tryParseJsonObject } from "../utils/json";

/**
 * SillyTavern 角色卡 JSON 转换。
 * 格式依据：Character Card V2 规范（chara_card_v2），
 * SillyTavern 导出时会把 data 字段同时平铺到根级（V1 兼容副本）。
 */

const V1_FIELDS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
] as const;

const KNOWN_DATA_FIELDS = new Set([
  ...V1_FIELDS,
  "system_prompt",
  "post_history_instructions",
  "creator_notes",
  "tags",
  "alternate_greetings",
  "creator",
  "character_version",
  "extensions",
  // V3 常见字段：有 UI 价值但第一版不单独做 UI，走 extra 保留
]);

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

/**
 * 解析角色卡 JSON 文本。
 * 支持：V1 平铺、V2（chara_card_v2）、V3（chara_card_v3，按超集宽容处理）。
 * data 内字段优先，根级副本兜底；未识别的 data 字段保留到 extra。
 */
export function parseCharacterCard(raw: string): CharacterCard {
  const obj = tryParseJsonObject(raw);
  if (!obj) throw new Error("不是有效的 JSON 文件");

  const card = emptyCharacterCard();
  const data = asRecord(obj.data);

  const pick = (field: string): unknown =>
    field in data ? data[field] : obj[field];

  card.name = asString(pick("name"));
  card.description = asString(pick("description"));
  card.personality = asString(pick("personality"));
  card.scenario = asString(pick("scenario"));
  card.first_mes = asString(pick("first_mes"));
  card.mes_example = asString(pick("mes_example"));
  card.system_prompt = asString(pick("system_prompt"));
  card.post_history_instructions = asString(pick("post_history_instructions"));
  card.creator_notes = asString(pick("creator_notes"));
  card.creator = asString(pick("creator"));
  card.character_version = asString(pick("character_version"));
  card.tags = asStringArray(pick("tags"));
  card.alternate_greetings = asStringArray(pick("alternate_greetings"));
  card.extensions = asRecord(data.extensions);

  // 未知字段保留（含 V3 的 nickname / assets / character_book 等）
  for (const [key, value] of Object.entries(data)) {
    if (!KNOWN_DATA_FIELDS.has(key)) card.extra[key] = value;
  }

  return card;
}

/**
 * 构建可导出的 SillyTavern 角色卡 JSON 对象。
 * 采用 V2 双写格式：根级平铺（V1 兼容）+ 完整 data，
 * 与 SillyTavern 自身导出一致，兼容性最好。
 */
export function buildCharacterCardJson(card: CharacterCard): Record<string, unknown> {
  // 编辑态的 tags / 备选开场白可能含空项（逗号分隔输入的中间态），导出时清理
  const tags = card.tags.map((t) => t.trim()).filter(Boolean);
  const greetings = card.alternate_greetings.filter((g) => g.trim());

  const data: Record<string, unknown> = {
    name: card.name,
    description: card.description,
    personality: card.personality,
    scenario: card.scenario,
    first_mes: card.first_mes,
    mes_example: card.mes_example,
    creator_notes: card.creator_notes,
    system_prompt: card.system_prompt,
    post_history_instructions: card.post_history_instructions,
    alternate_greetings: greetings,
    tags,
    creator: card.creator,
    character_version: card.character_version,
    extensions: card.extensions,
    ...card.extra,
  };

  return {
    spec: "chara_card_v2",
    spec_version: "2.0",
    ...data,
    data,
  };
}

/** 供「查看JSON」与导出文件使用 */
export function characterCardToJsonText(card: CharacterCard): string {
  return JSON.stringify(buildCharacterCardJson(card), null, 2);
}
