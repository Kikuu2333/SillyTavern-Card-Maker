import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useWorldBooks } from "./useWorldBook";
import type { WorldBook } from "../../types/worldbook";
import { normalizeWorldBook } from "./worldbookData";
import { confirmContext, prepareChatRequest, sendChatRequest, type ChatRequestOptions } from "../../ai/chat";
import type { ContextBudget } from "../../ai/contextBudget";
import type { UsageInfo } from "../../ai/sse";
import { getBasePrompt, worldBookOperationRules } from "../../ai/prompts";
import { normalizeWorldBookAuthoring, planWorldBookOperations, type WorldBookAuthoringOptions, type WorldBookPlan } from "./aiOperations";
import { undoWorldBookOperations, type WorldBookUndo } from "./undoAiOperations";
import { tryParseJsonObject } from "../../utils/json";
import { useWorkspace } from "../../storage/workspaceContext";
import type {
  ApplyResult,
  ChatPanelController,
} from "../character/characterContext";

export type PrecisionEditResult = ApplyResult & { budget?: ContextBudget; usage?: UsageInfo; cancelled?: boolean };

interface WorldBookCtx extends Omit<ReturnType<typeof useWorldBooks>, "setBooks" | "updateBookById"> {
  replaceBooks(books: WorldBook[]): void;
  controller: ChatPanelController;
  modifyEntryContent(entryId: string, options: ChatRequestOptions): Promise<PrecisionEditResult>;
  undoDepth: number;
  aiReview?: WorldBookReview;
  aiResult: string;
  confirmAiOperations(acknowledged: boolean): void;
  closeAiReview(): void;
  undoLastAi(): void;
  restoreSnapshot(data: unknown): void;
}

export interface WorldBookReview {
  request: WorldBook;
  response: Record<string, unknown>;
  options: WorldBookAuthoringOptions;
  plan: WorldBookPlan;
  notice?: string;
  applied?: boolean;
}

const Ctx = createContext<WorldBookCtx | null>(null);

