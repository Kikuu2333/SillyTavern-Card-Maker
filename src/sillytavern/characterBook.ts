import type { WorldBook, WorldBookEntry } from "../types/worldbook";
import { normalizeWorldBookKeywords } from "../types/worldbook";
import { asRecord } from "../utils/json";
import { parseWorldBook, worldInfoOptions } from "./worldbook";

type Fields = Record<string, unknown>;
type Book = Fields & { entries: Fields[]; extensions: Fields };

export type EmbeddedBookMode = "edited" | "keep" | "merge" | "replace";

const META = "stcm/character_book";
const SETTINGS = ["scan_depth", "token_budget", "recursive_scanning"] as const;
const BOOK_FIELDS = ["name", "description", ...SETTINGS] as const;
const INT_MAX = 2 ** 31 - 1;
const hasOwn = (fields: object, key: string) => Object.prototype.hasOwnProperty.call(fields, key);

// Corresponds to SillyTavern's convertCharacterBook. Group override also has a
// differently named compatibility alias in the current 华灯 card importer.
const ENTRY_OPTIONS = {
  excludeRecursion: "exclude_recursion",
  preventRecursion: "prevent_recursion",
  delayUntilRecursion: "delay_until_recursion",
  displayIndex: "display_index",
  probability: "probability",
  useProbability: "useProbability",
  depth: "depth",
  selectiveLogic: "selectiveLogic",
  outletName: "outlet_name",
  group: "group",
  groupOverride: "group_override",
  groupWeight: "group_weight",
  scanDepth: "scan_depth",
  caseSensitive: "case_sensitive",
  matchWholeWords: "match_whole_words",
  useGroupScoring: "use_group_scoring",
  automationId: "automation_id",
  role: "role",
  vectorized: "vectorized",
  sticky: "sticky",
  cooldown: "cooldown",
  delay: "delay",
  matchPersonaDescription: "match_persona_description",
  matchCharacterDescription: "match_character_description",
  matchCharacterPersonality: "match_character_personality",
  matchCharacterDepthPrompt: "match_character_depth_prompt",
  matchScenario: "match_scenario",
  matchCreatorNotes: "match_creator_notes",
  triggers: "triggers",
  ignoreBudget: "ignore_budget",
} as const;

const CONFIG_TYPES = {
  name: "string", description: "string", scan_depth: "number",
  token_budget: "number", recursive_scanning: "boolean",
} as const;

function withMetadata(extensions: Fields, metadata: Fields): Fields {
  if (Object.keys(metadata).length === 0) return extensions;
  let key = META;
  for (let index = 2; hasOwn(extensions, key); index++) key = META + "/" + index;
  return { ...extensions, [key]: metadata };
}

function numericId(value: unknown): number | undefined {
  const n = typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= INT_MAX ? n : undefined;
}

function positionOf(e: WorldBookEntry): number {
  return e.position === "after" ? 1 : e.position === "before" ? 0 : e.position;
}

