import type { SimulationStore } from "../features/simulation/simulation";
import type { OutputProtocol } from "../types/protocol";
import type { RegexLibrary, RegexTextTemplate, RegexWorkbenchState } from "../types/regex";
import { isTauri } from "../utils/fileio";
import type { ApiProfile, FeatureKey } from "../ai/types";
import type { LinkInjection, PrecisionReferences } from "../ai/authoringContext";
import type { WorldBookReferences } from "../features/chat/worldBookReferences";
import type { WorldBookAuthoringOptions } from "../features/worldbook/aiOperations";

/**
 * 工作区持久化：当前编辑内容、API Profile、各功能选用的模型等。
 * Tauri：应用数据目录（appDataDir）下的 workspace.json；
 * 浏览器调试模式：localStorage。
 * 绝不写入程序安装目录（需求四十六）。
 *
 * 写入经过串行队列且每次写完整快照，多个模块（角色卡 / API 设置 / 聊天）
 * 各自 update 不会互相覆盖。
 */

/** 单类字体配置（未设置的字段用默认） */
export interface FontConfig {
  family: "default" | "anthropic-sans" | "anthropic-serif";
  /** px；null = 默认 */
  size: number | null;
  bold: boolean;
  italic: boolean;
  shadow: boolean;
}

export type LoadingEffect =
  | "auto"
  | "claude"
  | "opencode"
  | "gemini"
  | "openai"
  | "steam"
  | "battlenet"
  | "telegram"
  | "wechat";

export const LOADING_EFFECT_LABELS: Record<LoadingEffect, string> = {
  auto: "跟随主题",
  claude: "Claude 星芒旋转",
  opencode: "opencode 盲文转圈",
  gemini: "Gemini 四色星",
  openai: "OpenAI 三点波浪",
  steam: "Steam 旋转弧",
  battlenet: "战网双环",
  telegram: "Telegram 纸飞机",
  wechat: "微信双点弹跳",
};

export type ThemeId =
  | "dark"
  | "light"
  | "claude"
  | "gemini"
  | "openai"
  | "steam"
  | "battlenet"
  | "telegram"
  | "wechat"
  | "mica";

export const THEME_LABELS: Record<ThemeId, string> = {
  dark: "夜间",
  light: "日间",
  claude: "Claude",
  gemini: "Gemini",
  openai: "OpenAI",
  steam: "Steam",
  battlenet: "战网",
  telegram: "Telegram",
  wechat: "微信",
  mica: "Win11 透明",
};

export interface Skill {
  id: string;
  name: string;
  content: string;
}

/** 跨页面联动绑定（无向边）：角色卡 ↔ 世界书 ↔ 预设 */
export interface LinkRef {
  kind: "character" | "worldbook" | "preset";
  id: string;
}

export interface Link {
  a: LinkRef;
  b: LinkRef;
}

export interface SnapshotEntry {
  id: string;
  at: number;
  label: string;
  data: unknown;
  /** 归属对象 id */
  targetId?: string;
  /** auto = 正式生成前自动；manual = 用户手动保存 */
  kind?: "auto" | "manual";
}

export interface WorkspaceConfig {
  path: string;
  /** 注入上下文的文件（相对路径） */
  included: string[];
  selectionVersion?: 1;
  unresolvedLegacy?: string[];
  /** undefined = 默认值，null = 不限。 */
  maxFiles?: number | null;
  maxDepth?: number | null;
}

/** 聊天会话（ChatGPT 式多会话） */
export interface ChatResourceScope {
  references: string[];
  editable: string[];
  autoInclude: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  messages: unknown[];
  resourceScope?: ChatResourceScope;
  worldBookReferences?: Record<string, WorldBookReferences>;
}

export type WindowSizeId = "1080p" | "2k" | "4k";

export const WINDOW_SIZES: Record<WindowSizeId, { w: number; h: number; label: string }> = {
  "1080p": { w: 1920, h: 1080, label: "1080P（1920×1080）" },
  "2k": { w: 2560, h: 1440, label: "2K（2560×1440）" },
  "4k": { w: 3840, h: 2160, label: "4K（3840×2160）" },
};

