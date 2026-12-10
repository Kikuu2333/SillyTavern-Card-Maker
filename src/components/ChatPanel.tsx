import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useWorkspace } from "../storage/workspaceContext";
import type { WorkspaceConfig } from "../storage/workspace";
import {
  EFFORT_LABELS,
  PROVIDER_LABELS,
  type ApiProfile,
  type FeatureKey,
  type ReasoningEffort,
} from "../ai/types";
import { useChat, type ChatMessage, type FinalizeResult } from "../features/chat/useChat";
import { tryParseJsonObject } from "../utils/json";
import { getBasePrompt } from "../ai/prompts";
import { importTextSources, isTauri } from "../utils/fileio";
import { classifyRequestMessages, createAttachmentMessage } from "../features/chat/messageContent";
import { useAuthoringSources } from "../features/chat/useAuthoringSources";
import { normalizeWorldBookReferences, type ReferenceMode } from "../features/chat/worldBookReferences";
import { buildAuthoringContext, worldBookInventory } from "../ai/authoringContext";
import type { ContextPart } from "../ai/contextBudget";
import { prepareChatRequest } from "../ai/chat";
import { ApiUsageDetails, ContextBudgetDetails } from "./ContextBudgetDetails";
import { WorldBookReferencePicker } from "./WorldBookReferencePicker";
import { DEFAULT_MAX_DEPTH, DEFAULT_MAX_FILES } from "../features/chat/workspaceFiles";
import { genId } from "../utils/id";
import LoadingIndicator from "./LoadingIndicator";
import { useCharacterCtx } from "../features/character/characterContext";
import { useWorldBookCtx } from "../features/worldbook/worldbookContext";
import { normalizeWorldBookAuthoring } from "../features/worldbook/aiOperations";
import { WorldBookAuthoringDialog } from "../features/worldbook/WorldBookAuthoringDialog";
import { usePresetCtx } from "../features/preset/presetContext";
import type { PageMeta } from "../types";
import type { ChatPanelController } from "../features/character/characterContext";

interface Attachment {
  id: string;
  name: string;
  content: string;
}

function timeAgo(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}

function fmtMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function fmtK(n: number): string {
  return n >= 1_000_000 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n);
}

/** Q 版极简人形图标（内置提示词 / Persona） */
function PersonaIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <circle cx="12" cy="7.5" r="4" />
      <path d="M4.5 21c0-4.1 3.4-7 7.5-7s7.5 2.9 7.5 7v1h-15z" />
    </svg>
  );
}

/** 极简线稿灯泡（深度思考） */
function BulbIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 3a6 6 0 0 0-4 10.5c.7.6 1 1.4 1 2.5h6c0-1.1.3-1.9 1-2.5A6 6 0 0 0 12 3z" />
      <path d="M9.5 19h5M10.5 21.5h3" />
    </svg>
  );
}

/** 文件名显示：超过 15 字截断 */
function fileName(name: string): string {
  return name.length > 15 ? name.slice(0, 15) + "…" : name;
}

/**
 * 左侧 AI 聊天面板。
 * 会话侧栏（唯一一条窄栏）= 会话列表 + 消息导航横杠；
 * 预览浮窗 Portal 到 body，最高层级。
 */
interface ChatPanelProps {
  page: PageMeta;
  onOpenSettings: () => void;
  controller?: ChatPanelController;
  extraContext?: () => ContextPart[];
  requestAction?: string;
  awaitingReview?: boolean;
  extraUndo?: { depth: number; fn(): void };
  authorizedRetry?: { sessionId: string; token: string; instruction: string };
  consumeRetry?(token: string): void;
}

export default function ChatPanel(props: ChatPanelProps & { chat?: ReturnType<typeof useChat> }) {
  return props.chat ? <ChatPanelContent {...props} chat={props.chat} /> : <DefaultChatPanel {...props} />;
}

function DefaultChatPanel(props: ChatPanelProps) {
  const chat = useChat(props.page.id as FeatureKey);
  return <ChatPanelContent {...props} chat={chat} />;
}

