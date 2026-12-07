import { useState } from "react";
import { useWorkspace } from "../storage/workspaceContext";
import type { FontConfig } from "../storage/workspace";
import { LOADING_EFFECT_LABELS, type LoadingEffect } from "../storage/workspace";
import {
  newApiProfile,
  PROVIDER_LABELS,
  type ApiProfile,
  type ProviderType,
} from "../ai/types";
import { listProfileModels, testProfileConnection } from "../ai/provider";
import LoadingIndicator from "../components/LoadingIndicator";
import JsonPage from "./JsonPage";
import LinkInjectionSettings from "../components/LinkInjectionSettings";

type Section = "api" | "context" | "interface" | "json" | "about";

const SECTIONS: { id: Section; title: string; desc: string }[] = [
  { id: "api", title: "API 配置", desc: "API Profile 与模型管理" },
  { id: "context", title: "AI 上下文", desc: "自动联动注入设置" },
  { id: "interface", title: "界面与字体", desc: "主题、字体、等待特效" },
  { id: "json", title: "JSON 工具", desc: "编辑 / 格式化 / AI 处理" },
  { id: "about", title: "关于", desc: "版本与数据位置" },
];

export default function SettingsPage() {
  const [section, setSection] = useState<Section>("api");

  return (
    <div className="flex h-full min-h-0">
      <nav className="w-48 shrink-0 border-r border-border bg-panel py-3">
        <div className="px-4 pb-2 text-xs font-semibold tracking-wide text-muted">
          设置
        </div>
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            className={
              "mx-2 flex w-[calc(100%-1rem)] flex-col rounded-md px-3 py-2 text-left transition-colors " +
              (s.id === section
                ? "bg-panel-2 text-text"
                : "text-muted hover:bg-panel-2/60 hover:text-text")
            }
          >
            <span className="text-sm font-medium">{s.title}</span>
            <span className="mt-0.5 text-xs opacity-70">{s.desc}</span>
          </button>
        ))}
      </nav>

      <div className="min-w-0 flex-1 overflow-hidden">
        {section === "json" ? (
          <JsonPage />
        ) : (
          <div className="h-full overflow-y-auto">
            {section === "api" && <ApiSection />}
            {section === "context" && <LinkInjectionSettings />}
            {section === "interface" && <InterfaceSection />}
            {section === "about" && <AboutSection />}
          </div>
        )}
      </div>
    </div>
  );
}

/* ============ API 配置 ============ */

type TestState =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "ok"; ms: number }
  | { kind: "error"; message: string };

const DEFAULT_BASES: Record<ProviderType, string> = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com",
  anthropic: "https://api.anthropic.com",
};

const BASE_URL_PLACEHOLDER: Record<ProviderType, string> = {
  openai: "需含版本路径，如 https://api.openai.com/v1 或中转站地址",
  gemini: "默认 https://generativelanguage.googleapis.com",
  anthropic: "默认 https://api.anthropic.com",
};

const MODEL_PLACEHOLDER: Record<ProviderType, string> = {
  openai: "如 gpt-4o / deepseek-chat",
  gemini: "如 gemini-2.5-pro",
  anthropic: "如 claude-sonnet-4-5",
};