function convertEntry(entry: WorldBookEntry, original: Fields = {}): Fields {
  const options = worldInfoOptions(entry.extra);
  const rawExtensions = asRecord(entry.extra.extensions);
  const extensions = { ...rawExtensions };
  const metadata: Fields = {};
  const replaced: Fields = {};
  const normalized: Fields = {};
  const set = (key: string, value: unknown) => {
    if (hasOwn(rawExtensions, key) && rawExtensions[key] !== value) replaced[key] = rawExtensions[key];
    extensions[key] = value;
  };
  for (const [source, target] of Object.entries(ENTRY_OPTIONS)) {
    if (hasOwn(rawExtensions, target) && options[source] === undefined) continue;
    if (hasOwn(rawExtensions, target) && !hasOwn(entry.extra, source)) continue;
    if (options[source] !== undefined) {
      const original = entry.extra[source];
      const value = source === "sticky" && original === true ? 1 : options[source];
      if (hasOwn(entry.extra, source) && !equalValue(original, value)) normalized[source] = original;
      set(target, value);
    }
  }

  const role = extensions.role;
  if (typeof role === "string") {
    const normalized = { system: 0, user: 1, assistant: 2, "0": 0, "1": 1, "2": 2 }[role.toLowerCase()];
    if (typeof normalized === "number") set("role", normalized);
  }
  if (typeof extensions.use_probability === "boolean" && !hasOwn(entry.extra, "useProbability")) {
    if (!hasOwn(rawExtensions, "useProbability")) set("useProbability", extensions.use_probability);
  }
  if (typeof extensions.group_override === "boolean" && !hasOwn(extensions, "group_priority")) {
    set("group_priority", extensions.group_override);
  }
  const position = positionOf(entry);
  set("position", position);
  const standard = ["priority", "use_regex", "useRegex", "id", "extensions"];
  const unknown = Object.fromEntries(Object.entries(entry.extra)
    .filter(([key, value]) => !hasOwn(ENTRY_OPTIONS, key) && !standard.includes(key) && !equalValue(original[key], value)));
  // Preserve nonstandard source options and overridden extension values as source data.
  if (Object.keys(unknown).length) metadata.world_info_fields = unknown;
  if (Object.keys(normalized).length) metadata.normalized_fields = normalized;
  if (Object.keys(replaced).length) metadata.world_info_extensions = replaced;
  if (entry.extra.extensions != null && entry.extra.extensions !== rawExtensions) metadata.original_extensions = entry.extra.extensions;
  const originalId = entry.sourceId ?? entry.extra.id;

  return {
    ...original,
    ...(originalId !== undefined ? { id: originalId } : {}),
    name: entry.name,
    comment: entry.sourceComment ?? entry.name,
    keys: normalizeWorldBookKeywords(entry.keys),
    secondary_keys: normalizeWorldBookKeywords(entry.secondaryKeys),
    enabled: entry.enabled,
    content: entry.content,
    constant: entry.constant,
    selective: entry.selective,
    insertion_order: entry.order,
    ...(typeof entry.extra.priority === "number" && { priority: entry.extra.priority }),
    ...(typeof extensions.case_sensitive === "boolean" && { case_sensitive: extensions.case_sensitive }),
    use_regex: (entry.extra.use_regex ?? entry.extra.useRegex) === true,
    position: position === 0 ? "before_char" : "after_char",
    extensions: withMetadata(extensions, metadata),
  };
}

function convertWorldBook(book: WorldBook, source?: Book): Book {
  const { extensions: original, ...extra } = asRecord(book.extra);
  const fields = Object.fromEntries(BOOK_FIELDS.filter((key) => key !== "name" && typeof extra[key] === CONFIG_TYPES[key])
    .map((key) => [key, extra[key]]));
  const unknown = Object.fromEntries(Object.entries(extra)
    .filter(([key, value]) => !hasOwn(fields, key) && !equalValue(source?.[key], value)));
  const extensions = withMetadata(asRecord(original), {
    ...(Object.keys(unknown).length && { world_info_fields: unknown }),
    ...(original != null && original !== asRecord(original) && { original_extensions: original }),
  });
  return {
    ...source,
    ...fields,
    name: book.name,
    extensions,
    entries: book.entries.map((entry) => convertEntry(entry, source?.entries[entry.embeddedEntryIndex ?? -1])),
  };
}

export function getEmbeddedBook(value: unknown): Book | undefined {
  const book = asRecord(value);
  if (book.entries && typeof book.entries === "object" && !Array.isArray(book.entries)) {
    return convertWorldBook(parseWorldBook(JSON.stringify(book)));
  }
  if (!Array.isArray(book.entries)) return undefined;
  return { ...book, extensions: asRecord(book.extensions), entries: book.entries.map(asRecord) };
}

function normalizeEmbeddedEntry(entry: Fields): Fields {
  const extensions = asRecord(entry.extensions);
  return {
    ...entry,
    keys: Array.isArray(entry.keys) ? entry.keys.filter((key) => typeof key === "string") : [],
    content: typeof entry.content === "string" ? entry.content : "",
    enabled: typeof entry.enabled === "boolean" ? entry.enabled : entry.disable !== true,
    insertion_order: typeof entry.insertion_order === "number" ? entry.insertion_order : 100,
    use_regex: (entry.use_regex ?? entry.useRegex) === true,
    extensions,
  };
}

