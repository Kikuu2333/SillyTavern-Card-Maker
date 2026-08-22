import { useEffect, useRef, useState } from "react";
import {
  newWorldBook,
  type WorldBook,
  type WorldBookEntry,
} from "../../types/worldbook";
import { parseWorldBook } from "../../sillytavern/worldbook";
import { loadWorkspace, updateWorkspace } from "../../storage/workspace";
import { genId } from "../../utils/id";

function normalizeEntry(input: unknown): WorldBookEntry {
  const o = (input ?? {}) as Record<string, unknown>;
  return {
    id: typeof o.id === "string" && o.id ? o.id : genId(),
    name: typeof o.name === "string" ? o.name : "",
    keys: Array.isArray(o.keys) ? (o.keys as unknown[]).map(String) : [],
    content: typeof o.content === "string" ? o.content : "",
    enabled: o.enabled !== false,
    constant: o.constant === true,
    order: typeof o.order === "number" ? o.order : 100,
    position: o.position === "after" ? "after" : "before",
    extra:
      o.extra && typeof o.extra === "object" && !Array.isArray(o.extra)
        ? (o.extra as Record<string, unknown>)
        : {},
  };
}

function normalize(input: unknown): WorldBook {
  if (!input || typeof input !== "object") return newWorldBook();
  const o = input as Record<string, unknown>;
  const seen = new Set<string>();
  const entries = (Array.isArray(o.entries) ? o.entries : []).map((e) => {
    const entry = normalizeEntry(e);
    while (seen.has(entry.id)) entry.id = genId();
    seen.add(entry.id);
    return entry;
  });
  return {
    id: typeof o.id === "string" && o.id ? o.id : genId(),
    name: typeof o.name === "string" ? o.name : "",
    entries,
  };
}

/**
 * 多本世界书：列表 + 当前书。
 * 新建 = 追加一本空白书并切换，不覆盖已有书。
 */
export function useWorldBooks() {
  const [books, setBooks] = useState<WorldBook[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const loadedRef = useRef(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      const ws = await loadWorkspace();
      let list = (ws.worldbooks as unknown[] | undefined)?.map(normalize) ?? [];
      if (list.length === 0 && ws.worldbook) list = [normalize(ws.worldbook)];
      let active = ws.activeWorldBookId ?? null;
      if (!list.find((b) => b.id === active)) active = list[0]?.id ?? null;
      setBooks(list);
      setActiveId(active);
      loadedRef.current = true;
    })();
  }, []);

  useEffect(() => {
    if (!loadedRef.current || !books) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      void updateWorkspace({
        worldbooks: books,
        activeWorldBookId: activeId ?? undefined,
      }).then(() => setSavedAt(new Date()));
    }, 500);
    return () => window.clearTimeout(timerRef.current);
  }, [books, activeId]);

  const activeBook = books?.find((b) => b.id === activeId) ?? books?.[0] ?? null;

  const updateBook = (patch: Partial<WorldBook>) =>
    setBooks((prev) =>
      prev
        ? prev.map((b) => (b.id === activeBook?.id ? { ...b, ...patch } : b))
        : prev,
    );

  const setEntries = (fn: (prev: WorldBookEntry[]) => WorldBookEntry[]) =>
    setBooks((prev) =>
      prev
        ? prev.map((b) =>
            b.id === activeBook?.id ? { ...b, entries: fn(b.entries) } : b,
          )
        : prev,
    );

  const selectBook = (id: string) => {
    if (id && books?.some((b) => b.id === id)) setActiveId(id);
  };

  const addBook = () => {
    const book = newWorldBook();
    setBooks((prev) => [...(prev ?? []), book]);
    setActiveId(book.id);
    return book.id;
  };

  const removeActiveBook = () => {
    if (!books) return;
    const next = books.filter((b) => b.id !== activeBook?.id);
    setBooks(next);
    setActiveId(next[0]?.id ?? null);
  };

  const updateEntry = (id: string, patch: Partial<WorldBookEntry>) =>
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  const addEntry = () => {
    const entry: WorldBookEntry = {
      id: genId(),
      name: "",
      keys: [],
      content: "",
      enabled: true,
      constant: false,
      order: 100,
      position: "before",
      extra: {},
    };
    setEntries((prev) => [...prev, entry]);
    return entry.id;
  };

  const duplicateEntry = (id: string) =>
    setEntries((prev) => {
      const idx = prev.findIndex((e) => e.id === id);
      if (idx < 0) return prev;
      const copy = { ...prev[idx], id: genId(), name: prev[idx].name + " (副本)" };
      return [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
    });

  const removeEntry = (id: string) =>
    setEntries((prev) => prev.filter((e) => e.id !== id));

  /** 批量：删除多个条目 */
  const removeEntries = (ids: Set<string>) =>
    setEntries((prev) => prev.filter((e) => !ids.has(e.id)));

  /** 批量：复制多个条目（追加到各自身后） */
  const duplicateEntries = (ids: Set<string>) =>
    setEntries((prev) => {
      const next: WorldBookEntry[] = [];
      for (const e of prev) {
        next.push(e);
        if (ids.has(e.id))
          next.push({ ...e, id: genId(), name: e.name + " (副本)" });
      }
      return next;
    });

  const importToActive = (text: string) => {
    const imported = parseWorldBook(text);
    if (!books || !activeBook) {
      setBooks([...(books ?? []), imported]);
      setActiveId(imported.id);
      return;
    }
    setBooks(
      books.map((b) => (b.id === activeBook.id ? { ...imported, id: b.id } : b)),
    );
  };

  return {
    books,
    activeBook,
    activeId,
    savedAt,
    selectBook,
    addBook,
    removeActiveBook,
    updateBook,
    updateEntry,
    addEntry,
    duplicateEntry,
    removeEntry,
    removeEntries,
    duplicateEntries,
    importToActive,
    setBooks,
  };
}
