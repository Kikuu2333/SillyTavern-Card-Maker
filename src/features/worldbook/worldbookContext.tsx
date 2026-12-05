import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useWorldBooks } from "./useWorldBook";
import { newEntry, type WorldBookEntry } from "../../types/worldbook";
import { normalizeWorldBook } from "./worldbookData";
import { parseAiEntries, entryPatchFromAi } from "../../sillytavern/worldbook";
import { confirmContext, prepareChatRequest, sendChatRequest, type ChatRequestOptions } from "../../ai/chat";
import type { ContextBudget } from "../../ai/contextBudget";
import type { UsageInfo } from "../../ai/sse";
import {
  getBasePrompt,
  worldbookGenerateRules,
  worldbookModifyRules,
} from "../../ai/prompts";
import { tryParseJsonObject } from "../../utils/json";
import { useWorkspace } from "../../storage/workspaceContext";
import type {
  ApplyResult,
  ChatPanelController,
} from "../character/characterContext";

export type PrecisionEditResult = ApplyResult & { budget?: ContextBudget; usage?: UsageInfo; cancelled?: boolean };

interface WorldBookCtx extends Omit<ReturnType<typeof useWorldBooks>, "setBooks" | "updateBookById"> {
  controller: ChatPanelController;
  modifyEntryContent(entryId: string, options: ChatRequestOptions): Promise<PrecisionEditResult>;
  undoDepth: number;
  undoLastAi(): void;
  restoreSnapshot(data: unknown): void;
}

interface EntryChange {
  before: WorldBookEntry;
  patch: Partial<WorldBookEntry>;
}

type AiUndo = { bookId: string } & (
  { added: Set<string> } | { changes: Map<string, EntryChange> }
);

function undoEntryChange(entry: WorldBookEntry, { before, patch }: EntryChange): WorldBookEntry {
  // 恢复 AI 改动的字段，同时保留之后的手动编辑、文件夹归属和显示顺序。
  const keys = Object.keys(patch) as (keyof WorldBookEntry)[];
  return {
    ...entry,
    ...Object.fromEntries(keys.filter((key) => entry[key] === patch[key]).map((key) => [key, before[key]])),
  };
}

const Ctx = createContext<WorldBookCtx | null>(null);

export function WorldBookProvider({ children }: { children: ReactNode }) {
  const { setBooks, updateBookById, ...wb } = useWorldBooks();
  const { activeBook } = wb;
  const [undoDepth, setUndoDepth] = useState(0);
  const undoStackRef = useRef<AiUndo[]>([]);
  const { customPrompts, pushSnapshot, removeLinksFor } = useWorkspace();

  const pushUndo = useCallback((undo: AiUndo) => {
    undoStackRef.current.push(undo);
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    setUndoDepth(undoStackRef.current.length);
  }, []);

  const undoLastAi = () => {
    const item = undoStackRef.current.pop();
    if (!item) return;
    setUndoDepth(undoStackRef.current.length);
    updateBookById(item.bookId, (book) => ({
      ...book,
      entries: "added" in item
        ? book.entries.filter((entry) => !item.added.has(entry.id))
        : book.entries.map((entry) => {
          const change = item.changes.get(entry.id);
          return change ? undoEntryChange(entry, change) : entry;
        }),
    }));
  };

  const controller: ChatPanelController = useMemo(
    () => ({
      phase: activeBook && activeBook.entries.length > 0 ? "ready" : "design",
      systemFor: (mode) => {
        const base = getBasePrompt(customPrompts, "worldbook");
        if (mode === "generate") return `${base}\n\n${worldbookGenerateRules()}`;
        if (mode === "modify" && activeBook)
          return `${base}\n\n${worldbookModifyRules()}`;
        return base;
      },
      applyAiJson: (obj, mode) => {
        if (!activeBook) return { ok: false, message: "没有当前世界书，请先新建。" };
        const { entries, unknown } = parseAiEntries(obj);
        if (entries.length === 0)
          return {
            ok: false,
            message: "AI 返回中没有条目" + (unknown.length ? `（忽略未知字段：${unknown.join("、")}）` : ""),
          };

        if (mode === "generate") {
          const added = entries.map((raw) => ({ ...newEntry(), ...entryPatchFromAi(raw).patch }));
          pushSnapshot(
            "worldbook",
            activeBook.id,
            `「${activeBook.name.trim() || "未命名"}」生成前（${activeBook.entries.length} 条）`,
            { targetId: activeBook.id, book: activeBook },
            "auto",
          );
          pushUndo({ bookId: activeBook.id, added: new Set(added.map((entry) => entry.id)) });
          updateBookById(activeBook.id, (book) => ({ ...book, entries: [...book.entries, ...added] }));
          return { ok: true, message: `✓ 已生成并追加 ${added.length} 个条目` };
        }

        const missing: string[] = [];
        const byId = new Map(activeBook.entries.map((entry) => [entry.id, entry]));
        const changes = new Map<string, EntryChange>();
        for (const raw of entries) {
          const id = typeof raw.id === "string" ? raw.id : "";
          const before = byId.get(id);
          if (!before) {
            missing.push(id || "?");
            continue;
          }
          const { patch } = entryPatchFromAi(raw);
          if (Object.keys(patch).length > 0) {
            changes.set(id, { before, patch: { ...changes.get(id)?.patch, ...patch } });
          }
        }
        if (changes.size === 0)
          return {
            ok: false,
            message: `没有匹配到可修改的条目${missing.length ? `（未找到 id：${missing.join("、")}）` : ""}`,
          };
        pushUndo({ bookId: activeBook.id, changes });
        updateBookById(activeBook.id, (book) => ({
          ...book,
          entries: book.entries.map((entry) => {
            const change = changes.get(entry.id);
            return change ? { ...entry, ...change.patch } : entry;
          }),
        }));
        return { ok: true, message: `✓ 已更新 ${changes.size} 个条目${missing.length ? `（未找到 id：${missing.join("、")}）` : ""}` };
      },
    }),
    [activeBook, customPrompts, pushSnapshot, pushUndo, updateBookById],
  );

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
      const patch = { content: obj.content };
      pushUndo({ bookId: activeBook.id, changes: new Map([[entryId, { before: entry, patch }]]) });
      updateBookById(activeBook.id, (book) => ({
        ...book,
        entries: book.entries.map((item) => item.id === entryId ? { ...item, ...patch } : item),
      }));
      return { ok: true, message: "✓ 已更新条目内容", budget, usage };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e), budget };
    }
  };

  const value: WorldBookCtx = {
    ...wb,
    controller,
    modifyEntryContent,
    undoDepth,
    undoLastAi,
    removeActiveBook: () => {
      if (!activeBook) return;
      wb.removeActiveBook();
      removeLinksFor({ kind: "worldbook", id: activeBook.id });
    },
    restoreSnapshot: (data: unknown) => {
      const snapshot = data as { targetId?: string; book?: unknown };
      const targetId = snapshot?.targetId;
      if (!targetId || !snapshot.book) return;
      const restored = { ...normalizeWorldBook(snapshot.book), id: targetId };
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
