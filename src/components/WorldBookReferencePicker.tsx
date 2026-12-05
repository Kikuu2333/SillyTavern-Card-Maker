import { useDeferredValue, useMemo, useState } from "react";
import type { FolderId, WorldBook, WorldBookEntry } from "../types/worldbook";
import { indexWorldBook } from "../features/worldbook/folders";
import { formatFolderPath } from "../features/worldbook/WorldBookDialog";
import {
  countSelectedByFolder, EMPTY_BOOK_SELECTION, resolveBookSelection, resolveWorldBookReferences,
  toggleReferenceEntry, toggleReferenceFolder, type BookSelection, type WorldBookReferences,
} from "../features/chat/worldBookReferences";

const PAGE_SIZE = 80;
const entryName = (entry: WorldBookEntry) => entry.name || entry.keys.join(" / ") || "未命名条目";

export function WorldBookReferencePicker({ books, selection, onChange, initialBookId, excludedTarget }: {
  books: readonly WorldBook[];
  selection: WorldBookReferences;
  onChange(next: WorldBookReferences): void;
  initialBookId?: string;
  excludedTarget?: { bookId: string; entryId: string };
}) {
  const [bookId, setBookId] = useState(selection.wholeBookId ?? initialBookId ?? books[0]?.id);
  const [location, setLocation] = useState<FolderId>(null);
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search.trim().toLocaleLowerCase());
  const [showSelected, setShowSelected] = useState(false);
  const [page, setPage] = useState(0);
  const book = books.find((item) => item.id === bookId) ?? books[0];
  const index = useMemo(() => book && indexWorldBook(book), [book]);
  const current = index?.foldersById.has(location ?? "") ? location : null;
  const scope = (book && selection.scopes[book.id]) || EMPTY_BOOK_SELECTION;
  const target = excludedTarget?.bookId === book?.id ? excludedTarget?.entryId : undefined;
  const selected = useMemo(() => index ? resolveBookSelection(index, scope).filter((entry) => entry.id !== target) : [],
    [index, scope, target]);
  const checked = useMemo(() => new Set(selected.map((entry) => entry.id)), [selected]);
  const counts = useMemo(() => index && countSelectedByFolder(index, selected), [index, selected]);
  const resolved = useMemo(
    () => resolveWorldBookReferences(books, selection).flatMap(({ book: referenceBook, entries }) =>
      entries.filter((entry) => excludedTarget?.bookId !== referenceBook.id || entry.id !== excludedTarget.entryId)
        .map((entry) => ({ book: referenceBook, entry }))),
    [books, selection, excludedTarget?.bookId, excludedTarget?.entryId],
  );

  const changeScope = (id: string, next: BookSelection) => onChange({
    ...selection, scopes: { ...selection.scopes, [id]: next },
  });

  const results = useMemo(() => {
    if (showSelected) return resolved;
    if (!index || !book) return [];
    const entries = term
      ? book.entries.filter((entry) =>
          [entry.name, ...entry.keys, ...entry.secondaryKeys, entry.content].some((text) => text.toLocaleLowerCase().includes(term)))
      : index.displayEntries(current);
    return entries.filter((entry) => entry.id !== target).map((entry) => ({ book, entry }));
  }, [showSelected, resolved, index, book, term, current, target]);
  const resultPage = Math.min(page, Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1));
  const visible = results.slice(resultPage * PAGE_SIZE, (resultPage + 1) * PAGE_SIZE);
  const selectAllResults = (checkedNow: boolean) => {
    if (!book) return;
    const resultIds = new Set(results.map(({ entry }) => entry.id));
    changeScope(book.id, {
      folders: scope.folders,
      entries: checkedNow ? [...new Set([...scope.entries, ...resultIds])] : scope.entries.filter((id) => !resultIds.has(id)),
      excluded: checkedNow ? scope.excluded.filter((id) => !resultIds.has(id)) : [...new Set([...scope.excluded, ...resultIds])],
    });
  };

  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-32 flex-1">
          <span className="label">参考世界书</span>
          <select className="input" value={selection.mode === "full" ? selection.wholeBookId ?? "" : book?.id ?? ""}
            onChange={(event) => {
              const id = event.target.value;
              setBookId(id);
              setLocation(null);
              setSearch("");
              setPage(0);
              if (selection.mode === "full") onChange({ ...selection, wholeBookId: id });
            }}>
            {selection.mode === "full" && !books.some(({ id }) => id === selection.wholeBookId) && (
              <option value="">选择世界书</option>
            )}
            {books.map(({ id, name }) => <option key={id} value={id}>{name || "未命名世界书"}</option>)}
          </select>
        </label>
        {selection.mode === "manual" && (
          <div className="flex self-end gap-2">
            <button className="btn" aria-pressed={showSelected} onClick={() => {
              setShowSelected(!showSelected);
              setPage(0);
            }}>{showSelected ? "浏览条目" : "查看已选"}（{resolved.length}）</button>
            <button className="btn btn-ghost" disabled={!Object.keys(selection.scopes).length}
              onClick={() => { onChange({ ...selection, scopes: {} }); setPage(0); }}>清空选择</button>
          </div>
        )}
      </div>
      {selection.mode === "full" && <p className="text-muted">将发送整本世界书的 {resolved.length} 个条目。</p>}
      {selection.mode === "manual" && book && index && (
        <>
          {!showSelected && (
            <>
              <input className="input" aria-label="搜索参考条目" placeholder="搜索名称、关键词或正文" value={search}
                onChange={(event) => { setSearch(event.target.value); setPage(0); }} />
              {!term && (
                <>
                  <div className="flex items-center gap-2">
                    {current !== null && <button className="btn btn-ghost" onClick={() => {
                      setLocation(index.foldersById.get(current)?.parentId ?? null);
                      setPage(0);
                    }}>返回上一级</button>}
                    <span className="min-w-0 break-words text-muted">{formatFolderPath(index.folderPath(current))}</span>
                  </div>
                  {(index.children.get(current) ?? []).map((folder) => {
                    const total = (index.counts.get(folder.id)?.entries ?? 0) -
                      (target && index.entryPath(target).some((ancestor) => ancestor.id === folder.id) ? 1 : 0);
                    const count = counts?.get(folder.id) ?? 0;
                    const all = total ? count === total : scope.folders.includes(folder.id);
                    const partial = count > 0 && !all;
                    return (
                      <div key={folder.id} className="flex items-center gap-2 rounded border border-border px-2 py-1">
                        <input type="checkbox" aria-label={`参考文件夹 ${folder.name}`}
                          checked={all} ref={(el) => { if (el) el.indeterminate = partial; }}
                          onChange={(event) => changeScope(book.id, toggleReferenceFolder(index, scope, folder.id, event.target.checked))} />
                        <button className="flex min-w-0 flex-1 items-center justify-between gap-2 py-1 text-left hover:text-accent"
                          onClick={() => { setLocation(folder.id); setPage(0); }}>
                          <span className="truncate">{folder.name}</span>
                          <span className="shrink-0 text-muted">{count} / {total}　›</span>
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
              {results.length > 0 && (
                <div className="flex gap-2">
                  <button className="btn btn-ghost" onClick={() => selectAllResults(true)}>全选{term ? "搜索结果" : "直属条目"}</button>
                  <button className="btn btn-ghost" onClick={() => selectAllResults(false)}>取消全选</button>
                </div>
              )}
            </>
          )}
          {showSelected && books.flatMap((selectedBook) => {
            const selectedScope = selection.scopes[selectedBook.id];
            if (!selectedScope?.folders.length) return [];
            const selectedIndex = selectedBook === book ? index : indexWorldBook(selectedBook);
            return selectedScope.folders.flatMap((id) => selectedIndex.foldersById.has(id) ? [
              <div key={JSON.stringify([selectedBook.id, id])} className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1">
                <span className="min-w-0 break-words">{selectedBook.name || "未命名世界书"} · {formatFolderPath(selectedIndex.folderPath(id))}</span>
                <button className="btn btn-ghost shrink-0" onClick={() => changeScope(selectedBook.id, { ...selectedScope, folders: selectedScope.folders.filter((folderId) => folderId !== id) })}>移除文件夹</button>
              </div>,
            ] : []);
          })}
          <ul className="divide-y divide-border rounded border border-border">
            {visible.map(({ book: entryBook, entry }) => {
              const name = entryName(entry);
              const entryScope = selection.scopes[entryBook.id] ?? EMPTY_BOOK_SELECTION;
              return (
                <li key={JSON.stringify([entryBook.id, entry.id])} className="flex items-center gap-2 px-2 py-1.5">
                  {showSelected ? <>
                    <span className="min-w-0 flex-1 break-words">{entryBook.name || "未命名世界书"} · {name}</span>
                    <button className="btn btn-ghost shrink-0" aria-label={`移除参考 ${name}`}
                      onClick={() => changeScope(entryBook.id, toggleReferenceEntry(entryScope, entry.id, false))}>移除</button>
                  </> : <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input type="checkbox" checked={checked.has(entry.id)}
                      onChange={(event) => changeScope(book.id, toggleReferenceEntry(scope, entry.id, event.target.checked))}
                      aria-label={`参考条目 ${name}`} />
                    <span className="min-w-0 break-words">
                      {name}
                      {term && <span className="block text-muted">{formatFolderPath(index.entryPath(entry.id))}</span>}
                    </span>
                  </label>}
                </li>
              );
            })}
            {!results.length && <li className="p-2 text-muted">{showSelected ? "没有已选条目。" : "没有符合条件的条目。"}</li>}
          </ul>
          {results.length > PAGE_SIZE && (
            <div className="flex items-center justify-between">
              <button className="btn btn-ghost" disabled={resultPage === 0} onClick={() => setPage(resultPage - 1)}>上一页</button>
              <span className="text-muted">{resultPage + 1} / {Math.ceil(results.length / PAGE_SIZE)} 页 · {results.length} 条</span>
              <button className="btn btn-ghost" disabled={(resultPage + 1) * PAGE_SIZE >= results.length} onClick={() => setPage(resultPage + 1)}>下一页</button>
            </div>
          )}
        </>
      )}
      {!books.length && <p className="text-muted">当前没有可供参考的世界书。</p>}
    </div>
  );
}