export function WorldBookProvider({ children }: { children: ReactNode }) {
  const { setBooks, updateBookById, ...wb } = useWorldBooks();
  const { activeBook } = wb;
  const [undoDepth, setUndoDepth] = useState(0);
  const undoStackRef = useRef<WorldBookUndo[]>([]);
  const replacementVersions = useRef(new Map<string, number>());
  const [aiReview, setAiReview] = useState<WorldBookReview>();
  const [aiResult, setAiResult] = useState("");
  const latestBooks = useRef(wb.books);
  useLayoutEffect(() => { latestBooks.current = wb.books; }, [wb.books]);
  const { customPrompts, settings, pushSnapshot, removeLinksFor } = useWorkspace();
  const savedAuthoring = activeBook ? settings.worldBookAuthoring?.[activeBook.id] : undefined;
  const activeVersion = activeBook ? replacementVersions.current.get(activeBook.id) : undefined;

  const invalidateBookOperations = (bookId: string) => {
    replacementVersions.current.set(bookId, (replacementVersions.current.get(bookId) ?? 0) + 1);
    undoStackRef.current = undoStackRef.current.filter(({ before }) => before.id !== bookId);
    setUndoDepth(undoStackRef.current.length);
    setAiReview((review) => review?.request.id === bookId ? undefined : review);
  };

  const pushUndo = useCallback((undo: WorldBookUndo) => {
    undoStackRef.current.push(undo);
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    setUndoDepth(undoStackRef.current.length);
  }, []);

  const undoLastAi = () => {
    const item = undoStackRef.current.pop();
    if (!item) return;
    setUndoDepth(undoStackRef.current.length);
    updateBookById(item.before.id, (book) => undoWorldBookOperations(book, item));
    setAiResult("已撤销上一组 AI 操作，后续手动修改优先保留。");
  };

  const controller: ChatPanelController = useMemo(() => {
    const options = normalizeWorldBookAuthoring(savedAuthoring);
    const base = getBasePrompt(customPrompts, "worldbook");
    return {
      phase: activeBook && activeBook.entries.length > 0 ? "ready" : "design",
      systemFor: (mode) => activeBook && mode !== "chat"
        ? base + "\n\n" + worldBookOperationRules(activeBook.id, options)
        : base,
      applyAiJson: (response) => {
        if (!activeBook) return { ok: false, message: "没有当前世界书，请先新建。" };
        if (replacementVersions.current.get(activeBook.id) !== activeVersion)
          return { ok: false, message: "目标世界书在请求期间已被替换，请重新生成计划。" };
        const current = latestBooks.current?.find(({ id }) => id === activeBook.id);
        if (!current) return { ok: false, message: "发送请求时选中的世界书已不存在，未写入。" };
        const plan = planWorldBookOperations(response, activeBook, current, options);
        setAiReview({ request: activeBook, response, options, plan });
        return { ok: true, message: `已生成世界书操作计划（可应用 ${plan.valid} 项，失败 ${plan.failed} 项，无变化 ${plan.unchanged} 项）。请在世界书页查看。` };
      },
    };
  }, [activeBook, activeVersion, customPrompts, savedAuthoring]);

  const closeAiReview = () => {
    if (aiReview && !aiReview.applied) setAiResult(
      aiReview.plan.valid ? "已关闭本组 AI 计划，未应用改动。" :
        aiReview.plan.failed ? "全部操作失败，未改动世界书。" : "计划无变化，未改动世界书。",
    );
    setAiReview(undefined);
  };

  const confirmAiOperations = (acknowledged: boolean) => {
    if (!aiReview || aiReview.applied || !aiReview.plan.valid) return;
    const { request, response, options, plan } = aiReview;
    if (!acknowledged && plan.rows.some((row) => row.status === "valid" && row.destructive)) return;
    const current = latestBooks.current?.find(({ id }) => id === request.id);
    if (!current) {
      setAiReview(undefined);
      setAiResult("目标世界书已删除，计划未应用。");
      return;
    }
    if (current !== plan.before) {
      setAiReview({
        request, response, options,
        plan: planWorldBookOperations(response, request, current, options),
        notice: "世界书在预览后有改动，计划已重新验证，请再次确认。",
      });
      return;
    }
    pushSnapshot("worldbook", request.id, `「${current.name.trim() || "未命名"}」AI 操作前`,
      { targetId: request.id, book: current }, "auto");
    updateBookById(request.id, (book) => book === current ? plan.after : book);
    pushUndo(plan);
    setAiReview({ ...aiReview, applied: true });
    setAiResult(plan.failed
      ? `部分成功：应用 ${plan.valid} 项，失败 ${plan.failed} 项，无变化 ${plan.unchanged} 项。`
      : `已应用 ${plan.valid} 项，无变化 ${plan.unchanged} 项。`);
  };

  const modifyEntryContent = async (entryId: string, options: ChatRequestOptions): Promise<PrecisionEditResult> => {
    if (!activeBook) return { ok: false, message: "没有当前世界书。" };
    const entry = activeBook.entries.find((item) => item.id === entryId);
    if (!entry) return { ok: false, message: "条目不存在。" };

    const request = prepareChatRequest(options);
    const { budget } = request;
    if (!confirmContext(budget)) return { ok: false, cancelled: true, message: "已取消发送，可调整上下文后重试。", budget };
    try {
      const { text, usage } = await sendChatRequest(request, { onDelta: () => {} });
      const obj = tryParseJsonObject(text);
      if (!obj || typeof obj.content !== "string")
        return { ok: false, message: "AI 返回的数据格式不正确，未修改。", budget, usage };
      const current = latestBooks.current?.find(({ id }) => id === activeBook.id);
      const target = current?.entries.find(({ id }) => id === entryId);
      if (!current || !target || target.content !== entry.content || replacementVersions.current.get(activeBook.id) !== activeVersion)
        return { ok: false, message: "请求发出后目标条目已修改或删除，请重新执行。", budget, usage };
      const patch = { content: obj.content };
      const after = { ...current, entries: current.entries.map((item) => item.id === entryId ? { ...item, ...patch } : item) };
      pushUndo({ before: current, after });
      updateBookById(activeBook.id, (book) => book === current ? after : book);
      return { ok: true, message: "✓ 已更新条目内容", budget, usage };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e), budget };
    }
  };

  const value: WorldBookCtx = {
    ...wb,
    replaceBooks: setBooks,
    controller,
    modifyEntryContent,
    undoDepth,
    undoLastAi,
    aiReview,
    aiResult,
    confirmAiOperations,
    closeAiReview,
    importFromText: (text) => {
      wb.importFromText(text);
      if (activeBook) invalidateBookOperations(activeBook.id);
    },
    removeActiveBook: () => {
      if (!activeBook) return;
      wb.removeActiveBook();
      invalidateBookOperations(activeBook.id);
      removeLinksFor({ kind: "worldbook", id: activeBook.id });
    },
    restoreSnapshot: (data: unknown) => {
      const snapshot = data as { targetId?: string; book?: unknown };
      const targetId = snapshot?.targetId;
      if (!targetId || !snapshot.book) return;
      const restored = { ...normalizeWorldBook(snapshot.book), id: targetId };
      invalidateBookOperations(targetId);
      setBooks((books) => {
        if (!books) return books;
        if (books.some((b) => b.id === targetId)) return books.map((b) => b.id === targetId ? restored : b);
        return [...books, restored];
      });
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorldBookCtx(): WorldBookCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorldBookCtx 必须在 WorldBookProvider 内使用");
  return ctx;
}
