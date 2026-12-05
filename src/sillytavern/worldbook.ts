import { genId } from "../utils/id";
import {
  getWorldBookSelective,
  newWorldBook,
  normalizeWorldBookKeywords,
  type WorldBook,
  type WorldBookEntry,
  type EntryPosition,
} from "../types/worldbook";
import { tryParseJson } from "../utils/json";

/**
 * SillyTavern 世界书 JSON 转换。
 * ST 导出格式：{ "name": "...", "entries": { "0": { key, content, disable, order, ... } } }
 * 也兼容数组形式与顶层即数组。
 */

function asStr(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asNum(v: unknown, def: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : def;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

const KNOWN_ENTRY_FIELDS = new Set([
  "uid",
  "id",
  "name",
  "comment",
  "key",
  "keys",
  "keywords",
  "keysecondary",
  "secondary_keys",
  "selective",
  "content",
  "disable",
  "enabled",
  "order",
  "insertion_order",
  "constant",
  "position",
]);

function parseEntry(raw: unknown, key?: string): WorldBookEntry {
  const o = asRecord(raw);
  const sourceId = o.uid ?? o.id ?? key;
  const rawPosition = o.position ?? asRecord(o.extensions).position;
  const position =
    rawPosition === 1 || rawPosition === "after" || rawPosition === "after_char" ? "after" :
      typeof rawPosition === "number" && Number.isFinite(rawPosition) && rawPosition !== 0 ? rawPosition : "before";
  const secondaryKeys = normalizeWorldBookKeywords(o.keysecondary ?? o.secondary_keys);
  // 未知字段保留
  const extra = Object.fromEntries(Object.entries(o).filter(([key]) => !KNOWN_ENTRY_FIELDS.has(key)));
  return {
    id: genId(),
    ...(typeof sourceId === "number" || typeof sourceId === "string" ? { sourceId } : {}),
    ...(typeof o.name === "string" && typeof o.comment === "string" && o.name !== o.comment
      ? { sourceComment: o.comment } : {}),
    folderId: null,
    name: asStr(o.name ?? o.comment),
    keys: normalizeWorldBookKeywords(o.key ?? o.keys ?? o.keywords),
    secondaryKeys,
    selective: getWorldBookSelective(o.selective, secondaryKeys),
    content: asStr(o.content),
    enabled: !(o.disable === true) && o.enabled !== false,
    constant: o.constant === true,
    order: asNum(o.order ?? o.insertion_order, 100),
    position,
    extra,
  };
}

export function parseWorldBook(raw: string): WorldBook {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = tryParseJson(raw);
  }
  if (!parsed || typeof parsed !== "object") throw new Error("不是有效的 JSON");

  // 兼容顶层即数组
  if (Array.isArray(parsed)) {
    return { ...newWorldBook(), entries: parsed.map((entry) => parseEntry(entry)) };
  }

  const obj = asRecord(parsed);
  const rawEntries = obj.entries;
  let list: WorldBookEntry[];
  if (Array.isArray(rawEntries)) {
    list = rawEntries.map((entry) => parseEntry(entry));
  } else if (rawEntries && typeof rawEntries === "object") {
    list = Object.entries(rawEntries).map(([key, entry]) => parseEntry(entry, key));
  } else {
    // 单个条目对象
    if ("content" in obj || "key" in obj || "keys" in obj) {
      return { ...newWorldBook(), name: asStr(obj.name), entries: [parseEntry(obj)] };
    } else {
      throw new Error("无法识别的世界书 JSON 结构");
    }
  }

  const { name, entries: _entries, ...extra } = obj;
  return { ...newWorldBook(), name: asStr(name), entries: list, extra };
}

// SillyTavern World Info 的新条目模板。已有的合法控制值优先。
const WORLD_INFO_DEFAULTS = {
  vectorized: false,
  selectiveLogic: 0,
  addMemo: false,
  ignoreBudget: false,
  excludeRecursion: false,
  preventRecursion: false,
  matchPersonaDescription: false,
  matchCharacterDescription: false,
  matchCharacterPersonality: false,
  matchCharacterDepthPrompt: false,
  matchScenario: false,
  matchCreatorNotes: false,
  delayUntilRecursion: 0,
  probability: 100,
  useProbability: true,
  depth: 4,
  outletName: "",
  group: "",
  groupOverride: false,
  groupWeight: 100,
  scanDepth: null,
  caseSensitive: null,
  matchWholeWords: null,
  useGroupScoring: null,
  automationId: "",
  role: 0,
  sticky: null,
  cooldown: null,
  delay: null,
} as const;

const NULLABLE_CONTROLS: Record<string, "number" | "boolean" | "string"> = {
  scanDepth: "number",
  caseSensitive: "boolean",
  matchWholeWords: "boolean",
  useGroupScoring: "boolean",
  sticky: "number",
  cooldown: "number",
  delay: "number",
  probability: "number",
  useProbability: "boolean",
  group: "string",
  groupWeight: "number",
  groupOverride: "boolean",
  vectorized: "boolean",
  excludeRecursion: "boolean",
  preventRecursion: "boolean",
};

const RECURSION_EXTENSION_FIELDS: Record<string, string> = {
  excludeRecursion: "exclude_recursion",
  preventRecursion: "prevent_recursion",
  delayUntilRecursion: "delay_until_recursion",
};

function validWorldInfoValue(key: string, value: unknown, fallback: unknown): boolean {
  if (key === "delayUntilRecursion") {
    // 酒馆也会保存旧版布尔值，华灯的导入器同时接受数字和字符串表示。
    return value === null || typeof value === "boolean" || typeof value === "string" ||
      (typeof value === "number" && Number.isFinite(value));
  }
  if (key === "role" && (value === null || typeof value === "string")) return true;
  if (value === null) return Object.prototype.hasOwnProperty.call(NULLABLE_CONTROLS, key);
  const type = fallback === null ? NULLABLE_CONTROLS[key] : typeof fallback;
  return typeof value === type && (typeof value !== "number" || Number.isFinite(value));
}

export function worldInfoOptions(extra: Record<string, unknown>): Record<string, unknown> {
  const result = Object.fromEntries(Object.entries(extra).filter(([key]) => !KNOWN_ENTRY_FIELDS.has(key)));
  const extensions = asRecord(result.extensions);
  if (result.extensions !== undefined && result.extensions !== null && result.extensions !== extensions) {
    // 华灯从 extensions 读取回退参数时要求对象结构。原值仍保存在编辑器备份中。
    delete result.extensions;
  }
  result.triggers = normalizeWorldBookKeywords(result.triggers);
  for (const [key, fallback] of Object.entries(WORLD_INFO_DEFAULTS)) {
    const value = result[key];
    if (validWorldInfoValue(key, value, fallback)) continue;
    const extensionKey = RECURSION_EXTENSION_FIELDS[key];
    // 避免盖住华灯会读取的递归扩展字段。单边概率设置保持缺省，因为两端的缺省行为不同。
    if (value === undefined &&
      ((extensionKey && Object.prototype.hasOwnProperty.call(extensions, extensionKey)) ||
        (key === "useProbability" && extra.probability !== undefined && extra.probability !== 100) ||
        (key === "probability" && extra.useProbability === true))) continue;
    result[key] = fallback;
  }
  return result;
}

/** 构建 ST 兼容的世界书导出 JSON */
export function buildWorldBookJson(wb: WorldBook): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  wb.entries.forEach((e, i) => {
    entries[String(i)] = {
      ...worldInfoOptions(e.extra),
      uid: i,
      name: e.name,
      key: normalizeWorldBookKeywords(e.keys),
      keysecondary: normalizeWorldBookKeywords(e.secondaryKeys),
      comment: e.sourceComment ?? e.name,
      content: e.content,
      disable: !e.enabled,
      order: asNum(e.order, 100),
      constant: e.constant,
      selective: e.selective,
      position: e.position === "after" ? 1 : e.position === "before" ? 0 : asNum(e.position, 0),
    };
  });
  return { ...wb.extra, name: wb.name ?? "", entries };
}

