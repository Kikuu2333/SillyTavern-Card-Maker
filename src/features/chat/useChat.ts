import { classifyRequestMessages } from "./messageContent";
import { useEffect, useRef, useState } from "react";
import { loadWorkspace, updateWorkspace, type ChatSession, type ChatResourceScope } from "../../storage/workspace";
import { confirmContext, prepareChatRequest, sendChatRequest, type ChatTurn, type PreparedChatRequest } from "../../ai/chat";
import type { ContextBudget, ContextPart } from "../../ai/contextBudget";
import type { UsageInfo } from "../../ai/sse";
import type { WorldBookReferences } from "./worldBookReferences";
import { getBasePrompt } from "../../ai/prompts";
import type { ApiProfile, FeatureKey, ReasoningEffort } from "../../ai/types";
import { useWorkspace } from "../../storage/workspaceContext";
import { emptyResourceScope, pruneResourceScope } from "./resourceScope";
import { genId } from "../../utils/id";

/** 单条消息的 token / 性能数据（API 返回的 usage + 生命周期计时） */
export interface MsgUsage extends UsageInfo {
  /** 首字延迟 ms */
  firstMs?: number;
  /** 总耗时 ms */
  totalMs?: number;
  /** 输出速度 tok/s */
  tps?: number;
}

export interface ChatMessage extends ChatTurn {
  /** 唯一 id（导航跳转映射用） */
  id?: string;
  /** true 时以错误样式渲染 */
  error?: boolean;
  /** token / 性能信息 */
  usage?: MsgUsage;
  contextEstimate?: ContextBudget;
  /** file = 附件独立气泡：content 为文件名（显示用，过长前端截断），contentData 为文本内容 */
  type?: "file";
  contentData?: string;
  /** 思考/推理过程 */
  reasoning?: string;
  /** 思考耗时 ms（有思考内容时才有） */
  thinkingMs?: number;
  /** 本条回复总耗时 ms */
  elapsedMs?: number;
}

export interface FinalizeResult {
  message: string;
  error?: boolean;
}

export interface SendOptions {
  system?: string | ContextPart[];
  /** 流式完成后：解析并应用结果，返回替换占位气泡的最终文本 */
  finalize?: (raw: string, sessionId: string) => FinalizeResult;
  /** 思考强度 */
  effort?: ReasoningEffort;
}

const EMPTY_MESSAGES: ChatMessage[] = [];

/**
 * 各功能独立的会话化聊天：多会话（标题侧栏）、流式正文+思考、
 * 停止、重新生成、编辑重发、清空、持久化。
 */