function ChatPanelContent({ page, onOpenSettings, controller, extraContext, requestAction, awaitingReview, extraUndo,
  chat, authorizedRetry, consumeRetry }: ChatPanelProps & { chat: ReturnType<typeof useChat> }) {
  const feature = page.id as FeatureKey;
  const {
    apiProfiles,
    activeProfileId,
    setActiveProfile,
    customPrompts,
    setCustomPrompt,
    settings,
    updateSettings,
    theme,
    skills,
    setSkills,
    activeSkillIds,
    toggleSkill,
    effortOf,
    setEffort,
    workspaceOf,
    setWorkspace,
  } = useWorkspace();
  const characterCtx = useCharacterCtx();
  const worldbookCtx = useWorldBookCtx();
  const presetCtx = usePresetCtx();
  const {
    sessions,
    saveError,
    activeSessionId,
    worldBookReferences,
    setWorldBookReferences,
    messages,
    streaming,
    send,
    runFromHistory,
    stop,
    regenerate,
    editResend,
    clear,
    newSession,
    selectSession,
    deleteSession,
  } = chat;
  const [input, setInput] = useState("");
  const [notice, setNotice] = useState("");
  const [promptOpen, setPromptOpen] = useState(false);
  const [skillOpen, setSkillOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const [effortOpen, setEffortOpen] = useState(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingText, setEditingText] = useState("");
  const [openThinking, setOpenThinking] = useState<Set<number>>(new Set());
  const [navIdx, setNavIdx] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    x: number;
    y: number;
    title: string;
    body: string;
  } | null>(null);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [referencesOpen, setReferencesOpen] = useState(false);
  const { workspace, files: workspaceFiles, sources, activeBook, targetId } = useAuthoringSources(feature);
  const [authoringOpen, setAuthoringOpen] = useState(false);
  const [worldBookModes, setWorldBookModes] = useState(() => new Map<string, "chat" | "modify">());
  const editingBook = feature === "worldbook" ? activeBook : null;
  const awaitingPlan = awaitingReview || feature === "worldbook" && Boolean(worldbookCtx.aiReview && !worldbookCtx.aiReview.applied);
  const sendMode = (editingBook ? worldBookModes.get(editingBook.id) : undefined)
    ?? (controller?.phase === "ready" ? "modify" : "chat");
  const authoring = normalizeWorldBookAuthoring(editingBook ? settings.worldBookAuthoring?.[editingBook.id] : undefined);
  const targetKey = JSON.stringify([targetId ?? null]);
  const savedReferences = worldBookReferences?.[targetKey];
  const references = useMemo(() => normalizeWorldBookReferences(savedReferences), [savedReferences]);
  const { scan, selection: workspaceSelection } = workspaceFiles;
  const selectedPaths = new Set(workspaceSelection?.paths);
  const availablePaths = new Set(scan?.files.map((file) => file.relativePath));
  const missingPaths = [...selectedPaths].filter((path) => !availablePaths.has(path));
  const unresolvedLegacy = workspaceSelection?.unresolved ?? workspace?.unresolvedLegacy ?? [];
  const [pickingWorkspace, setPickingWorkspace] = useState(false);

  useEffect(() => {
    if (!workspace || workspace.selectionVersion || !workspaceSelection || workspaceSelection.unresolved.length) return;
    setWorkspace(feature, { ...workspace, included: workspaceSelection.paths, selectionVersion: 1 });
  }, [feature, setWorkspace, workspace, workspaceSelection]);
  const [ctxOpen, setCtxOpen] = useState(false);
  useEffect(() => {
    if (!ctxOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setCtxOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [ctxOpen]);
  const [ctxAnchor, setCtxAnchor] = useState<{ x: number; y: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const msgRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const thinkRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const userToggledRef = useRef<Set<number>>(new Set());

  const expandThinkingDefault = settings.expandThinking !== false;

  const undo = extraUndo ?? (
    feature === "character"
      ? { depth: characterCtx.undoDepth, fn: characterCtx.undoLastAi }
      : feature === "worldbook"
        ? { depth: worldbookCtx.undoDepth, fn: worldbookCtx.undoLastAi }
        : feature === "preset"
          ? { depth: presetCtx.undoDepth, fn: presetCtx.undoLastAi }
          : null);

  let selectedValue = activeProfileId(feature) ?? "";
  if (selectedValue && !selectedValue.includes("::")) {
    const p = apiProfiles.find((x) => x.id === selectedValue);
    selectedValue = p?.models.length ? `${p.id}::${p.models[0]}` : "";
  }
  const effort = effortOf(feature);

  const selProfile = useMemo((): { profile: ApiProfile; model: string } | null => {
    const [pid, model] = selectedValue.split("::");
    const profile = apiProfiles.find((p) => p.id === pid);
    if (!profile || !model) return null;
    return { profile, model };
  }, [selectedValue, apiProfiles]);
  const resolveSelection = () => selProfile;

  // 新回复开始时按设置默认展开/折叠思考（用户手动操作过的除外）
  useEffect(() => {
    if (!streaming || messages.length === 0) return;
    const last = messages.length - 1;
    if (userToggledRef.current.has(last)) return;
    setOpenThinking((prev) => {
      const next = new Set(prev);
      if (expandThinkingDefault) next.add(last);
      else next.delete(last);
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, streaming]);

  // 思考流式跟随：思考内容窗口滚到底
  useEffect(() => {
    if (!streaming) return;
    const last = messages.length - 1;
    if (messages[last]?.reasoning) {
      thinkRefs.current.get(last)?.scrollTo({ top: 1e9 });
    }
  }, [messages, streaming]);

  // 聊天流式跟随：接近底部才自动滚（用户上翻不强拉）
  useEffect(() => {
    const el = listRef.current;
    if (!el || messages.length === 0 || !streaming) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom) el.scrollTo({ top: el.scrollHeight });
  }, [messages, streaming]);

  const onListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const elTop = el.getBoundingClientRect().top;
    let cur = 0;
    messages.forEach((m, i) => {
      if (m.role !== "user") return;
      const r = m.id ? msgRefs.current.get(m.id) : undefined;
      if (r && r.getBoundingClientRect().top - elTop < 100) cur = i;
    });
    setNavIdx(cur);
  };

  const flashNotice = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice(""), 3000);
  };

  /** rAF ease-out 平滑滚动（约 450ms） */
  const smoothScrollTo = (target: number) => {
    const el = listRef.current;
    if (!el) return;
    const start = el.scrollTop;
    const delta = Math.max(0, target) - start;
    const dur = 450;
    const t0 = performance.now();
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      el.scrollTop = start + delta * e;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  /** 按 messageId 跳转：平滑滚动 + 轻微高亮淡出 */
  const jumpTo = (id: string) => {
    const el = listRef.current;
    const node = msgRefs.current.get(id);
    if (!el || !node) return;
    const target =
      el.scrollTop +
      (node.getBoundingClientRect().top - el.getBoundingClientRect().top) -
      el.clientHeight / 2 +
      node.clientHeight / 2;
    smoothScrollTo(target);
    setHighlightId(id);
    window.setTimeout(() => setHighlightId(null), 1300);
  };

  const buildSystem = useCallback((mode: "chat" | "generate" | "modify") => {
    const editable = mode !== "chat" ? editingBook ?? undefined : undefined;
    return [
      { category: "system" as const, text: controller?.systemFor(mode) ?? getBasePrompt(customPrompts, feature) },
      ...(editable ? [worldBookInventory(editable)] : []),
      ...buildAuthoringContext(sources, { manual: references, editable, editableBodies: authoring.bodies }),
      ...(extraContext?.() ?? []),
    ];
  }, [controller, customPrompts, feature, sources, references, editingBook, authoring.bodies, extraContext]);

  const applyStructured = (raw: string, mode: "generate" | "modify", sessionId: string): FinalizeResult => {
    if (!controller) return { message: raw };
    const obj = tryParseJsonObject(raw);
    if (!obj) {
      return {
        message: `AI返回的数据格式不正确（原始回复见下）：\n\n${raw.slice(0, 2000)}`,
        error: true,
      };
    }
    const res = controller.applyAiJson(obj, mode, raw, sessionId);
    return {
      message: res.ok ? res.message : `${res.message}\n\n${raw.slice(0, 2000)}`,
      error: !res.ok,
    };
  };

  /** 组装新消息：文字气泡 + 每个附件独立气泡（均带唯一 id） */
  const buildItems = (): ChatMessage[] => {
    const text = input.trim();
    return [
      ...(text ? [{ role: "user" as const, content: text, id: genId() }] : []),
      ...attachments.map((a) => createAttachmentMessage(genId(), a.name, a.content)),
    ];
  };

  const workspaceIssue = unresolvedLegacy.length
    ? "旧工作区中有无法确认的文件，请打开工作区重新勾选并清除旧记录。"
    : workspaceFiles.blocked;
  const checkWorkspace = () => {
    if (workspaceIssue) flashNotice(workspaceIssue);
    return !workspaceIssue;
  };

  const doSend = () => {
    if (streaming || awaitingPlan) return;
    const items = buildItems();
    if (items.length === 0) return;
    const sel = resolveSelection();
    if (!sel) return flashNotice("请先在顶部选择模型后再发送。");
    if (!checkWorkspace()) return;
    const mode = sendMode;
    const accepted = send(items, sel.profile, sel.model, {
      system: buildSystem(mode),
      effort,
      finalize: mode === "modify" && controller ? (raw, sessionId) => applyStructured(raw, "modify", sessionId) : undefined,
    });
    if (accepted) {
      setInput("");
      setAttachments([]);
      userToggledRef.current.clear();
    }
  };

  const doGenerate = () => {
    if (streaming || awaitingPlan || !controller) return;
    if (!checkWorkspace()) return;
    const sel = resolveSelection();
    if (!sel) return flashNotice("请先在顶部选择模型。");
    const items = editingBook || feature === "regex" || feature === "protocol" ? buildItems() : [];
    if (!messages.length && !items.length)
      return flashNotice("先输入创作要求，或与 AI 讨论设定。");
    if (feature === "worldbook" && !editingBook) return flashNotice("请先新建世界书。");
    if (feature !== "worldbook" && controller.phase === "ready" &&
      !window.confirm("重新生成会替换当前表单内容，是否继续？")) return;
    const options = {
      system: buildSystem("generate"), effort,
      finalize: (raw: string, sessionId: string) => applyStructured(raw, "generate", sessionId),
    };
    userToggledRef.current.clear();
    const accepted = items.length
      ? send(items, sel.profile, sel.model, options)
      : runFromHistory(sel.profile, sel.model, options);
    if (!accepted) return;
    if (editingBook) setWorldBookModes((previous) => new Map(previous).set(editingBook.id, "modify"));
    if (items.length) {
      setInput("");
      setAttachments([]);
    }
  };

  const retried = useRef("");
  useEffect(() => {
    if (!authorizedRetry || authorizedRetry.sessionId !== activeSessionId || streaming || awaitingPlan ||
      retried.current === authorizedRetry.token) return;
    retried.current = authorizedRetry.token;
    const selection = resolveSelection();
    const accepted = selection && checkWorkspace() && send([
      { role: "user", content: authorizedRetry.instruction, id: genId() },
    ], selection.profile, selection.model, {
      system: buildSystem("generate"),
      effort,
      finalize: (raw, sessionId) => applyStructured(raw, "generate", sessionId),
    });
    if (!accepted) flashNotice("未重新生成计划。请检查模型及上下文设置，再次发起创作。");
    consumeRetry?.(authorizedRetry.token);
  });

  const retryOptions = () => {
    const mode = editingBook ? sendMode : "chat";
    return {
      effort,
      system: buildSystem(mode),
      finalize: mode === "modify" && controller ? (raw: string, sessionId: string) => applyStructured(raw, mode, sessionId) : undefined,
    };
  };

  const doRegenerate = () => {
    const sel = resolveSelection();
    if (!sel || awaitingPlan || !checkWorkspace()) return;
    userToggledRef.current.clear();
    regenerate(sel.profile, sel.model, retryOptions());
  };

  const doEditResend = () => {
    if (editingIndex === null || awaitingPlan) return;
    const sel = resolveSelection();
    if (!sel) return flashNotice("请先在顶部选择模型。");
    if (!checkWorkspace()) return;
    if (editResend(editingIndex, editingText, sel.profile, sel.model, retryOptions())) {
      setEditingIndex(null);
      setEditingText("");
    }
  };

  const addFiles = async () => {
    try {
      const files = await importTextSources();
      if (!files || files.length === 0) return;
      for (const f of files) {
        let bad = 0;
        for (let index = f.text.indexOf("\uFFFD"); index !== -1; index = f.text.indexOf("\uFFFD", index + 1)) {
          bad++;
        }
        if (bad / Math.max(1, f.text.length) > 0.02) {
          flashNotice(`「${f.name}」似乎不是文本文件，已跳过。`);
          continue;
        }
        setAttachments((prev) => [...prev, { id: genId(), name: f.name, content: f.text }]);
      }
    } catch (e) {
      flashNotice(`读取文件失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const pickWorkspaceDir = async () => {
    if (!isTauri()) return flashNotice("工作区目录需要在桌面应用中打开。");
    setPickingWorkspace(true);
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const path = await open({ multiple: false, directory: true });
      if (typeof path !== "string") return;
      if (path === workspace?.path) workspaceFiles.refresh();
      else setWorkspace(feature, {
        path, included: [], selectionVersion: 1,
        maxFiles: workspace?.maxFiles, maxDepth: workspace?.maxDepth,
      });
    } catch (e) {
      flashNotice(`选择工作区失败：${String(e)}`);
    } finally {
      setPickingWorkspace(false);
    }
  };

  const updateWorkspaceSelection = (included: string[], unresolved = unresolvedLegacy) => {
    if (!workspace) return;
    setWorkspace(feature, { ...workspace, included, selectionVersion: 1, unresolvedLegacy: unresolved });
  };

  const saveScanLimits = (form: HTMLFormElement, config: WorkspaceConfig) => {
    const data = new FormData(form);
    const count = String(data.get("maxFiles") ?? "").trim();
    const depth = String(data.get("maxDepth") ?? "").trim();
    const maxFiles = count === "" ? null : Number(count);
    const maxDepth = depth === "" ? null : Number(depth);
    if ((maxFiles !== null && (!Number.isSafeInteger(maxFiles) || maxFiles < 1)) ||
        (maxDepth !== null && (!Number.isSafeInteger(maxDepth) || maxDepth < 0))) {
      return flashNotice("最大文件数须为正整数，深度须为非负整数。留空表示不限。");
    }
    setWorkspace(feature, { ...config, maxFiles, maxDepth });
  };

  const deferredInput = useDeferredValue(input);
  const deferredMessages = useDeferredValue(messages);
  const deferredAttachments = useDeferredValue(attachments);
  const lastReply = useMemo(() => [...messages].reverse().find((message) => message.role === "assistant"), [messages]);
  const lastUsage = lastReply?.usage;
  const ctxBudget = useMemo(() => ctxOpen && !streaming && !workspaceIssue && selProfile ? prepareChatRequest({
    ...selProfile,
    effort,
    system: buildSystem(sendMode),
    messages: classifyRequestMessages([
      ...deferredMessages,
      ...(deferredInput.trim() ? [{ role: "user" as const, content: deferredInput.trim() }] : []),
      ...deferredAttachments.map((attachment) => createAttachmentMessage(attachment.id, attachment.name, attachment.content)),
    ], deferredMessages.length),
  }).budget : undefined, [ctxOpen, streaming, workspaceIssue, selProfile, effort, buildSystem, sendMode, deferredMessages, deferredInput, deferredAttachments]);
  const gaugeBudget = ctxBudget ?? lastReply?.contextEstimate;
  const ctxPct = gaugeBudget ? (gaugeBudget.input + gaugeBudget.outputReserve) / gaugeBudget.window : 0;

  const navPreview = (i: number): { title: string; body: string } => {
    const m = messages[i];
    if (!m) return { title: "", body: "" };
    if (m.type === "file")
      return {
        title: `📎 ${fileName(m.content)}`,
        body: `文件附件（${(m.contentData?.length ?? 0).toLocaleString()} 字符）`,
      };
    return {
      title: m.role === "user" ? "你" : "AI",
      body: m.content.replace(/\s+/g, " ").slice(0, 300),
    };
  };

  // 导航：只保留用户消息（含附件气泡）
  const userNav = messages
    .map((m, idx) => ({ m, idx }))
    .filter((x) => x.m.role === "user");
  const lastIdx = messages.length - 1;

  return (
    <div className="chat-font-zone flex h-full min-h-0">
      {/* 会话侧栏（唯一窄栏）：顶按钮 + 会话列表（展开时）+ 消息导航横杠 */}
      <div
        className={
          "flex shrink-0 flex-col border-r border-border bg-panel transition-all duration-200 " +
          (sidebarOpen ? "w-52" : "w-10")
        }
      >
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-1.5">
          <button
            className="rounded-md px-1.5 py-1 text-sm text-muted hover:bg-panel-2 hover:text-text"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? "收起会话列表" : "展开会话列表"}
          >
            {sidebarOpen ? "«" : "☰"}
          </button>
          <button
            className="ml-auto rounded-md px-1.5 py-1 text-sm text-muted hover:bg-panel-2 hover:text-text"
            onClick={newSession}
            title="新对话"
          >
            ＋
          </button>
        </div>
        {sidebarOpen && (
          <div className="max-h-[50%] min-h-0 shrink-0 overflow-y-auto border-b border-border py-1">
            {(sessions ?? []).map((s) => (
              <div
                key={s.id}
                className={
                  "group flex cursor-pointer items-center gap-1 px-2 py-1.5 text-xs transition-colors " +
                  (s.id === activeSessionId
                    ? "bg-panel-2 font-medium text-text"
                    : "text-muted hover:bg-panel-2/60 hover:text-text")
                }
                onClick={() => selectSession(s.id)}
                title={s.title}
              >
                <span className="min-w-0 flex-1 truncate">{s.title || "新对话"}</span>
                <span className="shrink-0 text-[10px] opacity-60">
                  {timeAgo(s.updatedAt)}
                </span>
                <button
                  className="shrink-0 px-0.5 text-danger opacity-0 transition-opacity hover:underline group-hover:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteSession(s.id);
                  }}
                  title="删除对话"
                >
                  ✕
                </button>
              </div>
            ))}
            {(sessions?.length ?? 0) === 0 && (
              <p className="px-2 py-2 text-center text-xs text-muted">暂无历史对话</p>
            )}
          </div>
        )}

        {/* 消息导航横杠区（仅用户消息，在此栏内部） */}
        <div className="relative min-h-0 flex-1">
          {userNav.length > 0 &&
            userNav.map((entry, k) => (
              <div
                key={entry.m.id ?? entry.idx}
                className="absolute left-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center"
                style={{ top: `${((k + 0.5) / userNav.length) * 100}%` }}
              >
                <button
                  className={
                    "flex h-6 items-center rounded px-1.5 " +
                    (entry.idx === navIdx ? "" : "opacity-80 hover:opacity-100")
                  }
                  onClick={() => entry.m.id && jumpTo(entry.m.id)}
                  onMouseEnter={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    const p = navPreview(entry.idx);
                    setPreview({ x: r.right + 8, y: r.top, ...p });
                  }}
                  onMouseLeave={() => setPreview(null)}
                  title="跳转到此消息"
                >
                  <span
                    className={
                      "block rounded transition-all " +
                      (entry.idx === navIdx
                        ? "h-[3px] w-6 bg-accent"
                        : "h-[3px] w-5 bg-muted/70 group-hover:bg-muted")
                    }
                  />
                </button>
              </div>
            ))}
        </div>
      </div>

      {/* 预览浮窗：Portal 到 body，最高层级，不被消息遮挡/裁剪 */}
      {preview &&
        createPortal(
          <div
            className="fixed z-[9999] w-56 rounded-md border border-border bg-panel p-2 text-left shadow-xl"
            style={{
              left: Math.min(preview.x, window.innerWidth - 240),
              top: Math.max(8, Math.min(preview.y - 8, window.innerHeight - 170)),
            }}
          >
            <div className="mb-1 truncate text-xs font-medium">{preview.title}</div>
            <div className="line-clamp-6 break-words text-[11px] leading-4 text-muted">
              {preview.body}
            </div>
          </div>,
          document.body,
        )}

      {/* 主区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 顶部：状态 + 撤销（左）… 提示词 + 模型（右） */}
        <div className="flex h-10 shrink-0 flex-nowrap items-center gap-2 overflow-hidden border-b border-border px-3">
          <span className="shrink-0 rounded bg-panel-2 px-2 py-0.5 text-xs text-muted">
            {streaming ? (
              <span className="text-accent">生成中…</span>
            ) : (
              <>{(feature === "regex" || feature === "protocol") ? (awaitingReview ? "待确认" : "讨论与创作") : feature === "worldbook" ? (awaitingPlan ? "待确认" : sendMode === "modify" ? "增量创作" : "讨论")
                : controller?.phase === "ready" ? "已生成 · 聊天即修改" : "设计中"}</>
            )}
          </span>
          {undo && (
            <button
              className="btn btn-ghost shrink-0 px-2 py-0.5 text-xs"
              disabled={undo.depth === 0}
              onClick={undo.fn}
              title="撤销最近一次 AI 修改（最多 20 步）"
            >
              撤销AI修改{undo.depth > 0 ? `(${undo.depth})` : ""}
            </button>
          )}
          <div className="flex-1" />
          <button
            className={"btn shrink-0 gap-1.5 px-2 py-1 text-xs " + (promptOpen ? "text-accent" : "")}
            onClick={() => setPromptOpen((v) => !v)}
            title="编辑本功能的内置提示词（Persona）"
          >
            <PersonaIcon className="h-4 w-4 text-accent" />
            提示词
          </button>
          {apiProfiles.length === 0 ? (
            <button
              className="shrink-0 rounded-md border border-accent/50 bg-accent/10 px-2 py-1 text-xs text-accent hover:bg-accent/20"
              onClick={onOpenSettings}
            >
              未配置 API →
            </button>
          ) : (
            <select
              className="max-w-[40%] shrink-0 truncate rounded-md border border-border bg-panel-2 px-2 py-1 text-xs text-muted"
              value={selectedValue}
              onChange={(e) => setActiveProfile(feature, e.target.value || undefined)}
              title="当前模型（API 配置 · 模型）"
            >
              <option value="">选择模型</option>
              {apiProfiles.map((p) => (
                <optgroup key={p.id} label={p.name.trim() || PROVIDER_LABELS[p.type]}>
                  {p.models.length > 0 ? (
                    p.models.map((m) => (
                      <option key={m} value={`${p.id}::${m}`}>
                        {m}
                      </option>
                    ))
                  ) : (
                    <option value={p.id} disabled>
                      （未配置模型）
                    </option>
                  )}
                </optgroup>
              ))}
            </select>
          )}
        </div>

        {promptOpen && (
          <div className="shrink-0 space-y-2 border-b border-border bg-panel-2/50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">
                「{page.title}」内置提示词（留空使用默认）
              </span>
              <button
                className="btn btn-ghost"
                onClick={() => setCustomPrompt(feature, "")}
                title="清空自定义，恢复程序默认提示词"
              >
                恢复默认
              </button>
            </div>
            <textarea
              className="textarea resize-none font-mono text-xs"
              rows={8}
              value={customPrompts[feature] ?? ""}
              onChange={(e) => setCustomPrompt(feature, e.target.value)}
              placeholder={'在此输入自定义提示词，例如：\n人物描写要详细，对话自然，禁止脸谱化。'}
            />
            <p className="text-xs leading-4 text-muted">
              实际发送 = 此提示词 + 程序按阶段附加的规则。修改自动保存。
            </p>
          </div>
        )}

        {/* 消息区 */}
        <div
          ref={listRef}
          onScroll={onListScroll}
          className="relative min-h-0 flex-1 overflow-y-auto p-3"
        >
          {messages.length === 0 ? (
            <div className="mt-8 text-center text-xs leading-6 text-muted">
              和 AI 聊聊你想做点什么吧。
              <br />
              先讨论设计，确认后点击「正式生成」。
            </div>
          ) : (
            <div className="space-y-3">
              {messages.map((m, i) => (
                <div
                  key={m.id ?? i}
                  ref={(el) => {
                    if (m.id && el) msgRefs.current.set(m.id, el);
                    else if (m.id) msgRefs.current.delete(m.id);
                  }}
                  className={highlightId && m.id === highlightId ? "stcm-msg-flash" : undefined}
                >
                  {/* 极简思考行 */}
                  {feature !== "protocol" && m.role === "assistant" && m.reasoning ? (
                    <div className="mr-8 mb-1">
                      <button
                        className="flex items-center gap-1 text-[11px] text-muted/80 hover:text-muted"
                        onClick={() => {
                          userToggledRef.current.add(i);
                          setOpenThinking((prev) => {
                            const next = new Set(prev);
                            if (next.has(i)) next.delete(i);
                            else next.add(i);
                            return next;
                          });
                        }}
                      >
                        <BulbIcon className="h-3.5 w-3.5" />
                        {i === lastIdx && streaming && !m.content
                          ? "思考中…"
                          : `思考了 ${m.thinkingMs ? fmtMs(m.thinkingMs) : "…"} ${openThinking.has(i) ? "⌃" : "⌄"}`}
                      </button>
                      {openThinking.has(i) && (
                        <div
                          ref={(el) => {
                            if (el) thinkRefs.current.set(i, el);
                            else thinkRefs.current.delete(i);
                          }}
                          className="mt-1 max-h-44 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-[11px] leading-relaxed text-muted/90"
                        >
                          {m.reasoning}
                        </div>
                      )}
                    </div>
                  ) : null}

                  {m.type === "file" ? (
                    <div className="ml-8 flex max-w-[75%] items-center gap-2 rounded-lg border border-border bg-panel-2 px-3 py-2">
                      <span className="text-base">📄</span>
                      <span className="truncate text-sm text-text/90" title={m.content}>
                        {fileName(m.content)}
                      </span>
                      <span className="shrink-0 text-[10px] text-muted">
                        {(m.contentData?.length ?? 0).toLocaleString()} 字符
                      </span>
                    </div>
                  ) : (
                    <div
                      className={
                        "whitespace-pre-wrap break-words rounded-lg px-3 py-2 leading-relaxed " +
                        (m.role === "user"
                          ? "ml-8 bg-accent/15"
                          : m.error
                            ? "mr-8 border border-danger/40 bg-danger/10 text-danger"
                            : "mr-8 border border-border bg-panel-2 text-text/90")
                      }
                    >
                      {m.content ||
                        (i === lastIdx && streaming ? (
                          <LoadingIndicator
                            effect={settings.loadingEffect ?? "auto"}
                            theme={theme}
                          />
                        ) : (
                          ""
                        ))}
                      {m.content && i === lastIdx && streaming && (
                        <span className="ml-0.5 inline-block h-3 w-2 animate-pulse bg-accent align-middle" />
                      )}
                    </div>
                  )}

                  {/* 信息栏：编辑 + token/性能（RikkaHub 风格） */}
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-muted/80">
                    {m.type !== "file" && m.role === "user" && !streaming && editingIndex !== i ? (
                      <button
                        className="opacity-60 hover:text-accent"
                        onClick={() => {
                          setEditingIndex(i);
                          setEditingText(m.content);
                        }}
                        title="编辑并重发"
                      >
                        ✏️ 编辑
                      </button>
                    ) : null}
                    {m.role === "user" && m.usage?.prompt !== undefined && (
                      <span title="本条消息触发的输入 Token">↑ {fmtK(m.usage.prompt)} 输入</span>
                    )}
                    {m.role === "assistant" && m.usage ? (
                      <>
                        {m.usage.prompt !== undefined && (
                          <span title="输入 Token（缓存命中）">
                            ↑ {fmtK(m.usage.prompt)} 输入
                            {m.usage.cached !== undefined ? `（${fmtK(m.usage.cached)} 缓存）` : ""}
                          </span>
                        )}
                        {m.usage.completion !== undefined && (
                          <span title="输出 Token">↓ {fmtK(m.usage.completion)} 输出</span>
                        )}
                        {m.usage.firstMs !== undefined && (
                          <span title="首字延迟">◷ {fmtMs(m.usage.firstMs)} 首字</span>
                        )}
                        {m.usage.totalMs !== undefined && (
                          <span title="总响应耗时">◷ {fmtMs(m.usage.totalMs)} 响应</span>
                        )}
                        {m.usage.tps !== undefined && (
                          <span title="输出速度">⚡ {m.usage.tps.toFixed(1)} tok/s</span>
                        )}
                      </>
                    ) : m.role === "assistant" && m.elapsedMs && !streaming ? (
                      <span title="总响应耗时">◷ {fmtMs(m.elapsedMs)} 响应</span>
                    ) : null}
                  </div>

                  {/* 编辑态 */}
                  {editingIndex === i && (
                    <div className="mt-1 space-y-2 rounded-lg border border-accent/40 bg-accent/5 p-2">
                      <textarea
                        className="textarea resize-none text-sm"
                        rows={3}
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        autoFocus
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          className="btn btn-ghost"
                          onClick={() => {
                            setEditingIndex(null);
                            setEditingText("");
                          }}
                        >
                          取消
                        </button>
                        <button className="btn btn-primary" onClick={doEditResend}>
                          重发（此消息之后的内容将被替换）
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Skill 面板 */}
          {skillOpen && (
            <div className="absolute inset-0 z-10 bg-bg/95 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold">Skill 库</span>
                <div className="flex gap-2">
                  <button
                    className="btn btn-ghost"
                    onClick={() =>
                      setSkills([...skills, { id: genId(), name: "新 Skill", content: "" }])
                    }
                  >
                    + 新建
                  </button>
                  <button className="btn" onClick={() => setSkillOpen(false)}>
                    关闭
                  </button>
                </div>
              </div>
              <p className="mb-2 text-xs leading-4 text-muted">
                Skill 是可复用的提示词片段，勾选后会在当前聊天的每次请求中注入。
              </p>
              <div className="space-y-2 overflow-y-auto pb-4">
                {skills.length === 0 && (
                  <p className="py-6 text-center text-xs text-muted">
                    还没有 Skill，点「+ 新建」创建一个。
                  </p>
                )}
                {skills.map((s) => (
                  <div key={s.id} className="card space-y-2 p-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={activeSkillIds(feature).includes(s.id)}
                        onChange={() => toggleSkill(feature, s.id)}
                        title="在此聊天启用"
                      />
                      <input
                        className="input flex-1"
                        value={s.name}
                        onChange={(e) =>
                          setSkills(
                            skills.map((x) =>
                              x.id === s.id ? { ...x, name: e.target.value } : x,
                            ),
                          )
                        }
                        placeholder="Skill 名称"
                      />
                      <button
                        className="btn text-danger"
                        onClick={() => {
                          if (window.confirm(`确定删除 Skill「${s.name || "未命名"}」吗？`))
                            setSkills(skills.filter((x) => x.id !== s.id));
                        }}
                      >
                        删除
                      </button>
                    </div>
                    <textarea
                      className="textarea resize-none text-xs"
                      rows={4}
                      value={s.content}
                      onChange={(e) =>
                        setSkills(
                          skills.map((x) =>
                            x.id === s.id ? { ...x, content: e.target.value } : x,
                          ),
                        )
                      }
                      placeholder="Skill 内容（提示词片段），例如：人物描写多用感官细节，避免抽象形容。"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
          {referencesOpen && (
            <div className="absolute inset-0 z-10 flex flex-col overflow-y-auto bg-bg/95 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">世界书参考</h2>
                <button className="btn" onClick={() => setReferencesOpen(false)}>关闭</button>
              </div>
              <label className="mb-2 block">
                <span className="label">当前会话的参考范围</span>
                <select className="input" value={references.mode} disabled={sessions === null} onChange={(event) => {
                  const mode = event.target.value as ReferenceMode;
                  setWorldBookReferences(targetKey, {
                    ...references, mode, wholeBookId: references.wholeBookId ?? activeBook?.id ?? sources.books[0]?.id,
                  });
                }}>
                  <option value="off">关闭额外参考</option>
                  <option value="full">完整参考整本世界书</option>
                  <option value="manual">手动选择参考范围</option>
                </select>
              </label>
              {references.mode !== "off" && (
                <WorldBookReferencePicker key={JSON.stringify([activeSessionId, targetKey, references.mode])}
                  books={sources.books} selection={references} initialBookId={activeBook?.id}
                  onChange={(next) => setWorldBookReferences(targetKey, next)} />
              )}
            </div>
          )}
          {/* 工作区面板 */}
          {workspaceOpen && (
            <div className="absolute inset-0 z-10 flex flex-col overflow-y-auto bg-bg/95 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">📂 工作区</span>
                <div className="flex gap-2">
                  <button
                    className="btn btn-ghost"
                    disabled={pickingWorkspace}
                    onClick={() => void pickWorkspaceDir()}
                  >
                    选择文件夹
                  </button>
                  {workspace && (
                    <button className="btn btn-ghost" disabled={workspaceFiles.loading} onClick={workspaceFiles.refresh}>
                      {workspaceFiles.loading ? "扫描中…" : "⟳ 刷新"}
                    </button>
                  )}
                  {workspace && (
                    <button className="btn btn-ghost" onClick={() => setWorkspace(feature, undefined)}>移除工作区</button>
                  )}
                  <button className="btn" onClick={() => setWorkspaceOpen(false)}>关闭</button>
                </div>
              </div>
              {workspace ? (
                <>
                  <p className="mb-1 truncate text-xs text-muted" title={workspace.path}>{workspace.path}</p>
                  <form
                    key={JSON.stringify([workspace.path, workspace.maxFiles, workspace.maxDepth])}
                    className="mb-2 flex flex-wrap items-end gap-2 text-xs"
                    onSubmit={(event) => { event.preventDefault(); saveScanLimits(event.currentTarget, workspace); }}
                  >
                    <label>最大文件数
                      <input className="input ml-1 w-20" name="maxFiles" type="number" min="1" placeholder="不限"
                        defaultValue={workspace.maxFiles === null ? "" : workspace.maxFiles ?? DEFAULT_MAX_FILES} />
                    </label>
                    <label>子目录深度
                      <input className="input ml-1 w-20" name="maxDepth" type="number" min="0" placeholder="不限"
                        defaultValue={workspace.maxDepth === null ? "" : workspace.maxDepth ?? DEFAULT_MAX_DEPTH} />
                    </label>
                    <button className="btn" type="submit">应用</button>
                    <p className="w-full text-muted">深度 0 只扫描根目录，1 包含直接子目录。留空表示不限。仅发送勾选的文件。</p>
                  </form>
                  {workspaceFiles.scanError && <p role="alert" className="mb-2 text-xs">扫描失败：{workspaceFiles.scanError}</p>}
                  {scan?.fileLimitReached && <p role="status" className="mb-1 text-xs">达到文件数上限，有文件未扫描。</p>}
                  {scan?.depthLimitReached && <p role="status" className="mb-1 text-xs">达到深度上限，有子目录未扫描。</p>}
                  {!!scan?.failedDirectories.length && (
                    <p role="alert" className="mb-1 break-all text-xs">无法读取子目录：{scan.failedDirectories.join("、")}</p>
                  )}
                  {workspaceFiles.blocked && !workspaceFiles.scanError && (
                    <p role="status" className="mb-1 break-all text-xs">{workspaceFiles.blocked}</p>
                  )}
                  {!!unresolvedLegacy.length && (
                    <div className="mb-2 break-all text-xs">
                      <p>无法确认旧版文件：{unresolvedLegacy.join("、")}。请按相对路径重新勾选。</p>
                      <button type="button" className="btn btn-ghost" onClick={() => updateWorkspaceSelection([...selectedPaths], [])}>
                        清除待确认的旧记录
                      </button>
                    </div>
                  )}
                  {missingPaths.map((path) => (
                    <button key={path} className="btn btn-ghost text-left text-xs"
                      onClick={() => updateWorkspaceSelection([...selectedPaths].filter((selected) => selected !== path))}>
                      取消勾选未扫描文件：{path}
                    </button>
                  ))}
                  <div className="space-y-1 pb-4">
                    {scan && !scan.files.length && (
                      <p className="py-6 text-center text-xs text-muted">扫描范围内没有可读取的文本文件</p>
                    )}
                    {scan?.files.map(({ relativePath }) => {
                      const checked = selectedPaths.has(relativePath);
                      return (
                        <label key={relativePath}
                          className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-xs ${checked ? "border-accent/60 bg-accent/10" : "border-border hover:bg-panel-2/60"}`}>
                          <input type="checkbox" checked={checked} onChange={() => {
                            const next = new Set(selectedPaths);
                            if (checked) next.delete(relativePath);
                            else next.add(relativePath);
                            updateWorkspaceSelection([...next]);
                          }} />
                          <span className="min-w-0 break-all" title={relativePath}>{relativePath}</span>
                        </label>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="py-8 text-center text-xs leading-6 text-muted">
                  还没有设置工作区。点击「选择文件夹」，
                  <br />
                  指定一个项目目录后可勾选其中的文本文件注入 AI 上下文。
                </p>
              )}
            </div>
          )}
        </div>

        {saveError && <p role="alert" className="px-3 text-xs break-all">{saveError}</p>}
        {notice && (
          <div className="border-t border-border bg-danger/10 px-3 py-1.5 text-xs text-danger">
            {notice}
          </div>
        )}

        {/* 上下文容量浮窗（Portal 最高层级） */}
        {ctxOpen && ctxAnchor &&
          createPortal(
            <>
              <div className="fixed inset-0 z-[9998]" onClick={() => setCtxOpen(false)} />
              <div
                className="fixed z-[9999] w-72 max-h-[min(70vh,29rem)] overflow-y-auto rounded-lg border border-border bg-panel p-3 shadow-xl [backdrop-filter:blur(24px)]"
                style={{
                  left: Math.min(ctxAnchor.x, window.innerWidth - 300),
                  top: Math.max(8, ctxAnchor.y - 320),
                }}
              >
                <h2 className="mb-2 text-xs font-semibold">下一次发送 · 上下文容量</h2>
                {ctxBudget ? <ContextBudgetDetails budget={ctxBudget} /> : <p className="text-xs text-muted">{workspaceIssue || (streaming ? "生成结束后更新下一次发送的估算。" : "请先选择模型。")}</p>}
                {lastReply?.contextEstimate && (
                  <details className="mt-2 border-t border-border pt-2 text-xs">
                    <summary className="mb-2 cursor-pointer">上一条请求</summary>
                    <ContextBudgetDetails budget={lastReply.contextEstimate} usage={lastUsage} />
                  </details>
                )}
                {!lastReply?.contextEstimate && lastUsage && <ApiUsageDetails usage={lastUsage} />}
              </div>
            </>,
            document.body,
          )}

        {/* 输入区 */}
        <div className="shrink-0 space-y-2 border-t border-border p-3">
          <div className="relative flex items-center gap-1.5">
            <div className="relative">
              <button
                className="btn shrink-0 px-2.5 py-1 text-sm"
                onClick={() => setPlusOpen((v) => !v)}
                title="添加文件 / Skill"
              >
                ＋
              </button>
              {plusOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setPlusOpen(false)} />
                  <div className="absolute bottom-full left-0 z-30 mb-1 w-40 rounded-md border border-border bg-panel p-1 shadow-lg">
                    <button
                      className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-muted transition-colors hover:bg-panel-2 hover:text-text"
                      onClick={() => {
                        setPlusOpen(false);
                        void addFiles();
                      }}
                    >
                      📎 文件和文件夹
                    </button>
                    <button
                      className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-muted transition-colors hover:bg-panel-2 hover:text-text"
                      onClick={() => {
                        setPlusOpen(false);
                        setSkillOpen(true);
                      }}
                    >
                      ✦ Skill
                      {activeSkillIds(feature).length > 0
                        ? `（已启用 ${activeSkillIds(feature).length}）`
                        : ""}
                    </button>
                    <button
                      className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs text-muted transition-colors hover:bg-panel-2 hover:text-text"
                      onClick={() => {
                        setPlusOpen(false);
                        setWorkspaceOpen(true);

                      }}
                    >
                      📂 工作区
                      {workspaceOf(feature)
                        ? `（已选 ${workspaceOf(feature)!.included.length} 文件）`
                        : ""}
                    </button>
                  </div>
                </>
              )}
            </div>

            <button className={`btn shrink-0 ${references.mode !== "off" ? "text-accent" : ""}`}
              aria-expanded={referencesOpen} onClick={() => setReferencesOpen(!referencesOpen)}
              title="按当前会话和编辑对象保存">世界书参考</button>

            {attachments.map((a) => (
              <span
                key={a.id}
                className="inline-flex max-w-[110px] shrink-0 items-center gap-1 rounded-md border border-border bg-panel-2 px-1.5 py-0.5 text-xs text-muted"
                title={`${a.name}（${a.content.length} 字符），将作为独立气泡随下条消息发送`}
              >
                <span className="truncate">{fileName(a.name)}</span>
                <button
                  className="text-danger hover:underline"
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                  title="移除附件"
                >
                  ×
                </button>
              </span>
            ))}

            <div className="flex-1" />

            <div className="relative">
              <button
                className={
                  "btn shrink-0 px-3 py-1.5 " + (effort !== "off" ? "text-accent" : "")
                }
                onClick={() => setEffortOpen((v) => !v)}
                title="思考强度（模型支持时生效）"
              >
                思考：{EFFORT_LABELS[effort]}
              </button>
              {effortOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setEffortOpen(false)} />
                  <div className="absolute bottom-full right-0 z-30 mb-1 w-24 rounded-md border border-border bg-panel p-1 shadow-lg">
                    {(Object.keys(EFFORT_LABELS) as ReasoningEffort[]).map((lv) => (
                      <button
                        key={lv}
                        className={
                          "flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs transition-colors " +
                          (lv === effort
                            ? "bg-accent/15 font-medium text-accent"
                            : "text-muted hover:bg-panel-2 hover:text-text")
                        }
                        onClick={() => {
                          setEffort(feature, lv);
                          setEffortOpen(false);
                        }}
                      >
                        <span>{EFFORT_LABELS[lv]}</span>
                        {lv === effort && <span>✓</span>}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {editingBook && (
            <div className="flex flex-wrap items-center gap-2">
              <select className="input w-auto text-xs" aria-label="世界书聊天模式" value={sendMode}
                onChange={(event) => {
                  const mode = event.target.value === "modify" ? "modify" : "chat";
                  setWorldBookModes((previous) => new Map(previous).set(editingBook.id, mode));
                }}>
                <option value="chat">讨论设定</option>
                <option value="modify">提出增量操作</option>
              </select>
              <button className="btn" onClick={() => setAuthoringOpen(true)}>创作选项</button>
            </div>
          )}
          {editingBook && authoringOpen && <WorldBookAuthoringDialog book={editingBook} value={authoring}
            update={(value) => updateSettings({ worldBookAuthoring: { ...settings.worldBookAuthoring, [editingBook.id]: value } })}
            close={() => setAuthoringOpen(false)} />}
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={page.chatPlaceholder}
            rows={3}
            className="textarea resize-none"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                doSend();
              }
            }}
          />

          <div className="flex flex-nowrap items-center gap-2">
            <button
              className="btn btn-ghost"
              disabled={streaming || !messages.length}
              onClick={clear}
              title="清空当前对话"
            >
              清空对话
            </button>
            {controller && (
              <button className="btn" onClick={doGenerate} disabled={streaming || awaitingPlan}>
                {requestAction ?? (feature === "worldbook" ? "生成操作计划" : controller.phase === "ready" ? "重新生成全部" : "正式生成")}
              </button>
            )}
            <button
              className="btn"
              disabled={streaming || awaitingPlan || !messages.some((m) => m.role === "assistant")}
              onClick={doRegenerate}
              title="重新生成最后一次回复"
            >
              ↻ 重新生成
            </button>
            <div className="flex-1" />
            <button
              className="relative shrink-0 rounded-full p-0.5 hover:bg-panel-2"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setCtxAnchor({ x: r.right, y: r.top });
                setCtxOpen((v) => !v);
              }}
              title="上下文容量"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5 -rotate-90">
                <circle cx="12" cy="12" r="9" className="stroke-border" strokeWidth="2.5" fill="none" />
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  className="stroke-accent"
                  strokeWidth="2.5"
                  fill="none"
                  strokeLinecap="round"
                  strokeDasharray={`${Math.min(1, ctxPct) * 56.5} 56.5`}
                />
              </svg>
            </button>
            {streaming ? (
              <button className="btn" onClick={stop}>
                ⏹ 停止生成
              </button>
            ) : (
              <button className="btn btn-primary" onClick={doSend} disabled={awaitingPlan}>
                发送
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
