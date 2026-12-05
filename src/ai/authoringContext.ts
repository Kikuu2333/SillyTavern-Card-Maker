import type { Link, LinkRef, Skill } from "../storage/workspace";
import type { CharacterCard } from "../types/character";
import type { Preset } from "../types/preset";
import type { WorldBook, WorldBookEntry } from "../types/worldbook";
import { resolveWorldBookReferences, type WorldBookReferences } from "../features/chat/worldBookReferences";
import type { ContextPart } from "./contextBudget";
import { indexWorldBook } from "../features/worldbook/folders";
import type { WorldBookAuthoringOptions } from "../features/worldbook/aiOperations";

export type InjectionMode = "full" | "custom" | "off";
export type EntryLimits = { mode: InjectionMode; count: number; length: number };
export type CharacterLimits = { mode: InjectionMode; description: number; personality: number };
export interface LinkInjection {
  worldbook: EntryLimits;
  character: CharacterLimits;
  preset: EntryLimits;
}

export interface PrecisionReferences {
  mode: InjectionMode | "manual";
  count: number;
  length: number;
  selection: WorldBookReferences;
}

export const DEFAULT_LINK_INJECTION: LinkInjection = {
  worldbook: { mode: "custom", count: 15, length: 120 },
  character: { mode: "custom", description: 300, personality: 150 },
  preset: { mode: "custom", count: 10, length: 80 },
};

export const DEFAULT_PRECISION_LIMITS = { mode: "custom" as const, count: 30, length: 120 };

