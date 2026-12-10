import { genId } from "../utils/id";

/**
 * 程序内部的世界书模型。
 * 与 SillyTavern 世界书 JSON 的转换见 sillytavern/worldbook.ts。
 */

export type EntryPosition = "before" | "after" | number;

export type FolderId = string | null;

export interface WorldBookFolder {
  id: string;
  parentId: FolderId;
  name: string;
}

export interface WorldBookEntry {
  id: string;
  /** 导入文件的条目标识和独立备注。编辑器仍用自己的稳定 ID。 */
  sourceId?: number | string;
  outputProtocolIds?: string[];
  sourceComment?: string;
  /** 原卡内嵌条目的位置，供重新封装时保留客户端专有字段。 */
  embeddedEntryIndex?: number;
  folderId: FolderId;
  /** 同目录内的编辑器显示顺序。未指定时沿用底层条目顺序，排在显式排序的条目之后。 */
  displayOrder?: number;
  name: string;
  keys: string[];
  secondaryKeys: string[];
  selective: boolean;
  content: string;
  enabled: boolean;
  constant: boolean;
  order: number;
  position: EntryPosition;
  /** 导入时未识别的字段，原样保留，导出时写回（需求六十五） */
  extra: Record<string, unknown>;
}

export interface WorldBook {
  id: string;
  embeddedFromCardId?: string;
  name: string;
  /** 同级文件夹以数组中的相对顺序显示。 */
  folders: WorldBookFolder[];
  /** 保留导出和 AI 参考所依赖的底层条目顺序。 */
  entries: WorldBookEntry[];
  extra?: Record<string, unknown>;
}

export function newEntry(id = genId()): WorldBookEntry {
  return {
    id,
    folderId: null,
    name: "",
    keys: [],
    secondaryKeys: [],
    selective: true,
    content: "",
    enabled: true,
    constant: false,
    order: 100,
    position: "before",
    extra: {},
  };
}

export function newWorldBook(): WorldBook {
  return { id: genId(), name: "", folders: [], entries: [] };
}

/** 保留有效的关键词原文，移除旧版空项和非字符串值。 */
export function normalizeWorldBookKeywords(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((key): key is string => typeof key === "string" && key.trim() !== "")
    : [];
}

export function getWorldBookSelective(value: unknown, secondaryKeys: string[]): boolean {
  // 精简旧条目未声明 selective 时，两端的扫描器都只使用主关键词。
  return typeof value === "boolean" ? value : secondaryKeys.length === 0;
}
