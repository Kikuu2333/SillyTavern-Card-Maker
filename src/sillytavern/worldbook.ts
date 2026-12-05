import { genId } from "../utils/id";
import {
  newWorldBook,
  type WorldBook,
  type WorldBookEntry,
  type EntryPosition,
} from "../types/worldbook";
import { tryParseJsonObject } from "../utils/json";

/**
 * SillyTavern 世界书 JSON 转换。
 * ST 导出格式：{ "name": "...", "entries": { "0": { key, content, disable, order, ... } } }
 * 也兼容数组形式与顶层即数组。
 */

function asStr(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asStrArr(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => (typeof x === "string" ? x : x == null ? "" : String(x)))
    .filter((s) => s !== "");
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
  "name",
  "comment",
  "key",
  "keys",
  "keywords",
  "content",
  "disable",
  "enabled",
  "order",
  "insertion_order",
  "constant",
  "position",
]);

function parseEntry(raw: unknown): WorldBookEntry {
  const o = asRecord(raw);
  const position =
    o.position === 1 || o.position === "after" ? "after" :
      typeof o.position === "number" && Number.isFinite(o.position) && o.position !== 0 ? o.position : "before";
  // 未知字段保留
  const extra = Object.fromEntries(Object.entries(o).filter(([key]) => !KNOWN_ENTRY_FIELDS.has(key)));
  return {
    id: genId(),
    folderId: null,
    name: asStr(o.name ?? o.comment),
    keys: asStrArr(o.key ?? o.keys ?? o.keywords),
    content: asStr(o.content),
    enabled: !(o.disable === true) && o.enabled !== false,
    constant: o.constant === true,
    order: asNum(o.order ?? o.insertion_order, 100),
    position,
    extra,
  };
}

export function parseWorldBook(raw: string): WorldBook {
  const obj = tryParseJsonObject(raw);
  if (!obj) throw new Error("不是有效的 JSON");

  // 兼容顶层即数组
  if (Array.isArray(obj)) {
    return { ...newWorldBook(), entries: obj.map(parseEntry) };
  }

  let rawEntries = obj.entries;
  let list: WorldBookEntry[];
  if (Array.isArray(rawEntries)) {
    list = rawEntries.map(parseEntry);
  } else if (rawEntries && typeof rawEntries === "object") {
    list = Object.values(rawEntries).map(parseEntry);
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

/** 构建 ST 兼容的世界书导出 JSON */
export function buildWorldBookJson(wb: WorldBook): Record<string, unknown> {
  const entries: Record<string, unknown> = {};
  wb.entries.forEach((e, i) => {
    entries[String(i)] = {
      uid: i,
      name: e.name,
      key: e.keys,
      keysecondary: e.extra.keysecondary ?? e.extra.secondary_keys ?? (e.keys.length > 1 ? e.keys.slice(1) : [null]),
      comment: e.name,
      content: e.content,
      disable: !e.enabled,
      order: e.order,
      constant: e.constant,
      position: e.position === "after" ? 1 : e.position === "before" ? 0 : e.position,
      ...e.extra,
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
  if (Array.isArray(o.keys)) patch.keys = asStrArr(o.keys);
  else if (Array.isArray(o.key)) patch.keys = asStrArr(o.key);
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