function nonnegativeInt(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function injectionMode(value: unknown): InjectionMode {
  return value === "full" || value === "off" ? value : "custom";
}

export function normalizeEntryLimits(value: Partial<EntryLimits> | undefined, defaults: EntryLimits): EntryLimits {
  return {
    mode: injectionMode(value?.mode),
    count: nonnegativeInt(value?.count, defaults.count),
    length: nonnegativeInt(value?.length, defaults.length),
  };
}

export function normalizeLinkInjection(value?: Partial<LinkInjection>): LinkInjection {
  return {
    worldbook: normalizeEntryLimits(value?.worldbook, DEFAULT_LINK_INJECTION.worldbook),
    preset: normalizeEntryLimits(value?.preset, DEFAULT_LINK_INJECTION.preset),
    character: {
      mode: injectionMode(value?.character?.mode),
      description: nonnegativeInt(value?.character?.description, DEFAULT_LINK_INJECTION.character.description),
      personality: nonnegativeInt(value?.character?.personality, DEFAULT_LINK_INJECTION.character.personality),
    },
  };
}

export function findLinks(self: LinkRef | undefined, links: Link[]) {
  if (!self) return [];
  const matches = (ref: LinkRef) => ref.kind === self.kind && ref.id === self.id;
  return links.flatMap(({ a, b }) => a.kind === b.kind ? [] : matches(a) ? [b] : matches(b) ? [a] : []);
}

export interface AuthoringSources {
  books: readonly WorldBook[];
  cards: readonly CharacterCard[];
  presets: readonly Preset[];
  links: LinkRef[];
  injection: LinkInjection;
  skills: Skill[];
  workspace: string;
}

interface ReferenceEntry {
  entry: WorldBookEntry;
  book: WorldBook;
  category: "manual" | "precision" | "linked";
  limit?: number;
}

function entryKey(book: WorldBook, entry: WorldBookEntry) {
  return JSON.stringify([book.id, entry.id]);
}

function entryContent(entry: WorldBookEntry, limit?: number) {
  return {
    name: entry.name,
    keys: entry.keys,
    secondaryKeys: entry.secondaryKeys,
    content: limit === undefined ? entry.content : entry.content.slice(0, limit),
  };
}

function limitedEntries<T>(items: T[], limits: EntryLimits) {
  return limits.mode === "custom" ? items.slice(0, limits.count) : items;
}

function linkedCharacter(card: CharacterCard, limits: CharacterLimits) {
  const description = limits.mode === "custom" ? card.description.slice(0, limits.description) : card.description;
  const personality = limits.mode === "custom" ? card.personality.slice(0, limits.personality) : card.personality;
  const setting = limits.mode === "full" ? {
    scenario: card.scenario,
    first_mes: card.first_mes,
    mes_example: card.mes_example,
    alternate_greetings: card.alternate_greetings,
    system_prompt: card.system_prompt,
    post_history_instructions: card.post_history_instructions,
  } : {};
  return `【联动角色卡】\n${JSON.stringify({ name: card.name, description, personality, ...setting })}`;
}

export function buildAuthoringContext(
  sources: AuthoringSources,
  options: {
    manual?: WorldBookReferences;
    editable?: WorldBook;
    editableBodies?: WorldBookAuthoringOptions["bodies"];
    precision?: { book: WorldBook; target: WorldBookEntry; settings: PrecisionReferences };
  } = {},
): ContextPart[] {
  const parts: ContextPart[] = [];
  if (sources.workspace) parts.push({ category: "workspace", text: sources.workspace });
  if (sources.skills.length) parts.push({
    category: "skill",
    text: "\n\n【已启用的 Skill】\n" + sources.skills.map((skill) => `《${skill.name}》\n${skill.content}`).join("\n\n"),
  });

  const refs = new Map<string, ReferenceEntry>();
  const { editable, precision } = options;
  const targetKey = precision ? entryKey(precision.book, precision.target) : undefined;
  const add = (book: WorldBook, entries: WorldBookEntry[], category: ReferenceEntry["category"], limit?: number) => {
    for (const entry of entries) {
      const key = entryKey(book, entry);
      if (key !== targetKey && !refs.has(key)) refs.set(key, { book, entry, category, limit });
    }
  };

  // 用户手选始终保留全文，优先于任何自动截取。
  if (options.manual) {
    for (const { book, entries } of resolveWorldBookReferences(sources.books, options.manual)) add(book, entries, "manual");
  }
  if (precision) {
    const { book, target, settings } = precision;
    if (settings.mode === "manual") {
      for (const range of resolveWorldBookReferences(sources.books, { ...settings.selection, mode: "manual" })) {
        add(range.book, range.entries, "precision");
      }
    } else if (settings.mode !== "off") {
      const entries = book.entries.filter((entry) => entry.id !== target.id);
      if (settings.mode === "full") add(book, entries, "precision");
      else add(book, entries.slice(0, settings.count), "precision", settings.length);
    }
  }

  const seenLinks = new Set<string>();
  const injection = sources.injection;
  for (const { kind, id } of sources.links) {
    const key = JSON.stringify([kind, id]);
    if (seenLinks.has(key) || injection[kind].mode === "off") continue;
    seenLinks.add(key);
    if (kind === "worldbook") {
      const book = sources.books.find((item) => item.id === id);
      if (book) {
        const limit = injection.worldbook;
        for (const entry of limitedEntries(book.entries, limit)) {
          const existing = refs.get(entryKey(book, entry));
          if (existing?.limit !== undefined && (limit.mode === "full" || limit.length > existing.limit)) {
            refs.set(entryKey(book, entry), { ...existing, limit: limit.mode === "full" ? undefined : limit.length });
          } else {
            add(book, [entry], "linked", limit.mode === "custom" ? limit.length : undefined);
          }
        }
      }
    } else if (kind === "character") {
      const card = sources.cards.find((item) => item.id === id);
      if (card) parts.push({ category: "linked", text: "\n\n" + linkedCharacter(card, injection.character) });
    } else {
      const preset = sources.presets.find((item) => item.id === id);
      if (!preset) continue;
      const limit = injection.preset;
      const prompts = limitedEntries(preset.prompts.filter((prompt) => !prompt.marker), limit);
      if (prompts.length) parts.push({
        category: "linked",
        text: `\n\n【联动预设：${preset.name || "未命名"}】\n` + prompts.map(({ name, role, content }) =>
          JSON.stringify({ name, role, content: limit.mode === "custom" ? content.slice(0, limit.length) : content }),
        ).join("\n"),
      });
    }
  }

  // 普通世界书聊天中的表单数据仍按原有身份编辑。手选同一条目时原地提供全文。
  if (editable) {
    const entries: Record<"other" | "manual", string[]> = { other: [], manual: [] };
    for (const entry of editable.entries) {
      const key = entryKey(editable, entry);
      const manual = refs.get(key)?.category === "manual";
      refs.delete(key);
      if (!manual && options.editableBodies === "manual") continue;
      entries[manual ? "manual" : "other"].push(JSON.stringify({
        id: entry.id, name: entry.name, keys: entry.keys, secondaryKeys: entry.secondaryKeys,
        content: manual || options.editableBodies === "full" || entry.content.length <= 2000
          ? entry.content : entry.content.slice(0, 2000) + "…",
        enabled: entry.enabled, constant: entry.constant, order: entry.order,
      }));
    }
    for (const category of ["other", "manual"] as const) {
      if (entries[category].length) parts.push({
        category,
        text: `\n\n【当前世界书表单条目${category === "manual" ? "（手选全文）" : ""}】\n[${entries[category].join(",\n")}]`,
      });
    }
  }

  const grouped = new Map<string, { book: WorldBook; category: ReferenceEntry["category"]; lines: string[] }>();
  for (const { book, entry, category, limit } of refs.values()) {
    const key = JSON.stringify([book.id, category]);
    const group = grouped.get(key);
    const line = JSON.stringify(entryContent(entry, limit));
    if (group) group.lines.push(line);
    else grouped.set(key, { book, category, lines: [line] });
  }
  const titles = { linked: "联动世界书", manual: "手选世界书参考", precision: "精准修改参考" };
  for (const { book, category, lines } of grouped.values()) {
    parts.push({ category, text: `\n\n【${titles[category]}：${book.name || "未命名"}（仅供参考）】\n${lines.join("\n")}` });
  }
  return parts;
}

export function worldBookInventory(book: WorldBook): ContextPart {
  const index = indexWorldBook(book);
  const folders = book.folders.map(({ id, name, parentId }) => ({
    id, name, parentId, path: index.folderPath(id).map((folder) => folder.name),
  }));
  const entries = book.entries.map(({ id, name, folderId }) => ({ id, name, folderId }));
  return {
    category: "structure",
    text: "\n\n【本次可编辑世界书的 ID 清单】\n" + JSON.stringify({ bookId: book.id, name: book.name, folders, entries }),
  };
}

export function buildWorldBookPrecisionContext(
  sources: AuthoringSources,
  book: WorldBook,
  target: WorldBookEntry,
  settings: PrecisionReferences,
  instruction: string,
): { system: ContextPart[]; messages: { role: "user"; content: ContextPart[] }[] } {
  const targetText = JSON.stringify({
    ...entryContent(target), enabled: target.enabled, constant: target.constant, selective: target.selective,
    order: target.order, position: target.position,
  });
  return {
    system: [
      {
        category: "system",
        text: '你是 SillyTavern 世界书编辑助手。只修改用户指定目标的正文。其他资料仅供参考。只返回 JSON 对象 {"content":"修改后的完整正文"}。',
      },
      ...buildAuthoringContext(sources, { precision: { book, target, settings } }),
    ],
    messages: [{
      role: "user",
      content: [
        { category: "target", text: `【精准修改目标】\n世界书：${book.name || "未命名"}\n${targetText}` },
        { category: "input", text: `\n\n用户要求：${instruction}` },
      ],
    }],
  };
}