export function useChat(feature: FeatureKey) {
  const { customPrompts } = useWorkspace();
  const [sessions, setSessions] = useState<ChatSession[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState("");
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadedRef = useRef(false);
  const referencesChanged = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    void loadWorkspace().then((ws) => {
      const v2 = ws.chatSessions?.[feature];
      let list: ChatSession[];
      let active: string | null;
      if (v2 && Array.isArray(v2.sessions)) {
        list = v2.sessions;
        active = v2.activeId ?? list[0]?.id ?? null;
      } else {
        // 旧版单会话迁移
        const legacy = ws.chats?.[feature];
        const msgs = Array.isArray(legacy)
          ? (legacy as ChatMessage[]).filter(
              (m) => m && (m.role === "user" || m.role === "assistant"),
            )
          : [];
        list = msgs.length
          ? [
              {
                id: genId(),
                title: msgs.find((m) => m.role === "user")?.content.slice(0, 16) || "历史对话",
                updatedAt: Date.now(),
                messages: msgs,
              },
            ]
          : [];
        active = list[0]?.id ?? null;
      }
      setSessions(list);
      setActiveId(active);
      loadedRef.current = true;
    });
  }, [feature]);

  // 持久化（debounce；按 feature 合并）
  useEffect(() => {
    if (!loadedRef.current || sessions === null) return;
    window.clearTimeout(timerRef.current);
    const persist = () => {
      void loadWorkspace().then((ws) => {
        const all = ws.chatSessions ?? {};
        let failed = false;
        void updateWorkspace({
          chatSessions: { ...all, [feature]: { sessions, activeId: activeId ?? undefined } },
        }, (error) => {
          failed = true;
          setSaveError(`保存聊天记录失败（请检查可用存储空间）：${String(error)}`);
        }).then(() => { if (!failed) setSaveError(""); });
      });
    };
    if (referencesChanged.current) {
      referencesChanged.current = false;
      persist();
    } else {
      timerRef.current = window.setTimeout(persist, 500);
    }
    return () => window.clearTimeout(timerRef.current);
  }, [sessions, activeId, feature]);

  const activeSession =
    sessions?.find((s) => s.id === activeId) ?? sessions?.[0] ?? null;
  const messages = (activeSession?.messages ?? EMPTY_MESSAGES) as ChatMessage[];

  const patchSession = (id: string | undefined, fn: (s: ChatSession) => ChatSession) =>
    setSessions((prev) => {
      if (!prev) return prev;
      return prev.map((s) => (s.id === id ? fn(s) : s));
    });

  const run = async (
    displayHistory: ChatMessage[],
    request: PreparedChatRequest,
    opts?: SendOptions,
  ) => {
    // 无会话时自动创建（标题取首条 user 消息）
    let sessionId = activeSession?.id;
    if (!sessionId) {
      const firstUser = displayHistory.find((m) => m.role === "user" && m.type !== "file");
      const firstFile = displayHistory.find((m) => m.type === "file");
      const s: ChatSession = {
        id: genId(),
        title:
          (firstUser?.content ?? firstFile?.content ?? "新对话")
            .replace(/\s+/g, " ")
            .slice(0, 16) || "新对话",
        updatedAt: Date.now(),
        messages: [],
      };
      setSessions((prev) => [...(prev ?? []), s]);
      setActiveId(s.id);
      sessionId = s.id;
    }
    const patchActive = (fn: (s: ChatSession) => ChatSession) => patchSession(sessionId, fn);

    const appendDelta = (delta: string) =>
      patchActive((s) => {
        const msgs = s.messages as ChatMessage[];
        if (!msgs.length || msgs[msgs.length - 1].role !== "assistant") return s;
        const last = msgs[msgs.length - 1];
        return {
          ...s,
          messages: [...msgs.slice(0, -1), { ...last, content: last.content + delta }],
        };
      });

    const appendReasoning = (delta: string) =>
      patchActive((s) => {
        const msgs = s.messages as ChatMessage[];
        if (!msgs.length || msgs[msgs.length - 1].role !== "assistant") return s;
        const last = msgs[msgs.length - 1];
        return {
          ...s,
          messages: [
            ...msgs.slice(0, -1),
            { ...last, reasoning: (last.reasoning ?? "") + delta },
          ],
        };
      });

    const replaceLast = (result: FinalizeResult) =>
      patchActive((s) => {
        const msgs = s.messages as ChatMessage[];
        if (!msgs.length || msgs[msgs.length - 1].role !== "assistant") return s;
        const last = msgs[msgs.length - 1];
        return {
          ...s,
          messages: [
            ...msgs.slice(0, -1),
            { ...last, content: result.message, error: result.error },
          ],
        };
      });

    // 确保每条消息有唯一 id（导航映射）
    const withIds = displayHistory.map((m) => (m.id ? m : { ...m, id: genId() }));
    patchActive((s) => ({
      ...s,
      messages: [...withIds, { role: "assistant" as const, id: genId(), content: "", contextEstimate: request.budget }],
    }));
    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    // 计时：思考 = 首个 reasoning 到首个正文；首字 = 请求到首个正文；总 = 整次请求
    const keepReasoning = feature !== "protocol";
    const startedAt = performance.now();
    let thinkingStart: number | null = null;
    let thinkingMs: number | null = null;
    let firstTokenAt: number | null = null;

    try {
      const res = await sendChatRequest(request, {
        signal: controller.signal,
        onDelta: (d) => {
          if (firstTokenAt === null) firstTokenAt = performance.now();
          if (thinkingStart !== null && thinkingMs === null)
            thinkingMs = performance.now() - thinkingStart;
          appendDelta(d);
        },
        onReasoning: keepReasoning ? (d) => {
          if (thinkingStart === null) thinkingStart = performance.now();
          appendReasoning(d);
        } : undefined,
      });
      const elapsed = performance.now() - startedAt;
      const firstMs = firstTokenAt !== null ? firstTokenAt - startedAt : undefined;
      const u = res.usage;
      const streamMs =
        firstTokenAt !== null ? elapsed - (firstTokenAt - startedAt) : undefined;
      const usage: MsgUsage | undefined = u
        ? {
            ...u,
            firstMs,
            totalMs: elapsed,
            tps:
              u.completion && streamMs && streamMs > 0
                ? (u.completion / (streamMs / 1000))
                : undefined,
          }
        : firstMs !== undefined
          ? { firstMs, totalMs: elapsed }
          : undefined;
      patchActive((s) => {
        const msgs = s.messages as ChatMessage[];
        if (!msgs.length || msgs[msgs.length - 1].role !== "assistant") return s;
        const last = msgs[msgs.length - 1];
        const patched: ChatMessage[] = [
          ...msgs.slice(0, -1).map((m, i) =>
            // 回填：最后一条 user 消息显示本轮输入 token
            usage?.prompt !== undefined && i === msgs.length - 2 && m.role === "user"
              ? { ...m, usage: { ...(m.usage ?? {}), prompt: usage.prompt } }
              : m,
          ),
          {
            ...last,
            ...(keepReasoning && {
              reasoning: res.reasoning || last.reasoning,
              thinkingMs: thinkingMs ?? (res.reasoning ? elapsed : undefined),
            }),
            elapsedMs: elapsed,
            usage: usage ? { ...usage, ...(last.usage ?? {}) } : last.usage,
          },
        ];
        return { ...s, updatedAt: Date.now(), messages: patched };
      });
      if (opts?.finalize) replaceLast(opts.finalize(res.text, sessionId));
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      const elapsed = performance.now() - startedAt;
      if (aborted) {
        patchActive((s) => {
          const msgs = s.messages as ChatMessage[];
          if (!msgs.length || msgs[msgs.length - 1].role !== "assistant") return s;
          const last = msgs[msgs.length - 1];
          return last.content
            ? { ...s, messages: [...msgs.slice(0, -1), { ...last, elapsedMs: elapsed }] }
            : {
                ...s,
                messages: [
                  ...msgs.slice(0, -1),
                  { ...last, content: "（已停止）", error: true },
                ],
              };
        });
      } else {
        replaceLast({
          message: e instanceof Error ? e.message : String(e),
          error: true,
        });
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const submit = (
    history: ChatMessage[], currentStart: number, profile: ApiProfile, model: string, opts?: SendOptions,
  ) => {
    if (abortRef.current || sessions === null || history.length === 0) return false;
    const request = prepareChatRequest({
      profile,
      model,
      system: opts?.system ?? getBasePrompt(customPrompts, feature),
      messages: classifyRequestMessages(history, currentStart),
      effort: opts?.effort,
    });
    if (!confirmContext(request.budget)) return false;
    void run(history, request, opts);
    return true;
  };

  /** 追加新消息（文字 + 文件气泡）并发送 */
  const send = (
    newItems: ChatMessage[],
    profile: ApiProfile,
    model: string,
    opts?: SendOptions,
  ) => {
    return newItems.length > 0 && submit([...messages, ...newItems], messages.length, profile, model, opts);
  };

  /** 基于现有历史发起结构化请求（正式生成等，不追加新 user 消息） */
  const runFromHistory = (
    profile: ApiProfile,
    model: string,
    opts: SendOptions,
  ) => {
    return submit(messages, messages.length, profile, model, opts);
  };

  const regenerate = (profile: ApiProfile, model: string, opts?: SendOptions) => {
    if (streaming || messages.length === 0) return false;
    let end = messages.length;
    while (end > 0 && messages[end - 1].role === "assistant") end--;
    if (end === 0) return false;
    let start = end;
    while (start > 0 && messages[start - 1].role === "user") start--;
    return submit(messages.slice(0, end), start, profile, model, opts);
  };

  /** 编辑某条 user 消息并从此处重发 */
  const editResend = (
    index: number,
    newText: string,
    profile: ApiProfile,
    model: string,
    opts?: SendOptions,
  ) => {
    const content = newText.trim();
    if (!content || streaming) return false;
    if (index < 0 || index >= messages.length || messages[index].role !== "user" || messages[index].type === "file") return false;
    let end = index + 1;
    while (messages[end]?.type === "file") end++;
    const history = messages
      .slice(0, end)
      .map((m, i) => (i === index ? { role: "user" as const, content } : m));
    return submit(history, index, profile, model, opts);
  };

  const stop = () => abortRef.current?.abort();

  const clear = () => {
    if (messages.length && !window.confirm("确定清空当前对话吗？")) return;
    patchSession(activeSession?.id, (s) => ({ ...s, messages: [] }));
  };

  const newSession = () => {
    if (streaming) return;
    const s: ChatSession = { id: genId(), title: "新对话", updatedAt: Date.now(), messages: [] };
    setSessions((prev) => [s, ...(prev ?? [])]);
    setActiveId(s.id);
    return s.id;
  };

  const setWorldBookReferences = (targetKey: string, selection: WorldBookReferences) => {
    if (sessions === null) return;
    referencesChanged.current = true;
    if (activeSession) {
      patchSession(activeSession.id, (session) => ({
        ...session,
        worldBookReferences: { ...session.worldBookReferences, [targetKey]: selection },
      }));
    } else {
      const session: ChatSession = {
        id: genId(), title: "新对话", updatedAt: Date.now(), messages: [],
        worldBookReferences: { [targetKey]: selection },
      };
      setSessions([session]);
      setActiveId(session.id);
    }
  };

  const setResourceScope = (id: string | null, change: (scope: ChatResourceScope) => ChatResourceScope) => {
    if (sessions === null) return;
    referencesChanged.current = true;
    const empty = emptyResourceScope;
    if (!id) {
      const session: ChatSession = {
        id: genId(), title: "新对话", updatedAt: Date.now(), messages: [], resourceScope: change(empty),
      };
      setSessions((previous) => [...(previous ?? []), session]);
      setActiveId(session.id);
      return session.id;
    }
    patchSession(id, (session) => ({ ...session, resourceScope: change(session.resourceScope ?? empty) }));
    return id;
  };

  const pruneResourceScopes = (live: ReadonlySet<string>) => {
    setSessions((previous) => {
      if (!previous) return previous;
      const next = previous.map((session) => {
        if (!session.resourceScope) return session;
        const resourceScope = pruneResourceScope(session.resourceScope, live);
        return resourceScope === session.resourceScope ? session : { ...session, resourceScope };
      });
      return next.every((item, index) => item === previous[index]) ? previous : next;
    });
  };

  const selectSession = (id: string) => {
    if (streaming) return;
    if (sessions?.some((s) => s.id === id)) setActiveId(id);
  };

  const deleteSession = (id: string) => {
    if (streaming) return;
    if (!window.confirm("确定删除这个对话吗？")) return;
    setSessions((prev) => {
      const next = (prev ?? []).filter((s) => s.id !== id);
      if (id === activeId) setActiveId(next[0]?.id ?? null);
      return next;
    });
  };

  return {
    sessions,
    saveError,
    activeSessionId: activeSession?.id ?? null,
    worldBookReferences: activeSession?.worldBookReferences,
    resourceScope: activeSession?.resourceScope,
    setResourceScope,
    pruneResourceScopes,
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
  };
}