function ApiSection() {
  const { apiProfiles, setApiProfiles, activeProfileId, setActiveProfile } =
    useWorkspace();
  const [expandedOnce, setExpandedOnce] = useState(false);

  const addProfile = () =>
    setApiProfiles([...apiProfiles, newApiProfile("openai")]);

  const updateProfile = (id: string, patch: Partial<ApiProfile>) =>
    setApiProfiles(apiProfiles.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  const removeProfile = (id: string) => {
    if (!window.confirm("确定删除这个 API 配置吗？")) return;
    setApiProfiles(apiProfiles.filter((p) => p.id !== id));
    for (const f of ["character", "worldbook", "preset", "regex", "protocol", "json"] as const) {
      if (activeProfileId(f) === id) setActiveProfile(f, undefined);
    }
  };

  return (
    <div className="mx-auto max-w-2xl p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-base font-semibold">API 配置</h1>
        <button className="btn btn-primary" onClick={addProfile}>
          + 添加 API
        </button>
      </div>
      <p className="mt-2 text-xs leading-5 text-muted">
        支持多个 API Profile，每个 Profile 可配置多个模型（可单独测试）。
        OpenAI Compatible 可直连官方、中转或任何兼容端点。API Key
        仅保存在本机，不会出现在日志与 AI 请求内容中。
      </p>

      <div className="mt-5 space-y-4 pb-10">
        {apiProfiles.length === 0 && (
          <div className="card p-6 text-center text-sm text-muted">
            还没有 API 配置，点击右上角「+ 添加 API」开始。
          </div>
        )}
        {apiProfiles.map((p, i) => (
          <ProfileCard
            key={p.id}
            profile={p}
            defaultOpen={!expandedOnce && i === 0}
            onOpen={() => setExpandedOnce(true)}
            onChange={(patch) => updateProfile(p.id, patch)}
            onRemove={() => removeProfile(p.id)}
          />
        ))}
      </div>
    </div>
  );
}

function ProfileCard({
  profile,
  defaultOpen,
  onOpen,
  onChange,
  onRemove,
}: {
  profile: ApiProfile;
  defaultOpen: boolean;
  onOpen: () => void;
  onChange: (patch: Partial<ApiProfile>) => void;
  onRemove: () => void;
}) {
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [fetching, setFetching] = useState(false);
  const [modelTests, setModelTests] = useState<
    Record<number, { ms?: number; err?: string; testing?: boolean }>
  >({});
  const title =
    profile.name.trim() || profile.models[0]?.trim() || "未命名配置";

  const runTest = async () => {
    setTest({ kind: "testing" });
    try {
      const ms = await testProfileConnection(profile);
      setTest({ kind: "ok", ms });
    } catch (e) {
      setTest({
        kind: "error",
        message: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const testModel = async (i: number) => {
    const model = profile.models[i];
    if (!model?.trim()) return;
    setModelTests((prev) => ({ ...prev, [i]: { testing: true } }));
    try {
      const ms = await testProfileConnection(profile, model);
      setModelTests((prev) => ({ ...prev, [i]: { ms } }));
    } catch (e) {
      setModelTests((prev) => ({
        ...prev,
        [i]: { err: e instanceof Error ? e.message : String(e) },
      }));
    }
  };

  const fetchModels = async () => {
    setFetching(true);
    try {
      const fetched = await listProfileModels(profile);
      const merged = [...new Set([...profile.models, ...fetched])].filter((m) =>
        m.trim(),
      );
      onChange({ models: merged });
      setTest({ kind: "idle" });
    } catch (e) {
      setTest({
        kind: "error",
        message: `获取模型失败：${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setFetching(false);
    }
  };

  const changeType = (type: ProviderType) => {
    const isDefaultBase = Object.values(DEFAULT_BASES).includes(profile.baseUrl);
    onChange({
      type,
      baseUrl: isDefaultBase ? DEFAULT_BASES[type] : profile.baseUrl,
    });
    setTest({ kind: "idle" });
  };

  return (
    <details className="card" open={defaultOpen}>
      <summary
        className="cursor-pointer select-none px-4 py-3 text-sm"
        onClick={onOpen}
      >
        <span className="font-medium">{title}</span>
        <span className="ml-2 text-xs text-muted">
          {PROVIDER_LABELS[profile.type]} ·{" "}
          {profile.models.length > 0
            ? profile.models[0] +
              (profile.models.length > 1 ? ` 等 ${profile.models.length} 个模型` : "")
            : "未填模型"}
        </span>
      </summary>
      <div className="space-y-4 border-t border-border p-4">
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="label">名称</span>
            <input
              className="input"
              value={profile.name}
              onChange={(e) => onChange({ name: e.target.value })}
              placeholder="我的OpenAI中转"
            />
          </label>
          <label className="block">
            <span className="label">类型</span>
            <select
              className="input"
              value={profile.type}
              onChange={(e) => changeType(e.target.value as ProviderType)}
            >
              <option value="openai">OpenAI Compatible</option>
              <option value="gemini">Google Gemini</option>
              <option value="anthropic">Anthropic Claude</option>
            </select>
          </label>
        </div>

        <label className="block">
          <span className="label">Base URL</span>
          <input
            className="input"
            value={profile.baseUrl}
            onChange={(e) => onChange({ baseUrl: e.target.value })}
            placeholder={BASE_URL_PLACEHOLDER[profile.type]}
          />
        </label>

        <label className="block">
          <span className="label">API Key{profile.type === "openai" ? "（服务无需认证时可留空）" : ""}</span>
          <div className="flex gap-2">
            <input
              className="input"
              type={showKey ? "text" : "password"}
              value={profile.apiKey}
              onChange={(e) => onChange({ apiKey: e.target.value })}
              placeholder="sk-..."
              autoComplete="off"
            />
            <button
              className="btn shrink-0"
              onClick={() => setShowKey((v) => !v)}
              title={showKey ? "隐藏" : "显示"}
            >
              {showKey ? "隐藏" : "👁"}
            </button>
          </div>
        </label>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="label mb-0">Model 列表（第一个为默认）</span>
            <div className="flex gap-2">
              <button
                className="btn btn-ghost"
                disabled={fetching}
                onClick={() => void fetchModels()}
                title="从 API 拉取可用模型列表，自动追加到下方"
              >
                {fetching ? "获取中…" : "⟳ 一键获取模型"}
              </button>
              <button
                className="btn btn-ghost"
                onClick={() => onChange({ models: [...profile.models, ""] })}
              >
                + 添加模型
              </button>
            </div>
          </div>
          {profile.models.length === 0 && (
            <p className="text-xs text-muted">
              尚未填写模型，可手动添加或点击「一键获取模型」。
            </p>
          )}
          <div className="space-y-2">
            {profile.models.map((m, i) => {
              const st = modelTests[i];
              return (
                <div key={i} className="flex items-center gap-2">
                  <input
                    className="input min-w-0 max-w-[55%] flex-1"
                    value={m}
                    onChange={(e) => {
                      const next = [...profile.models];
                      next[i] = e.target.value;
                      setModelTests((prev) => {
                        const cp = { ...prev };
                        delete cp[i];
                        return cp;
                      });
                      onChange({ models: next });
                    }}
                    placeholder={MODEL_PLACEHOLDER[profile.type]}
                  />
                  <input
                    className="input w-28 shrink-0"
                    type="number"
                    min="1"
                    disabled={!m.trim()}
                    aria-label={m + " · 上下文窗口 Token"}
                    title="单模型上下文窗口，留空使用配置的默认值"
                    placeholder="窗口 Token"
                    value={profile.modelContextTokens?.[m.trim()] ?? ""}
                    onChange={(event) => {
                      const modelContextTokens = { ...profile.modelContextTokens };
                      const value = Number(event.target.value);
                      if (value > 0) Object.defineProperty(modelContextTokens, m.trim(), {
                        value, enumerable: true, configurable: true, writable: true,
                      });
                      else delete modelContextTokens[m.trim()];
                      onChange({ modelContextTokens });
                    }}
                  />
                  <button
                    className={
                      "btn shrink-0 text-xs " +
                      (st?.ms !== undefined
                        ? "text-emerald-400"
                        : st?.err
                          ? "text-danger"
                          : "")
                    }
                    disabled={st?.testing}
                    onClick={() => void testModel(i)}
                    title={
                      st?.ms !== undefined
                        ? `连接成功，延迟 ${Math.round(st.ms)}ms`
                        : st?.err || "测试此模型连通性与延迟"
                    }
                  >
                    {st?.testing
                      ? "测试中…"
                      : st?.ms !== undefined
                        ? `✓ ${Math.round(st.ms)}ms`
                        : st?.err
                          ? "✗ 失败"
                          : "⚡ 测试"}
                  </button>
                  <button
                    className="btn shrink-0"
                    onClick={() =>
                      onChange({ models: profile.models.filter((_, j) => j !== i) })
                    }
                    title="删除此模型"
                  >
                    ×
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <label className="block">
          <span className="label">配置默认上下文窗口 Token（未指定时按 128,000 估算）</span>
          <input
            className="input"
            type="number"
            min="1"
            value={profile.contextTokens ?? ""}
            onChange={(e) =>
              onChange({
                contextTokens: e.target.value === "" ? null : Number(e.target.value),
              })
            }
            placeholder="128000"
          />
        </label>

        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="label">Temperature（可留空）</span>
            <input
              className="input"
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={profile.temperature ?? ""}
              onChange={(e) =>
                onChange({
                  temperature: e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </label>
          <label className="block">
            <span className="label">Max Tokens（留空时按 4,096 预留）</span>
            <input
              className="input"
              type="number"
              min="1"
              value={profile.maxTokens ?? ""}
              onChange={(e) =>
                onChange({
                  maxTokens: e.target.value === "" ? null : Number(e.target.value),
                })
              }
            />
          </label>
        </div>

        <div className="flex items-center gap-2 border-t border-border pt-3">
          <button
            className="btn btn-primary"
            disabled={test.kind === "testing"}
            onClick={() => void runTest()}
            title="用第一个模型整体测试"
          >
            {test.kind === "testing" ? "测试中…" : "测试连接"}
          </button>
          <button className="btn" onClick={onRemove}>
            删除
          </button>
          <div className="min-w-0 flex-1 text-xs leading-5">
            {test.kind === "ok" && (
              <span className="text-emerald-400">
                ✓ API连接成功（{Math.round(test.ms)}ms）
              </span>
            )}
            {test.kind === "error" && (
              <span className="whitespace-pre-wrap break-all text-danger" title={test.message}>
                ✗ {test.message}
              </span>
            )}
          </div>
        </div>
      </div>
    </details>
  );
}

/* ============ 界面与字体 ============ */

function InterfaceSection() {
  const { theme, toggleTheme, settings, updateSettings, setWindowSize } =
    useWorkspace();
  const fonts = settings.fonts ?? {};
  const setZone =
    (zone: "system" | "chat" | "body") => (next: Partial<FontConfig>) =>
      updateSettings({ fonts: { ...fonts, [zone]: next } });
  const loading = settings.loadingEffect ?? "auto";

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6 pb-10">
      <h1 className="text-base font-semibold">界面与字体</h1>

      <div className="card space-y-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold">主题</div>
            <p className="text-xs text-muted">夜间 / 日间 / Claude 风格</p>
          </div>
          <button className="btn" onClick={toggleTheme}>
            {theme === "dark" ? "🌙 夜间" : theme === "light" ? "☀ 日间" : "✳ Claude"}
          </button>
        </div>
      </div>

      <div className="card space-y-4 p-4">
        <div className="text-sm font-semibold">字体</div>
        <p className="text-xs leading-5 text-muted">
          三类区域字体独立设置，可任选字体风格；参照 Anthropic
          排版建议：界面用 Sans、聊天与正文用 Serif。字号单位 px；「系统字体」的字号同时是全局缩放基准（默认 16）。
        </p>
        <FontRow
          label="系统字体"
          hint="整个界面，字号影响全局缩放"
          value={fonts.system}
          onChange={setZone("system")}
        />
        <FontRow
          label="聊天字体"
          hint="左侧聊天窗口全部内容（消息、顶部、提示词编辑）"
          value={fonts.chat}
          onChange={setZone("chat")}
        />
        <FontRow
          label="正文字体"
          hint="右侧表单与编辑区内容"
          value={fonts.body}
          onChange={setZone("body")}
        />
      </div>

      <div className="card space-y-3 p-4">
        <div className="text-sm font-semibold">窗口与思考</div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm">窗口尺寸</span>
          <select
            className="input w-52"
            value={settings.windowSize ?? "1080p"}
            onChange={(e) => setWindowSize(e.target.value as "1080p" | "2k" | "4k")}
          >
            <option value="1080p">1080P（1920×1080）</option>
            <option value="2k">2K（2560×1440）</option>
            <option value="4k">4K（3840×2160）</option>
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.expandThinking !== false}
            onChange={(e) => updateSettings({ expandThinking: e.target.checked })}
          />
          默认展开深度思考
          <span className="text-xs text-muted">
            （开启时每次 AI 回复自动展开思考内容，可手动折叠）
          </span>
        </label>
      </div>

      <div className="card space-y-3 p-4">
        <div className="text-sm font-semibold">等待特效</div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            className="input w-64"
            value={loading}
            onChange={(e) =>
              updateSettings({ loadingEffect: e.target.value as LoadingEffect })
            }
          >
            {(Object.keys(LOADING_EFFECT_LABELS) as LoadingEffect[]).map((e) => (
              <option key={e} value={e}>
                {LOADING_EFFECT_LABELS[e]}
              </option>
            ))}
          </select>
          <span className="flex items-center gap-2 rounded-md border border-border bg-panel-2 px-3 py-1.5">
            <span className="text-xs text-muted">预览</span>
            <LoadingIndicator effect={loading} theme={theme} />
          </span>
        </div>
        <p className="text-xs text-muted">
          「跟随主题」随当前主题自动切换对应风格。
        </p>
      </div>
    </div>
  );
}

function FontRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: Partial<FontConfig> | undefined;
  onChange(next: Partial<FontConfig>): void;
}) {
  const cfg = value ?? {};
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-3">
        <span className="w-16 shrink-0 text-sm">{label}</span>
        <select
          className="input w-48"
          value={cfg.family ?? "default"}
          onChange={(e) =>
            onChange({ ...cfg, family: e.target.value as FontConfig["family"] })
          }
        >
          <option value="default">默认字体</option>
          <option value="anthropic-sans">Anthropic Sans</option>
          <option value="anthropic-serif">Anthropic Serif</option>
        </select>
        <label className="flex items-center gap-1 text-sm text-muted">
          字号
          <input
            className="input w-16"
            type="number"
            min="9"
            max="72"
            value={cfg.size ?? ""}
            onChange={(e) =>
              onChange({
                ...cfg,
                size: e.target.value === "" ? null : Number(e.target.value),
              })
            }
            placeholder={label === "系统字体" ? "16" : "14"}
          />
          px
        </label>
        <label className="flex items-center gap-1 text-sm text-muted">
          <input
            type="checkbox"
            checked={cfg.bold === true}
            onChange={(e) => onChange({ ...cfg, bold: e.target.checked })}
          />
          加粗
        </label>
        <label className="flex items-center gap-1 text-sm text-muted">
          <input
            type="checkbox"
            checked={cfg.italic === true}
            onChange={(e) => onChange({ ...cfg, italic: e.target.checked })}
          />
          斜体
        </label>
        <label className="flex items-center gap-1 text-sm text-muted">
          <input
            type="checkbox"
            checked={cfg.shadow === true}
            onChange={(e) => onChange({ ...cfg, shadow: e.target.checked })}
          />
          阴影
        </label>
      </div>
      {hint && <p className="pl-16 text-xs text-muted/70">{hint}</p>}
    </div>
  );
}

/* ============ 关于 ============ */

function AboutSection() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6">
      <h1 className="text-base font-semibold">关于</h1>
      <div className="card space-y-2 p-4 text-sm leading-6">
        <div>
          <span className="font-semibold">SillyTavern Card Maker</span> v0.1.0
        </div>
        <p className="text-muted">
          本地运行的 SillyTavern 内容制作工具：AI 辅助制作角色卡、世界书、预设与 JSON。
        </p>
        <p className="text-xs text-muted">
          数据目录：C:\Users\Administrator\AppData\Roaming\com.cardmaker.dev\（workspace.json）
        </p>
      </div>
    </div>
  );
}
