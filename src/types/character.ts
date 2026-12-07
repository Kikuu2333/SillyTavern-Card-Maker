import { genId } from "../utils/id";
import type { RegexAssociation } from "./regex";

/**
 * 程序内部的角色卡模型（表单可直接编辑的形态）。
 * 与 SillyTavern JSON 的转换见 sillytavern/character.ts。
 * id 为程序内部标识，不参与 SillyTavern JSON 导入导出。
 */
export interface CharacterCard {
  id: string;
  name: string;
  description: string;
  personality: string;
  scenario: string;
  first_mes: string;
  mes_example: string;

  // 高级字段（UI 中默认折叠）
  system_prompt: string;
  post_history_instructions: string;
  creator_notes: string;
  tags: string[];
  alternate_greetings: string[];
  creator: string;
  character_version: string;

  /**
   * 导入时程序没有对应 UI 的 data 字段，原样保留，
   * 导出时写回 data，确保不丢失（需求六十五）。
   */
  extra: Record<string, unknown>;
  /** 导入文件中 data.extensions 的原值，导出时原样写回 */
  extensions: Record<string, unknown>;
  /** IndexedDB 键。图片字节独立保存，此字段只在编辑器使用。 */
  coverId?: string;
  /** 工作区中从本卡原内嵌书提取的可编辑版本。 */
  embeddedWorldBookId?: string;
  /** 本卡的封装队列。组按解析时的成员展开。 */
  regexAssociations?: RegexAssociation[];
  /** 旧工作区中的逐条脚本队列，加载时迁移。 */
  regexIds?: string[];
  /** RP 设计关联，仅用于工作区。 */
  rpResources?: CharacterRpResources;
  embeddedRegexIds?: (string | null)[];
  embeddedRegexSourceCardId?: string;
}

export interface CharacterRpResources {
  protocolIds: string[];
  worldBookIds: string[];
  regex: RegexAssociation[];
}

export const CHARACTER_TEXT_FIELDS = [
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
  "creator_notes",
  "creator",
  "character_version",
] as const;

export type CharacterTextField = (typeof CHARACTER_TEXT_FIELDS)[number];

export function emptyCharacterCard(): CharacterCard {
  return {
    id: genId(),
    name: "",
    description: "",
    personality: "",
    scenario: "",
    first_mes: "",
    mes_example: "",
    system_prompt: "",
    post_history_instructions: "",
    creator_notes: "",
    tags: [],
    alternate_greetings: [],
    creator: "",
    character_version: "",
    extra: {},
    extensions: {},
  };
}

export function isCharacterCardEmpty(card: CharacterCard): boolean {
  return (
    !card.name.trim() &&
    !card.description.trim() &&
    !card.personality.trim() &&
    !card.scenario.trim() &&
    !card.first_mes.trim() &&
    !card.mes_example.trim()
  );
}