export interface AppSettings {
  worldBookAuthoring?: Record<string, WorldBookAuthoringOptions>;
  linkInjection?: LinkInjection;
  theme?: ThemeId;
  loadingEffect?: LoadingEffect;
  /** 深度思考默认展开（默认 true） */
  expandThinking?: boolean;
  /** 窗口尺寸 */
  windowSize?: WindowSizeId;
  fonts?: {
    system?: Partial<FontConfig>;
    chat?: Partial<FontConfig>;
    body?: Partial<FontConfig>;
  };
}

export interface Workspace {
  /** 旧版单卡字段，仅用于迁移读取 */
  character?: unknown;
  /** 多角色卡工作区 */
  characters?: unknown[];
  activeCharacterId?: string;
  outputProtocols?: OutputProtocol[];
  regexLibrary?: RegexLibrary;
  regexTemplates?: RegexTextTemplate[];
  simulation?: SimulationStore;
  regexWorkbench?: RegexWorkbenchState;
  apiProfiles?: ApiProfile[];
  /** 每个功能选择的 profile id */
  activeProfileIds?: Partial<Record<FeatureKey, string>>;
  /** 各页面独立聊天记录（旧版单会话，仅迁移读取） */
  chats?: Partial<Record<FeatureKey, unknown[]>>;
  /** 会话化聊天（多会话 + 标题 + 当前会话） */
  chatSessions?: Partial<Record<FeatureKey, { sessions: ChatSession[]; activeId?: string }>>;
  /** 生成前快照：每个对象自动/手动各保留最新一份 */
  snapshots?: Partial<Record<FeatureKey, SnapshotEntry[]>>;
  /** 各聊天的工作区（文件夹 + 注入文件列表） */
  workspaces?: Partial<Record<FeatureKey, WorkspaceConfig>>;
  /** 世界书（旧版单本字段，仅迁移读取） */
  worldbook?: unknown;
  /** 多本世界书 */
  worldbooks?: unknown[];
  activeWorldBookId?: string;
  /** 预设（旧版单本字段，仅迁移读取） */
  preset?: unknown;
  /** 多个预设 */
  presets?: unknown[];
  activePresetId?: string;
  /** JSON 工具页当前内容 */
  jsonData?: string;
  /** 用户自定义的功能内置提示词（覆盖默认） */
  prompts?: Partial<Record<FeatureKey, string>>;
  /** Skill 库（可复用提示词片段） */
  skills?: Skill[];
  /** 每个聊天启用的 skill id */
  activeSkills?: Partial<Record<FeatureKey, string[]>>;
  /** 精准修改的参考模式与选取，按当前编辑的世界书 ID 保存。 */
  precisionReferences?: Record<string, PrecisionReferences>;
  /** 跨页面联动绑定 */
  links?: Link[];
  /** 各聊天独立思考强度 */
  efforts?: Partial<Record<FeatureKey, "off" | "low" | "medium" | "high">>;
  /** 程序设置 */
  settings?: AppSettings;
  // 后续阶段扩展：
}

const LOCALSTORAGE_KEY = "stcm.workspace";

let cache: Workspace | null = null;
let writeQueue: Promise<void> = Promise.resolve();

export async function loadWorkspace(): Promise<Workspace> {
  if (cache) return cache;
  try {
    if (isTauri()) {
      const { readTextFile, exists } = await import("@tauri-apps/plugin-fs");
      const { appDataDir, join } = await import("@tauri-apps/api/path");
      const path = await join(await appDataDir(), "workspace.json");
      if (!(await exists(path))) return (cache = {});
      cache = JSON.parse(await readTextFile(path)) as Workspace;
    } else {
      const raw = localStorage.getItem(LOCALSTORAGE_KEY);
      cache = raw ? (JSON.parse(raw) as Workspace) : {};
    }
  } catch (e) {
    console.error("读取工作区失败：", e);
    cache = {};
  }
  return cache;
}

async function persist(ws: Workspace): Promise<void> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("write_workspace_snapshot", { content: JSON.stringify(ws, null, 2) });
  } else {
    localStorage.setItem(LOCALSTORAGE_KEY, JSON.stringify(ws));
  }
}

/** 合并更新工作区（浅合并），串行写盘 */
export function updateWorkspace(
  patch: Partial<Workspace>,
  onError?: (error: unknown) => void,
): Promise<void> {
  const snapshot: Workspace = { ...(cache ?? {}), ...patch };
  cache = snapshot;
  writeQueue = writeQueue
    .then(() => persist(snapshot))
    .catch((e) => {
      console.error("保存工作区失败：", e);
      onError?.(e);
    });
  return writeQueue;
}
