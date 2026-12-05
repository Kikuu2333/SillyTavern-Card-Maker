import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { loadWorkspace, updateWorkspace, WINDOW_SIZES, type AppSettings, type FontConfig, type Link, type LinkRef, type Skill, type SnapshotEntry, type ThemeId, type WindowSizeId, type Workspace, type WorkspaceConfig } from "./workspace";
import { isTauri } from "../utils/fileio";
import { normalizeApiProfiles, type ApiProfile, type FeatureKey, type ReasoningEffort } from "../ai/types";
import type { PrecisionReferences } from "../ai/authoringContext";
import { genId } from "../utils/id";

/**
 * 跨组件共享的工作区状态（API Profile、各功能选用的模型）。
 * 页面私有数据（如角色卡表单）仍由各页面 hook 自行管理，
 * 文件层的串行写保证互不覆盖。
 */

interface WorkspaceCtx {
  ready: boolean;
  apiProfiles: ApiProfile[];
  setApiProfiles: (next: ApiProfile[]) => void;
  activeProfileId: (feature: FeatureKey) => string | undefined;
  setActiveProfile: (feature: FeatureKey, profileId: string | undefined) => void;
  /** 用户自定义内置提示词（空 = 用默认） */
  customPrompts: Partial<Record<FeatureKey, string>>;
  setCustomPrompt: (feature: FeatureKey, text: string) => void;
  theme: ThemeId;
  toggleTheme: () => void;
  setTheme: (t: ThemeId) => void;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
  skills: Skill[];
  setSkills: (next: Skill[]) => void;
  activeSkillIds: (feature: FeatureKey) => string[];
  toggleSkill: (feature: FeatureKey, skillId: string) => void;
  links: Link[];
  saveLinks: (links: Link[], patch?: Partial<Workspace>, onError?: (error: unknown) => void) => Promise<void>;
  precisionReferences: Record<string, PrecisionReferences>;
  setPrecisionReferences: (bookId: string, value: PrecisionReferences) => void;
  /** 绑定/解绑两个对象（同类不可绑定） */
  toggleLink: (a: LinkRef, b: LinkRef) => void;
  isLinked: (a: LinkRef, b: LinkRef) => boolean;
  removeLinksFor: (ref: LinkRef) => void;
  /** 各聊天独立思考强度 */
  effortOf: (feature: FeatureKey) => ReasoningEffort;
  setEffort: (feature: FeatureKey, effort: ReasoningEffort) => void;
  /** 窗口尺寸（1080p/2K/4K） */
  setWindowSize: (size: WindowSizeId) => void;
  /** 生成前快照（每功能最近 5 份，重启保留） */
  snapshotsOf: (feature: FeatureKey) => SnapshotEntry[];
  pushSnapshot: (
    feature: FeatureKey,
    targetId: string,
    label: string,
    data: unknown,
    kind: "auto" | "manual",
  ) => void;
  removeSnapshot: (feature: FeatureKey, id: string) => void;
  workspaceOf: (feature: FeatureKey) => WorkspaceConfig | undefined;
  setWorkspace: (feature: FeatureKey, config: WorkspaceConfig | undefined) => void;
}



const Ctx = createContext<WorkspaceCtx | null>(null);
const NO_ACTIVE_SKILLS: string[] = [];

const THEME_CLASSES = [
  "light",
  "mica",
  "claude",
  "gemini",
  "openai",
  "steam",
  "battlenet",
  "telegram",
  "wechat",
] as const;