export function worldBookToJsonText(wb: WorldBook): string {
  return JSON.stringify(buildWorldBookJson(wb), null, 2);
}

/** 从 AI JSON 提取条目（generate / modify 通用） */
export function parseAiEntries(
  obj: Record<string, unknown>,
): { entries: Record<string, unknown>[]; unknown: string[] } {
  const unknown: string[] = [];
  let list: Record<string, unknown>[] = [];
  if (Array.isArray(obj.entries)) {
    list = obj.entries.filter((e) => e && typeof e === "object") as Record<
      string,
      unknown
    >[];
  } else if (obj.entries && typeof obj.entries === "object") {
    list = Object.values(obj.entries).filter(
      (e) => e && typeof e === "object",
    ) as Record<string, unknown>[];
  } else {
    for (const [k] of Object.entries(obj)) {
      if (k === "entries") continue;
      unknown.push(k);
    }
  }
  return { entries: list, unknown };
}

/** 从单条 AI JSON 提取 patch（用于 modify：只取已知字段） */
export function entryPatchFromAi(
  raw: Record<string, unknown>,
): { patch: Partial<WorldBookEntry>; unknownFields: string[] } {
  const patch: Partial<WorldBookEntry> = {};
  const unknown: string[] = [];
  const o = raw;
  if (typeof o.name === "string") patch.name = o.name;
  if (Array.isArray(o.keys)) patch.keys = normalizeWorldBookKeywords(o.keys);
  else if (Array.isArray(o.key)) patch.keys = normalizeWorldBookKeywords(o.key);
  if (typeof o.content === "string") patch.content = o.content;
  if (typeof o.enabled === "boolean") patch.enabled = o.enabled;
  if (typeof o.disable === "boolean") patch.enabled = !o.disable;
  if (typeof o.constant === "boolean") patch.constant = o.constant;
  if (typeof o.order === "number") patch.order = o.order;
  if (o.position === 1 || o.position === "after")
    patch.position = "after" as EntryPosition;
  else if (o.position === 0 || o.position === "before")
    patch.position = "before" as EntryPosition;
  for (const k of Object.keys(o)) {
    if (!["id", "name", "keys", "key", "content", "enabled", "disable", "constant", "order", "position"].includes(k))
      unknown.push(k);
  }
  return { patch, unknownFields: unknown };
}
