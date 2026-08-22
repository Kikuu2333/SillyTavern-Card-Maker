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
import type { WorldBook, WorldBookEntry } from "../../types/worldbook";
import { genId } from "../../utils/id";
import { newEntry } from "../../types/worldbook";
import { parseAiEntries, entryPatchFromAi } from "../../sillytavern/worldbook";
import { chatStream } from "../../ai/chat";
import {
  getBasePrompt,
  worldbookEntryModifyPrompt,
  worldbookGenerateRules,
  worldbookModifyRules,
} from "../../ai/prompts";
import { tryParseJsonObject } from "../../utils/json";
import { useWorkspace } from "../../storage/workspaceContext";
import type {
  ApplyResult,
  ChatPanelController,
} from "../character/characterContext";

/** 世界书域上下文（多本 + AI 动作 + 撤销） */

interface WorldBookCtx {
  books: WorldBook[] | null;
  activeBook: WorldBook | null;
  activeId: string | null;
  savedAt: Date | null;
  selectBook(id: string): void;
  addBook(): string;
  removeActiveBook(): void;
  updateBook(patch: Partial<WorldBook>): void;
  updateEntry(id: string, patch: Partial<WorldBookEntry>): void;
  addEntry(): string;
  duplicateEntry(id: string): void;
  removeEntry(id: string): void;
  removeEntries(ids: Set<string>): void;
  duplicateEntries(ids: Set<string>): void;
  importFromText(text: string): void;
  controller: ChatPanelController;
  modifyEntryContent(entryId: string, instruction: string): Promise<ApplyResult>;
  undoDepth: number;
  undoLastAi(): void;
  restoreSnapshot(data: unknown): void;
}

const Ctx = createContext<WorldBookCtx | null>(null);

export function WorldBookProvider({ children }: { children: ReactNode }) {
  const wb = useWorldBooks();
  const { books, activeBook, setBooks } = wb;
  const [undoDepth, setUndoDepth] = useState(0);
  const undoStackRef = useRef<{ bookId: string; book: WorldBook }[]>([]);
  const { activeProfileId, apiProfiles, customPrompts, pushSnapshot } = useWorkspace();

  const pushUndo = useCallback(() => {
    if (!activeBook) return;
    undoStackRef.current.push({
      bookId: activeBook.id,
      book: { ...activeBook, entries: [...activeBook.entries] },
    });
    if (undoStackRef.current.length > 20) undoStackRef.current.shift();
    setUndoDepth(undoStackRef.current.length);
  }, [activeBook]);

  const undoLastAi = useCallback(() => {
    const item = undoStackRef.current.pop();
    if (!item || !books) return;
    setUndoDepth(undoStackRef.current.length);
    setBooks(books.map((b) => (b.id === item.bookId ? item.book : b)));
  }, [books, setBooks]);

  const controller: ChatPanelController = useMemo(
    () => ({
      phase: activeBook && activeBook.entries.length > 0 ? "ready" : "design",
      systemFor: (mode) => {
        const base = getBasePrompt(customPrompts, "worldbook");
        if (mode === "generate") return `${base}\n\n${worldbookGenerateRules()}`;
        if (mode === "modify" && activeBook)
          return `${base}\n\n${worldbookModifyRules(activeBook)}`;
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
          const added: WorldBookEntry[] = entries.map((raw) => {
            const { patch } = entryPatchFromAi(raw);
            return { ...newEntry(), ...patch, id: genId(), extra: {} };
          });
          pushSnapshot(
            "worldbook",
            activeBook.id,
            `「${activeBook.name.trim() || "未命名"}」生成前（${activeBook.entries.length} 条）`,
            { targetId: activeBook.id, book: activeBook },
            "auto",
          );
          pushUndo();
          setBooks(
            (books ?? []).map((b) =>
              b.id === activeBook.id
                ? { ...b, entries: [...b.entries, ...added] }
                : b,
            ),
          );
          return { ok: true, message: `✓ 已生成并追加 ${added.length} 个条目` };
        }

        let updated = 0;
        const missing: string[] = [];
        const next = activeBook.entries.map((e) => ({ ...e }));
        for (const raw of entries) {
          const id = typeof raw.id === "string" ? raw.id : undefined;
          const target = id ? next.find((e) => e.id === id) : undefined;
          if (!target) {
            missing.push(String(id ?? "?"));
            continue;
          }
          const { patch } = entryPatchFromAi(raw);
          if (Object.keys(patch).length > 0) {
            Object.assign(target, patch);
            updated++;
          }
        }
        if (updated === 0)
          return {
            ok: false,
            message: `没有匹配到可修改的条目${missing.length ? `（未找到 id：${missing.join("、")}）` : ""}`,
          };
        pushUndo();
        setBooks(
          (books ?? []).map((b) =>
            b.id === activeBook.id ? { ...b, entries: next } : b,
          ),
        );
        return { ok: true, message: `✓ 已更新 ${updated} 个条目${missing.length ? `（未找到 id：${missing.join("、")}）` : ""}` };
      },
    }),
    [activeBook, books, pushUndo, setBooks, customPrompts],
  );

  const modifyEntryContent = useCallback(
    async (entryId: string, instruction: string): Promise<ApplyResult> => {
      if (!activeBook) return { ok: false, message: "没有当前世界书。" };
      const entry = activeBook.entries.find((e) => e.id === entryId);
      if (!entry) return { ok: false, message: "条目不存在。" };
      const sel = activeProfileId("worldbook") ?? "";
      const [pid, model] = sel.split("::");
      const profile = apiProfiles.find((p) => p.id === pid);
      if (!profile || !model) return { ok: false, message: "请先在左侧选择模型。" };

      const { system, user } = worldbookEntryModifyPrompt(activeBook, entry, instruction);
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
        wb.updateEntry(entryId, {
          content: (obj as { content: string }).content,
        });
        return { ok: true, message: "✓ 已更新条目内容" };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
    [activeBook, activeProfileId, apiProfiles, pushUndo, wb],
  );

  const value: WorldBookCtx = {
    books,
    activeBook,
    activeId: wb.activeId,
    savedAt: wb.savedAt,
    selectBook: wb.selectBook,
    addBook: wb.addBook,
    removeActiveBook: wb.removeActiveBook,
    updateBook: wb.updateBook,
    updateEntry: wb.updateEntry,
    addEntry: wb.addEntry,
    duplicateEntry: wb.duplicateEntry,
    removeEntry: wb.removeEntry,
    removeEntries: wb.removeEntries,
    duplicateEntries: wb.duplicateEntries,
    importFromText: wb.importToActive,
    controller,
    modifyEntryContent,
    undoDepth,
    undoLastAi,
    restoreSnapshot: (data: unknown) => {
      const d = data as { targetId?: string; book?: WorldBook };
      const targetId = d?.targetId ?? "";
      const snap = d?.book;
      if (!targetId || !snap || !books) return;
      setBooks(books.map((b) => (b.id === targetId ? { ...snap } : b)));
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorldBookCtx(): WorldBookCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorldBookCtx 必须在 WorldBookProvider 内使用");
  return ctx;
}