function groupKeys(extensions: Fields): string[] {
  return ["group", "inclusion_group"].flatMap((key) => {
    const value = extensions[key];
    const values: unknown[] = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
    return values.filter((group): group is string => typeof group === "string")
      .map((group) => group.trim()).filter(Boolean);
  });
}

function equalValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every((key) => hasOwn(b, key) && equalValue((a as Fields)[key], (b as Fields)[key]));
}

export interface EmbeddedBookResult {
  book?: Book;
  originalCount: number;
  selectedCount: number;
  editedCount?: number;
  warnings: string[];
}

export function packageCharacterBook(
  original: unknown,
  selected: readonly WorldBook[],
  mode: EmbeddedBookMode,
  editable?: WorldBook,
): EmbeddedBookResult {
  const existing = getEmbeddedBook(original);
  const unique = [...new Map(selected.map((book) => [book.id, book])).values()]
    .filter(({ id }) => mode === "replace" || id !== editable?.id);
  const result: EmbeddedBookResult = {
    originalCount: existing?.entries.length ?? 0,
    selectedCount: unique.reduce((sum, book) => sum + book.entries.length, 0),
    editedCount: editable?.entries.length,
    warnings: [],
  };
  if (original != null && !existing) result.warnings.push("原内嵌世界书缺少可用的条目列表，无法写入角色卡。原数据仍保存在工作区。");
  const sources: Book[] = [];
  if (mode === "edited" && editable) sources.push(convertWorldBook(editable, existing));
  else if (existing && mode !== "replace") sources.push({ ...existing, entries: existing.entries.map(normalizeEmbeddedEntry) });
  if (!existing || mode !== "keep") sources.push(...unique.map((book) =>
    convertWorldBook(book, book.id === editable?.id ? existing : undefined)));
  if (existing && mode === "replace" && !unique.length) throw new Error("替换原内嵌世界书前，请选择至少一本世界书。");
  if (!sources.length) return result;

  const reservedIds = new Set(sources.flatMap(({ entries }) => entries.map(({ id }) => numericId(id))));
  const allGroups = new Set(sources.flatMap(({ entries }) => entries.flatMap((entry) => groupKeys(asRecord(entry.extensions)))));
  const used = new Set<number>();
  const usedGroups = new Set<string>();
  const entries: Fields[] = [];
  let nextId = 0;
  let changedIds = 0;
  let changedGroups = 0;

  for (const [index, source] of sources.entries()) {
    const groups = new Map<string, string>();
    for (const group of new Set(source.entries.flatMap((entry) => groupKeys(asRecord(entry.extensions))))) {
      if (!usedGroups.has(group)) {
        usedGroups.add(group);
        continue;
      }
      let suffix = index + 1;
      let renamed = group + " [" + suffix + "]";
      while (allGroups.has(renamed)) renamed = group + " [" + (++suffix) + "]";
      allGroups.add(renamed);
      groups.set(group, renamed);
    }
    changedGroups += groups.size;
    for (const entry of source.entries) {
      let id = numericId(entry.id);
      let extensions = asRecord(entry.extensions);
      const metadata: Fields = {};
      if (id === undefined || used.has(id)) {
        while (reservedIds.has(nextId) || used.has(nextId)) nextId++;
        id = nextId++;
      }
      if (entry.id !== undefined && id !== entry.id) {
        metadata.original_id = entry.id;
        changedIds++;
      }
      used.add(id);
      const previousGroups: Fields = {};
      for (const field of ["group", "inclusion_group"]) {
        const value = extensions[field];
        const rewrite = (group: unknown) => typeof group === "string" ? groups.get(group.trim()) ?? group : group;
        const next = typeof value === "string" ? value.split(",").map(rewrite).join(",") :
          Array.isArray(value) ? value.map(rewrite) : value;
        if (!equalValue(value, next)) {
          previousGroups[field] = value;
          extensions = { ...extensions, [field]: next };
        }
      }
      if (Object.keys(previousGroups).length) metadata.original_groups = previousGroups;
      entries.push({ ...entry, id, extensions: withMetadata(extensions, metadata) });
    }
  }

  const [{ entries: _entries, extensions: firstExtensions, ...first }, ...rest] = sources;
  const differingSettings = SETTINGS.filter((key) => rest.some((other) => other[key] !== first[key]));
  const otherConfigs = rest.map(({ entries: _entries, ...config }) => config);
  const otherMetadata = otherConfigs.some(({ name: _name, extensions, ...config }) =>
    Object.keys(config).some((key) => !equalValue(config[key], first[key])) ||
      (Object.keys(extensions).length > 0 && !equalValue(extensions, firstExtensions)));
  const activeSource = first.name ? "「" + first.name + "」" : "首个来源";
  if (differingSettings.length) result.warnings.push(
    "整书配置存在差异（" + differingSettings.join("、") + "）。运行时沿用" + activeSource + "的值或缺省设置。其他来源的设置保存在扩展中。",
  );
  if (otherMetadata) result.warnings.push("其他来源的书级说明及扩展在合并后仅作为来源数据保留。");
  if (changedGroups) result.warnings.push("已区分 " + changedGroups + " 处跨书重名分组，避免合并后互相竞争。");
  if (changedIds) {
    result.warnings.push("有冲突或不兼容的条目 ID 已转换为独立数字，原值保存在扩展中。");
  }
  if (entries.some((entry) => Number.isFinite(entry.insertion_order) && !Number.isInteger(entry.insertion_order))) {
    result.warnings.push("保留了小数注入顺序。华灯当前会回退到可解析的优先级或默认值。");
  }
  if (entries.some(({ keys, secondary_keys, use_regex }) => use_regex !== true &&
    [...normalizeWorldBookKeywords(keys), ...normalizeWorldBookKeywords(secondary_keys)]
      .some((key) => /^\/.+\/[a-z]*$/i.test(key)))) {
    result.warnings.push("保留了 SillyTavern 的斜线正则关键词。仅支持 V3 全条目正则开关的客户端可能按普通文字匹配。");
  }

  result.book = {
    ...first,
    entries,
    extensions: withMetadata(firstExtensions, otherConfigs.length ? { additional_sources: otherConfigs } : {}),
  };
  return result;
}

