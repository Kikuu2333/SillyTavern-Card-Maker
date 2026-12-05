import { emptyCharacterCard, type CharacterCard } from "../types/character";
import { asRecord, tryParseJsonObject } from "../utils/json";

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
]);

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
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
  if (!V1_FIELDS.some((field) => typeof data[field] === "string" || typeof obj[field] === "string") &&
      !(["chara_card_v2", "chara_card_v3"].includes(String(obj.spec)) && obj.data === data)) {
    throw new Error("JSON 中没有可识别的角色卡字段。");
  }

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
  card.extensions = asRecord(pick("extensions"));

  // 正常字段优先。V2 降级时保存的 V3 字段在再次导入时恢复。
  const restored = asRecord(card.extensions[V3_FIELDS_EXTENSION]);
  card.extra = Object.fromEntries([
    ...V3_ONLY_FIELDS.filter((key) => key in restored).map((key) => [key, restored[key]]),
    ...Object.entries(data).filter(([key]) => !KNOWN_DATA_FIELDS.has(key)),
  ]);
  if (!("character_book" in data) && obj.character_book !== undefined) card.extra.character_book = obj.character_book;
  return card;
}

export type CharacterCardVersion = "v2" | "v3";
export const V2_FALLBACK_NOTE = "此 PNG 同时包含 Character Card V3 数据。请使用支持 V3 的客户端读取完整功能。";
const V3_ONLY_FIELDS = [
  "assets", "nickname", "creator_notes_multilingual", "source", "group_only_greetings",
  "creation_date", "modification_date",
] as const;
const V3_FIELDS_EXTENSION = "stcm/ccv3_fields";

export function characterV2LossFields(card: CharacterCard): string[] {
  return V3_ONLY_FIELDS.filter((key) => {
    const value = card.extra[key];
    return value !== undefined && (key !== "group_only_greetings" || !Array.isArray(value) || value.length > 0);
  });
}

export function characterEmbeddedAssetPaths(card: CharacterCard): Set<string> {
  const assets: unknown[] = Array.isArray(card.extra.assets) ? card.extra.assets : [];
  return new Set(assets.flatMap((asset) => {
    const { uri } = asRecord(asset);
    return typeof uri === "string" && uri.startsWith("__asset:") ? [uri.slice("__asset:".length)] : [];
  }));
}

/** V2 保留根级兼容副本，V3 使用规范定义的外层结构。 */
export function buildCharacterCardJson(
  card: CharacterCard,
  version: CharacterCardVersion = "v2",
  book: { value: unknown } = { value: card.extra.character_book },
): Record<string, unknown> {
  const { character_book: _original, ...extra } = card.extra;
  const extensions = { ...card.extensions };
  const data: Record<string, unknown> = {
    ...extra,
    name: card.name,
    description: card.description,
    personality: card.personality,
    scenario: card.scenario,
    first_mes: card.first_mes,
    mes_example: card.mes_example,
    creator_notes: card.creator_notes,
    system_prompt: card.system_prompt,
    post_history_instructions: card.post_history_instructions,
    alternate_greetings: card.alternate_greetings.filter((greeting) => greeting.trim()),
    tags: card.tags.map((tag) => tag.trim()).filter(Boolean),
    creator: card.creator,
    character_version: card.character_version,
    extensions,
    ...(book.value !== undefined && { character_book: book.value }),
  };

  if (version === "v3") {
    data.group_only_greetings = asStringArray(data.group_only_greetings);
    return { spec: "chara_card_v3", spec_version: "3.0", data };
  }

  const retained = Object.fromEntries(V3_ONLY_FIELDS.filter((key) => key in data).map((key) => [key, data[key]]));
  if (Object.keys(retained).length) {
    extensions[V3_FIELDS_EXTENSION] = { ...asRecord(extensions[V3_FIELDS_EXTENSION]), ...retained };
    for (const key of V3_ONLY_FIELDS) delete data[key];
  }
  return { ...data, spec: "chara_card_v2", spec_version: "2.0", data };
}

export function characterCardToJsonText(card: CharacterCard): string {
  return JSON.stringify(buildCharacterCardJson(card), null, 2);
}
