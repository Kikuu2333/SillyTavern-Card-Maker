import { useCallback, useEffect, useRef, useState } from "react";
import {
  newEntry,
  newWorldBook,
  type FolderId,
  type WorldBook,
  type WorldBookEntry,
} from "../../types/worldbook";
import { parseWorldBook } from "../../sillytavern/worldbook";
import { loadWorkspace, updateWorkspace } from "../../storage/workspace";
import { genId } from "../../utils/id";
import { addFolder, deleteFolder, moveEntries, moveFolder, renameFolder, reorderEntry, reorderFolder, type EntryReorder } from "./folders";
import { copyWorldBook, loadWorldBooks, readWorldBookBackup } from "./worldbookData";

function organizationChanged(previous: WorldBook[] | null, next: WorldBook[]) {
  if (previous?.length !== next.length) return true;
  return next.some((book, i) => {
    const before = previous[i];
    if (before === book) return false;
    return before.id !== book.id || before.folders !== book.folders ||
      before.entries.length !== book.entries.length || book.entries.some((entry, j) => {
        const old = before.entries[j];
        return old.id !== entry.id || old.folderId !== entry.folderId || old.displayOrder !== entry.displayOrder;
      });
  });
}

export function useWorldBooks() {
  const [books, setBooks] = useState<WorldBook[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveError, setSaveError] = useState("");
  const [saveAttempt, setSaveAttempt] = useState(0);
  const queuedBooks = useRef<WorldBook[] | null>(null);

  useEffect(() => {
    void loadWorkspace().then((ws) => {
      const list = loadWorldBooks(ws);
      const active = list.find((book) => book.id === ws.activeWorldBookId);
      setBooks(list);
      setActiveId(active?.id ?? list[0]?.id ?? null);
    });
  }, []);

  useEffect(() => {
    if (!books) return;
    let current = true;
    const save = () => {
      queuedBooks.current = books;
      let failed = false;
      void updateWorkspace({
        worldbooks: books,
        worldbook: undefined,
        activeWorldBookId: activeId ?? undefined,
      }, (error) => {
        failed = true;
        if (current) setSaveError(String(error));
      }).then(() => {
        if (!current || failed) return;
        setSaveError("");
        setSavedAt(new Date());
      });
    };
    // 文件夹和归属变化直接排队保存；正文编辑继续使用原来的防抖间隔。
    if (organizationChanged(queuedBooks.current, books)) {
      save();
      return () => { current = false; };
    }
    const timer = window.setTimeout(save, 500);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [books, activeId, saveAttempt]);

  const activeBook = books?.find((b) => b.id === activeId) ?? books?.[0] ?? null;

  const updateBookById = useCallback((id: string, change: (book: WorldBook) => WorldBook) => {
    setBooks((previous) => {
      if (!previous) return previous;
      const index = previous.findIndex((book) => book.id === id);
      if (index < 0) return previous;
      const updated = change(previous[index]);
      if (updated === previous[index]) return previous;
      return previous.map((book, i) => i === index ? updated : book);
    });
  }, []);

  const changeActive = (change: (book: WorldBook) => WorldBook) => {
    if (activeBook) updateBookById(activeBook.id, change);
  };

  const updateBook = (patch: Pick<WorldBook, "name">) =>
    changeActive((book) => ({ ...book, ...patch }));

  const setEntries = (change: (entries: WorldBookEntry[]) => WorldBookEntry[]) =>
    changeActive((book) => ({ ...book, entries: change(book.entries) }));

  const selectBook = (id: string) => {
    if (books?.some((b) => b.id === id)) setActiveId(id);
  };

  const appendBook = (book: WorldBook, activate = true) => {
    setBooks((prev) => [...(prev ?? []), book]);
    if (activate) setActiveId(book.id);
    return book.id;
  };

  const removeActiveBook = () => {
    if (!activeBook) return;
    setBooks((previous) => previous?.filter((b) => b.id !== activeBook.id) ?? null);
    setActiveId(null);
  };

  const updateEntry = (id: string, patch: Partial<WorldBookEntry>) =>
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));

  const addEntry = (folderId: FolderId = null) => {
    const entry = newEntry();
    changeActive((book) => ({
      ...book,
      entries: [
        ...book.entries,
        { ...entry, folderId: book.folders.some((folder) => folder.id === folderId) ? folderId : null },
      ],
    }));
    return entry.id;
  };

  const removeEntries = (ids: Set<string>) =>
    setEntries((prev) => prev.filter((e) => !ids.has(e.id)));

  const duplicateEntries = (ids: Set<string>) => {
    const copies = new Map([...ids].map((id) => [id, genId()]));
    setEntries((prev) => prev.flatMap((entry) => {
      const id = copies.get(entry.id);
      return id ? [entry, { ...entry, id, name: entry.name + " (副本)" }] : [entry];
    }));
  };

  const importToActive = (text: string) => {
    const imported = parseWorldBook(text);
    if (!activeBook) appendBook(imported);
    else changeActive((book) => ({ ...imported, id: book.id, embeddedFromCardId: book.embeddedFromCardId }));
  };

  return {
    books,
    activeBook,
    activeId: activeBook?.id ?? null,
    savedAt,
    saveError,
    retrySave: () => setSaveAttempt((attempt) => attempt + 1),
    selectBook,
    addBook: () => appendBook(newWorldBook()),
    duplicateBook: () => activeBook && appendBook(copyWorldBook(activeBook)),
    removeActiveBook,
    updateBook,
    updateEntry,
    updateBookById,
    addEntry,
    duplicateEntry: (id: string) => duplicateEntries(new Set([id])),
    removeEntry: (id: string) => removeEntries(new Set([id])),
    removeEntries,
    duplicateEntries,
    importFromText: importToActive,
    appendBook,
    restoreBackup: (text: string) => appendBook(readWorldBookBackup(text)),
    createFolder: (name: string, parentId: FolderId) => {
      const id = genId();
      changeActive((book) => addFolder(book, { id, name, parentId }));
      return id;
    },
    renameFolder: (id: string, name: string) => changeActive((book) => renameFolder(book, id, name)),
    moveFolder: (id: string, parentId: FolderId) => changeActive((book) => moveFolder(book, id, parentId)),
    reorderFolder: (id: string, delta: -1 | 1) => changeActive((book) => reorderFolder(book, id, delta)),
    reorderEntry: (id: string, direction: EntryReorder) => changeActive((book) => reorderEntry(book, id, direction)),
    moveEntries: (ids: ReadonlySet<string>, folderId: FolderId, beforeId?: string | null) =>
      changeActive((book) => moveEntries(book, ids, folderId, beforeId)),
    deleteFolder: (id: string, mode: "keep" | "recursive") => changeActive((book) => deleteFolder(book, id, mode)),
    setBooks,
  };
}