/** 显式创建可编辑副本。原内嵌书继续保存在角色卡中。 */
export function extractCharacterBook(value: unknown, fallbackName: string): WorldBook {
  const book = getEmbeddedBook(value);
  if (!book) throw new Error("此角色卡没有可提取的内嵌世界书。");
  const entries = book.entries.map((entry) => {
    const extensions = asRecord(entry.extensions);
    const controls = Object.fromEntries(Object.entries(ENTRY_OPTIONS).flatMap(([key, mapped]) =>
      hasOwn(extensions, mapped) ? [[key, extensions[mapped]]] : []));
    return {
      ...entry,
      ...controls,
      uid: entry.id,
      name: entry.name ?? entry.comment,
      comment: entry.comment,
      key: entry.keys,
      keysecondary: entry.secondary_keys,
      content: entry.content,
      disable: entry.enabled === false,
      constant: entry.constant,
      selective: entry.selective === true,
      order: entry.insertion_order,
      position: extensions.position ?? (entry.position === "before_char" ? 0 : 1),
      ...(entry.priority !== undefined && { priority: entry.priority }),
      ...(entry.use_regex !== undefined && { use_regex: entry.use_regex }),
      ...(entry.case_sensitive !== undefined && controls.caseSensitive === undefined && { caseSensitive: entry.case_sensitive }),
      extensions,
    };
  });
  const editable = parseWorldBook(JSON.stringify({ ...book, name: book.name || fallbackName, entries }));
  return {
    ...editable,
    entries: editable.entries.map((entry, embeddedEntryIndex) => ({ ...entry, embeddedEntryIndex })),
  };
}
