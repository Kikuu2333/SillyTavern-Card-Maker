import { genId } from "../utils/id";

/**
 * 程序内部的世界书模型。
 * 与 SillyTavern 世界书 JSON 的转换见 sillytavern/worldbook.ts。
 */

export type EntryPosition = "before" | "after";

export interface WorldBookEntry {
  id: string;
  name: string;
  keys: string[];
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
  name: string;
  entries: WorldBookEntry[];
}

export function newEntry(): WorldBookEntry {
  return {
    id: genId(),
    name: "",
    keys: [],
    content: "",
    enabled: true,
    constant: false,
    order: 100,
    position: "before",
    extra: {},
  };
}

export function newWorldBook(): WorldBook {
  return { id: genId(), name: "", entries: [] };
}
