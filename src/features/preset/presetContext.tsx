import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  newPreset,
  newPrompt,
  chatHistoryMarker,
  type Preset,
  type PresetPrompt,
} from "../../types/preset";
import { promptPatchFromAi } from "../../sillytavern/preset";
import { loadWorkspace, updateWorkspace } from "../../storage/workspace";
import { genId } from "../../utils/id";
import { chatStream } from "../../ai/chat";
import {
  getBasePrompt,
  presetGenerateRules,
  presetModifyRules,
  presetPromptModifyPrompt,
} from "../../ai/prompts";
import { tryParseJsonObject } from "../../utils/json";
import type { RegexAssociation, RegexResource } from "../../types/regex";
import { normalizeRegexAssociations } from "../regex/characterRegex";
import { useRegexLibrary } from "../regex/regexContext";
import { prepareEditablePresetRegex } from "./presetRegex";
import { useWorkspace } from "../../storage/workspaceContext";
import type {
  ApplyResult,
  ChatPanelController,
} from "../character/characterContext";

/** 预设域上下文（多个预设 + AI 动作 + 撤销） */

interface PresetCtx {
  presets: Preset[] | null;
  activePreset: Preset | null;
  activeId: string | null;
  savedAt: Date | null;
  selectPreset(id: string): void;
  addPreset(): string;
  removeActivePreset(): void;
  update(patch: Partial<Preset>): void;
  updatePrompt(id: string, patch: Partial<PresetPrompt>): void;
  addPrompt(): void;
  removePrompt(id: string): void;
  removePrompts(ids: Set<string>): void;
  duplicatePrompts(ids: Set<string>): void;
  movePrompt(id: string, dir: -1 | 1): void;
  importPreset(preset: Preset, extract: boolean, replace?: Preset): boolean;
  extractRegex(): void;
  saveRegexAssociations(associations: RegexAssociation[], copies: RegexResource[]): void;
  error: string;
  controller: ChatPanelController;
  modifyPromptContent(id: string, instruction: string): Promise<ApplyResult>;
  undoDepth: number;
  undoLastAi(): void;
  restoreSnapshot(data: unknown): void;
}

const Ctx = createContext<PresetCtx | null>(null);

function normalizePrompt(input: unknown): PresetPrompt {
  const o = (input ?? {}) as Record<string, unknown>;
  return {
    id: typeof o.id === "string" && o.id ? o.id : genId(),
    identifier:
      typeof o.identifier === "string" && o.identifier ? o.identifier : genId(),
    name: typeof o.name === "string" ? o.name : "",
    role: o.role === "user" || o.role === "assistant" ? o.role : "system",
    content: typeof o.content === "string" ? o.content : "",
    enabled: o.enabled !== false,
    marker: o.marker === true || o.identifier === "chatHistory",
    extra:
      o.extra && typeof o.extra === "object" && !Array.isArray(o.extra)
        ? (o.extra as Record<string, unknown>)
        : {},
  };
}

function normalize(input: unknown): Preset {
  if (!input || typeof input !== "object") return newPreset();
  const o = input as Record<string, unknown>;
  const preset = newPreset();
  preset.id = typeof o.id === "string" && o.id ? o.id : preset.id;
  preset.name = typeof o.name === "string" ? o.name : "";
  preset.temperature = typeof o.temperature === "number" ? o.temperature : null;
  preset.topP = typeof o.topP === "number" ? o.topP : null;
  preset.maxTokens = typeof o.maxTokens === "number" ? o.maxTokens : null;
  preset.prompts = Array.isArray(o.prompts)
    ? (o.prompts as unknown[]).map(normalizePrompt)
    : [chatHistoryMarker()];
  preset.extra =
    o.extra && typeof o.extra === "object" && !Array.isArray(o.extra)
      ? (o.extra as Record<string, unknown>)
      : {};
  preset.originalPromptOrder = Array.isArray(o.originalPromptOrder) ? o.originalPromptOrder : undefined;
  preset.regexAssociations = normalizeRegexAssociations(o.regexAssociations);
  preset.embeddedRegexIds = Array.isArray(o.embeddedRegexIds)
    ? o.embeddedRegexIds.map((id) => typeof id === "string" ? id : null) : undefined;
  return preset;
}