/** 目标尺寸超出显示器工作区时等比缩小 */
async function applyWindowSize(size: WindowSizeId) {
  const { getCurrentWindow, LogicalSize, currentMonitor } = await import(
    "@tauri-apps/api/window"
  );
  const dim = WINDOW_SIZES[size];
  let w = dim.w;
  let h = dim.h;
  try {
    const monitor = await currentMonitor();
    if (monitor) {
      const scale = monitor.scaleFactor || 1;
      const availW = monitor.size.width / scale - 80;
      const availH = monitor.size.height / scale - 140;
      if (w > availW || h > availH) {
        const k = Math.min(availW / w, availH / h, 1);
        w = Math.max(1024, Math.round(w * k));
        h = Math.max(680, Math.round(h * k));
      }
    }
  } catch {
    // 取不到显示器信息时按原尺寸设置
  }
  await getCurrentWindow().setSize(new LogicalSize(w, h));
}

function applyThemeClass(theme: ThemeId) {
  const el = document.documentElement;
  for (const cls of THEME_CLASSES) el.classList.toggle(cls, theme === cls);
  // Windows 11 原生 Mica 材质（失败时 CSS 半透明仍可用）
  if (isTauri()) {
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("set_window_effect", { effect: theme === "mica" ? "mica" : "none" }))
      .catch(() => undefined);
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [profiles, setProfilesState] = useState<ApiProfile[]>([]);
  const [active, setActiveState] = useState<Partial<Record<FeatureKey, string>>>({});
  const [customPrompts, setCustomPromptsState] = useState<
    Partial<Record<FeatureKey, string>>
  >({});
  const [theme, setThemeState] = useState<ThemeId>("dark");
  const [settings, setSettings] = useState<AppSettings>({});
  const settingsRef = useRef<AppSettings>({});
  const [skills, setSkillsState] = useState<Skill[]>([]);
  const [activeSkills, setActiveSkills] = useState<
    Partial<Record<FeatureKey, string[]>>
  >({});
  const [precisionReferences, setPrecisionState] = useState<Record<string, PrecisionReferences>>({});
  const setPrecisionReferences = async (bookId: string, value: PrecisionReferences) => {
    const ws = await loadWorkspace();
    const next = { ...ws.precisionReferences, [bookId]: value };
    setPrecisionState(next);
    void updateWorkspace({ precisionReferences: next });
  };
  const [links, setLinksState] = useState<Link[]>([]);
  const [efforts, setEfforts] = useState<Partial<Record<FeatureKey, ReasoningEffort>>>(
    {},
  );
  const [snapshots, setSnapshots] = useState<
    Partial<Record<FeatureKey, SnapshotEntry[]>>
  >({});
  const [workspaces, setWorkspaces] = useState<
    Partial<Record<FeatureKey, WorkspaceConfig>>
  >({});
  const timerRef = useRef<number | undefined>(undefined);
  const promptTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    void loadWorkspace().then((ws) => {
      setProfilesState(normalizeApiProfiles(ws.apiProfiles));
      setActiveState(ws.activeProfileIds ?? {});
      const prompts = ws.prompts ?? {};
      setCustomPromptsState(
        Object.fromEntries(
          Object.entries(prompts).filter(([, v]) => typeof v === "string"),
        ) as Partial<Record<FeatureKey, string>>,
      );
      const saved = ws.settings?.theme ?? "dark";
      // 恢复主题只更新界面。提交设置时再写盘，避免启动时覆盖已保存的其他字段。
      setThemeState(saved);
      applyThemeClass(saved);
      settingsRef.current = ws.settings ?? {};
      setSettings(settingsRef.current);
      setPrecisionState(ws.precisionReferences ?? {});
      // 启动时应用窗口尺寸（默认 1080p）
      const size = ws.settings?.windowSize ?? "1080p";
      if (isTauri()) void applyWindowSize(size);
      setSkillsState(
        (ws.skills ?? []).filter(
          (s) => s && typeof s.name === "string" && typeof s.content === "string",
        ),
      );
      setActiveSkills(ws.activeSkills ?? {});
      setLinksState(
        (ws.links ?? []).filter(
          (l) =>
            l &&
            l.a &&
            l.b &&
            l.a.id &&
            l.b.id &&
            l.a.kind !== l.b.kind,
        ),
      );
      setEfforts(ws.efforts ?? {});
      setSnapshots(ws.snapshots ?? {});
      setWorkspaces(ws.workspaces ?? {});
      setReady(true);
    });
  }, []);

  const setApiProfiles = (next: ApiProfile[]) => {
    setProfilesState(next);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void updateWorkspace({ apiProfiles: next });
    }, 500);
  };

  const setActiveProfile = (feature: FeatureKey, profileId: string | undefined) => {
    setActiveState((prev) => {
      const next = { ...prev, [feature]: profileId };
      void updateWorkspace({ activeProfileIds: next });
      return next;
    });
  };

  const setCustomPrompt = (feature: FeatureKey, text: string) => {
    setCustomPromptsState((prev) => {
      const next = { ...prev, [feature]: text };
      window.clearTimeout(promptTimerRef.current);
      promptTimerRef.current = window.setTimeout(() => {
        void updateWorkspace({ prompts: next });
      }, 500);
      return next;
    });
  };

  const setTheme = (t: ThemeId) => {
    setThemeState(t);
    applyThemeClass(t);
    updateSettings({ theme: t });
  };

  const setWindowSize = (size: WindowSizeId) => {
    updateSettings({ windowSize: size });
    if (isTauri()) {
      void applyWindowSize(size);
    }
  };

  const toggleTheme = () => {
    const order: ThemeId[] = [
      "dark",
      "light",
      "claude",
      "gemini",
      "openai",
      "steam",
      "battlenet",
      "telegram",
      "wechat",
    ];
    setTheme(order[(order.indexOf(theme) + 1) % order.length]);
  };

  const setSkills = (next: Skill[]) => {
    setSkillsState(next);
    void updateWorkspace({ skills: next });
  };

  const activeSkillIds = (feature: FeatureKey) => activeSkills[feature] ?? NO_ACTIVE_SKILLS;

  const toggleSkill = (feature: FeatureKey, skillId: string) => {
    setActiveSkills((prev) => {
      const cur = prev[feature] ?? [];
      const next = cur.includes(skillId)
        ? cur.filter((id) => id !== skillId)
        : [...cur, skillId];
      const map = { ...prev, [feature]: next };
      void updateWorkspace({ activeSkills: map });
      return map;
    });
  };

  const isLinked = (a: LinkRef, b: LinkRef) =>
    links.some(
      (l) =>
        (l.a.id === a.id && l.a.kind === a.kind && l.b.id === b.id && l.b.kind === b.kind) ||
        (l.b.id === a.id && l.b.kind === a.kind && l.a.id === b.id && l.a.kind === b.kind),
    );

  const effortOf = (feature: FeatureKey) => efforts[feature] ?? "off";

  const setEffort = (feature: FeatureKey, effort: ReasoningEffort) => {
    setEfforts((prev) => {
      const next = { ...prev, [feature]: effort };
      void updateWorkspace({ efforts: next });
      return next;
    });
  };

  const snapshotsOf = (feature: FeatureKey) => snapshots[feature] ?? [];

  /** 每个对象 auto/manual 各保留最新一份 */
  const pushSnapshot = (
    feature: FeatureKey,
    targetId: string,
    label: string,
    data: unknown,
    kind: "auto" | "manual",
  ) => {
    setSnapshots((prev) => {
      const snap: SnapshotEntry = { id: genId(), at: Date.now(), label, data, targetId, kind };
      const kept = (prev[feature] ?? []).filter(
        (s) => !(s.targetId === targetId && (s.kind ?? "auto") === kind),
      );
      const next = { ...prev, [feature]: [snap, ...kept] };
      void updateWorkspace({ snapshots: next });
      return next;
    });
  };

  const workspaceOf = (feature: FeatureKey) => workspaces[feature];

  const setWorkspace = (feature: FeatureKey, config: WorkspaceConfig | undefined) => {
    setWorkspaces((prev) => {
      const next = { ...prev };
      if (config) next[feature] = config;
      else delete next[feature];
      void updateWorkspace({ workspaces: next });
      return next;
    });
  };

  const removeSnapshot = (feature: FeatureKey, id: string) => {
    setSnapshots((prev) => {
      const next = {
        ...prev,
        [feature]: (prev[feature] ?? []).filter((s) => s.id !== id),
      };
      void updateWorkspace({ snapshots: next });
      return next;
    });
  };

  const saveLinks = (next: Link[], patch: Partial<Workspace> = {}, onError?: (error: unknown) => void) => {
    setLinksState(next);
    return updateWorkspace({ ...patch, links: next }, onError);
  };

  const toggleLink = (a: LinkRef, b: LinkRef) => {
    if (a.kind === b.kind) return;
    const next = isLinked(a, b)
      ? links.filter(
          (l) =>
            !(
              (l.a.id === a.id && l.a.kind === a.kind && l.b.id === b.id && l.b.kind === b.kind) ||
              (l.b.id === a.id && l.b.kind === a.kind && l.a.id === b.id && l.a.kind === b.kind)
            ),
        )
      : [...links, { a, b }];
    void saveLinks(next);
  };

  const removeLinksFor = (ref: LinkRef) => {
    const matches = (end: LinkRef) => end.kind === ref.kind && end.id === ref.id;
    const next = links.filter((link) => !matches(link.a) && !matches(link.b));
    if (next.length === links.length) return;
    void saveLinks(next);
  };

  const updateSettings = (patch: Partial<AppSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    void updateWorkspace({ settings: next });
  };

  // 字体设置 → CSS 变量（未设置时移除变量，回落到默认栈）
  useEffect(() => {
    const root = document.documentElement.style;
    const families: Record<string, string> = {
      "anthropic-sans": '"Anthropic Sans", "Segoe UI", "Microsoft YaHei", sans-serif',
      "anthropic-serif": '"Anthropic Serif", Georgia, "Microsoft YaHei", serif',
      default: "",
    };
    for (const zone of ["system", "chat", "body"] as const) {
      const cfg: Partial<FontConfig> | undefined = settings.fonts?.[zone];
      const setVar = (name: string, value: string) => {
        if (value) root.setProperty(name, value);
        else root.removeProperty(name);
      };
      setVar(`--font-${zone}`, families[cfg?.family ?? "default"]);
      setVar(`--font-${zone}-size`, cfg?.size ? `${cfg.size}px` : "");
      setVar(`--font-${zone}-weight`, cfg?.bold ? "600" : "");
      setVar(`--font-${zone}-style`, cfg?.italic ? "italic" : "");
      setVar(
        `--font-${zone}-shadow`,
        cfg?.shadow ? "0 1px 3px rgba(0,0,0,0.35)" : "",
      );
    }
  }, [settings.fonts]);

  // 加载完成前不渲染子树：确保用户任何修改都发生在磁盘数据加载之后，
  // 避免「刚添加的 API 配置被迟到的加载结果覆盖」的竞态
  if (!ready) {
    return <div className="p-8 text-sm text-muted">正在加载工作区…</div>;
  }

  return (
    <Ctx.Provider
      value={{
        ready,
        apiProfiles: profiles,
        setApiProfiles,
        activeProfileId: (f) => active[f],
        setActiveProfile,
        customPrompts,
        setCustomPrompt,
        theme,
        toggleTheme,
        setTheme,
        settings,
        updateSettings,
        skills,
        setSkills,
        activeSkillIds,
        toggleSkill,
        links,
        saveLinks,
        precisionReferences,
        setPrecisionReferences,
        toggleLink,
        isLinked,
        removeLinksFor,
        effortOf,
        setEffort,
        setWindowSize,
        snapshotsOf,
        pushSnapshot,
        removeSnapshot,
        workspaceOf,
        setWorkspace,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export function useWorkspace(): WorkspaceCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorkspace 必须在 WorkspaceProvider 内使用");
  return ctx;
}