export function PresetProvider({ children }: { children: ReactNode }) {
  const [presets, setPresets] = useState<Preset[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [error, setError] = useState("");
  const regex = useRegexLibrary();
  const [undoDepth, setUndoDepth] = useState(0);
  const undoStackRef = useRef<{ presetId: string; preset: Preset }[]>([]);
  const loadedRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);
  const { activeProfileId, apiProfiles, customPrompts, pushSnapshot } = useWorkspace();

  useEffect(() => {
    void (async () => {
      const ws = await loadWorkspace();
      let list = (ws.presets as unknown[] | undefined)?.map(normalize) ?? [];
      if (list.length === 0 && ws.preset) list = [normalize(ws.preset)];
      let active = ws.activePresetId ?? null;
      if (!list.find((p) => p.id === active)) active = list[0]?.id ?? null;
      setPresets(list);
      setActiveId(active);
      loadedRef.current = true;
    })();
  }, []);

  useEffect(() => {
    if (!loadedRef.current || !presets) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void updateWorkspace({
        presets,
        activePresetId: activeId ?? undefined,
      }).then(() => setSavedAt(new Date()));
    }, 500);
    return () => window.clearTimeout(timerRef.current);
  }, [presets, activeId]);

  const activePreset = useMemo(
    () => presets?.find((p) => p.id === activeId) ?? presets?.[0] ?? null,
    [presets, activeId],
  );

  const pushUndo = useCallback(() => {
    if (!activePreset) return;
    undoStackRef.current.push({
      presetId: activePreset.id,
      preset: { ...activePreset, prompts: [...activePreset.prompts] },
    });
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    setUndoDepth(undoStackRef.current.length);
  }, [activePreset]);

  const undoLastAi = useCallback(() => {
    const item = undoStackRef.current.pop();
    if (!item || !presets) return;
    setUndoDepth(undoStackRef.current.length);
    setPresets(presets.map((p) => (p.id === item.presetId ? item.preset : p)));
  }, [presets]);

  const update = (patch: Partial<Preset>) =>
    setPresets((prev) =>
      prev
        ? prev.map((p) => (p.id === activePreset?.id ? { ...p, ...patch } : p))
        : prev,
    );

  const setPrompts = (fn: (prev: PresetPrompt[]) => PresetPrompt[]) =>
    setPresets((prev) =>
      prev
        ? prev.map((p) =>
            p.id === activePreset?.id ? { ...p, prompts: fn(p.prompts) } : p,
          )
        : prev,
    );

  const selectPreset = (id: string) => {
    if (id && presets?.some((p) => p.id === id)) setActiveId(id);
  };

  const addPreset = () => {
    const preset = newPreset();
    setPresets((prev) => [...(prev ?? []), preset]);
    setActiveId(preset.id);
    return preset.id;
  };

  const removeActivePreset = () => {
    if (!presets) return;
    const next = presets.filter((p) => p.id !== activePreset?.id);
    setPresets(next);
    setActiveId(next[0]?.id ?? null);
  };

  const updatePrompt = (id: string, patch: Partial<PresetPrompt>) =>
    setPrompts((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const addPrompt = () => setPrompts((prev) => [...prev, newPrompt()]);

  const removePrompt = (id: string) =>
    setPrompts((prev) => prev.filter((x) => x.id !== id));

  const removePrompts = (ids: Set<string>) =>
    setPrompts((prev) => prev.filter((x) => !ids.has(x.id)));

  const duplicatePrompts = (ids: Set<string>) =>
    setPrompts((prev) => {
      const next: PresetPrompt[] = [];
      for (const x of prev) {
        next.push(x);
        if (ids.has(x.id))
          next.push({
            ...x,
            id: genId(),
            identifier: genId(),
            name: x.name + " (副本)",
          });
      }
      return next;
    });

  const movePrompt = (id: string, dir: -1 | 1) =>
    setPrompts((prev) => {
      const idx = prev.findIndex((x) => x.id === id);
      const to = idx + dir;
      if (idx < 0 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[to]] = [next[to], next[idx]];
      return next;
    });

  function commitRegexChange(preset: Preset, replace?: Preset, modify?: (library: ReturnType<typeof useRegexLibrary>["library"]) => ReturnType<typeof useRegexLibrary>["library"]) {
    if (!presets || !regex.ready || (replace && !presets.includes(replace))) return false;
    const library = modify ? regex.updateLibrary(modify, "together") : undefined;
    const next = replace ? presets.map((item) => item.id === replace.id ? preset : item) : [...presets, preset];
    window.clearTimeout(timerRef.current);
    setPresets(next);
    setActiveId(preset.id);
    setError("");
    let failed = false;
    void updateWorkspace({ presets: next, activePresetId: preset.id, ...(library ? { regexLibrary: library } : {}) }, (reason) => {
      failed = true;
      setError("预设和正则保存失败：" + String(reason));
    }).then(() => { if (!failed) setSavedAt(new Date()); });
    return true;
  }

  function importPreset(imported: Preset, extract: boolean, replace?: Preset) {
    const preset = { ...imported, id: replace?.id ?? imported.id };
    if (!extract) return commitRegexChange(preset, replace);
    const next = prepareEditablePresetRegex(preset, regex.library);
    return commitRegexChange(next.preset, replace, () => next.library);
  }

  function extractRegex() {
    if (!activePreset) return;
    const next = prepareEditablePresetRegex(activePreset, regex.library);
    if (next.count) commitRegexChange(next.preset, activePreset, () => next.library);
  }

  function saveRegexAssociations(regexAssociations: RegexAssociation[], copies: RegexResource[]) {
    if (!activePreset) return;
    commitRegexChange({ ...activePreset, regexAssociations }, activePreset,
      copies.length ? (library) => ({ ...library, entries: [...library.entries, ...copies] }) : undefined);
  }

  const controller: ChatPanelController = useMemo(
    () => ({
      phase:
        activePreset && activePreset.prompts.some((x) => !x.marker)
          ? "ready"
          : "design",
      systemFor: (mode) => {
        const base = getBasePrompt(customPrompts, "preset");
        if (mode === "generate") return `${base}\n\n${presetGenerateRules()}`;
        if (mode === "modify" && activePreset)
          return `${base}\n\n${presetModifyRules(activePreset)}`;
        return base;
      },
      applyAiJson: (obj, mode) => {
        if (!activePreset) return { ok: false, message: "没有当前预设，请先新建。" };
        if (mode === "generate") {
          const promptsRaw = Array.isArray(obj.prompts)
            ? (obj.prompts as unknown[]).filter((x) => x && typeof x === "object")
            : [];
          if (promptsRaw.length === 0)
            return { ok: false, message: "AI 返回中没有 prompts" };
          pushSnapshot(
            "preset",
            activePreset.id,
            `「${activePreset.name.trim() || "未命名"}」生成前`,
            { targetId: activePreset.id, preset: activePreset },
            "auto",
          );
          pushUndo();
          const prompts = promptsRaw.map((raw) => {
            const r = raw as Record<string, unknown>;
            return {
              ...newPrompt(),
              name: typeof r.name === "string" ? r.name : "",
              role: r.role === "user" || r.role === "assistant" ? r.role : "system",
              content: typeof r.content === "string" ? r.content : "",
              enabled: r.enabled !== false,
            } as PresetPrompt;
          });
          const marker =
            activePreset.prompts.find((x) => x.marker) ?? chatHistoryMarker();
          update({
            name: typeof obj.name === "string" ? obj.name : activePreset.name,
            temperature: typeof obj.temperature === "number" ? obj.temperature : activePreset.temperature,
            topP: typeof obj.top_p === "number" ? obj.top_p : activePreset.topP,
            maxTokens: typeof obj.max_tokens === "number" ? obj.max_tokens : activePreset.maxTokens,
            prompts: [...prompts, marker],
          });
          return { ok: true, message: `✓ 已生成预设（${prompts.length} 个 Prompt）` };
        }

        const parts: string[] = [];
        const paramPatch: Partial<Preset> = {};
        if (typeof obj.temperature === "number") paramPatch.temperature = obj.temperature;
        if (typeof obj.top_p === "number") paramPatch.topP = obj.top_p;
        if (typeof obj.max_tokens === "number") paramPatch.maxTokens = obj.max_tokens;
        if (Object.keys(paramPatch).length) parts.push("参数");

        let updated = 0;
        const missing: string[] = [];
        const promptsRaw = Array.isArray(obj.prompts)
          ? (obj.prompts as unknown[]).filter((x) => x && typeof x === "object")
          : [];
        if (promptsRaw.length) {
          const next = activePreset.prompts.map((x) => ({ ...x }));
          for (const raw of promptsRaw) {
            const { name, patch } = promptPatchFromAi(raw as Record<string, unknown>);
            const target = next.find(
              (x) => x.name.trim() && x.name.trim() === name.trim(),
            );
            if (!target) {
              missing.push(name || "?");
              continue;
            }
            Object.assign(target, patch);
            updated++;
          }
          if (updated > 0) paramPatch.prompts = next;
        }

        if (updated === 0 && Object.keys(paramPatch).length === 0)
          return {
            ok: false,
            message: `没有匹配到可修改的内容${missing.length ? `（未找到 Prompt：${missing.join("、")}）` : ""}`,
          };
        pushUndo();
        update(paramPatch);
        if (updated > 0) parts.push(`${updated} 个 Prompt`);
        return { ok: true, message: `✓ 已更新${parts.join("、")}${missing.length ? `（未找到：${missing.join("、")}）` : ""}` };
      },
    }),
    [activePreset, pushUndo, customPrompts, update],
  );

  const modifyPromptContent = useCallback(
    async (id: string, instruction: string): Promise<ApplyResult> => {
      if (!activePreset) return { ok: false, message: "没有当前预设。" };
      const target = activePreset.prompts.find((x) => x.id === id);
      if (!target) return { ok: false, message: "Prompt 不存在。" };
      const sel = activeProfileId("preset") ?? "";
      const [pid, model] = sel.split("::");
      const profile = apiProfiles.find((p) => p.id === pid);
      if (!profile || !model) return { ok: false, message: "请先在左侧选择模型。" };

      const { system, user } = presetPromptModifyPrompt(activePreset, target, instruction);
      try {
        const rawRes = await chatStream({
          profile,
          model,
          system,
          messages: [{ role: "user", content: user }],
          onDelta: () => {},
        });
        const obj = tryParseJsonObject(rawRes.text);
        if (!obj || typeof (obj as Record<string, unknown>).content !== "string")
          return { ok: false, message: "AI 返回的数据格式不正确，未修改。" };
        pushUndo();
        updatePrompt(id, { content: (obj as { content: string }).content });
        return { ok: true, message: `✓ 已更新「${target.name || "未命名"}」` };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
    [activePreset, activeProfileId, apiProfiles, pushUndo],
  );

  const value: PresetCtx = {
    presets,
    activePreset,
    activeId,
    savedAt,
    selectPreset,
    addPreset,
    removeActivePreset,
    update,
    updatePrompt,
    addPrompt,
    removePrompt,
    removePrompts,
    duplicatePrompts,
    movePrompt,
    importPreset, extractRegex, saveRegexAssociations, error,
    controller,
    modifyPromptContent,
    undoDepth,
    undoLastAi,
    restoreSnapshot: (data: unknown) => {
      const d = data as { targetId?: string; preset?: Preset };
      const targetId = d?.targetId ?? "";
      const snap = d?.preset;
      if (!targetId || !snap || !presets) return;
      setPresets(presets.map((p) => (p.id === targetId ? { ...snap } : p)));
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePresetCtx(): PresetCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePresetCtx 必须在 PresetProvider 内使用");
  return ctx;
}
