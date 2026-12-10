import { ResourceSelect } from "../components/ResourceSelect";
import { useMemo, useRef, useState, type DragEvent } from "react";
import { WorldBookReviewDialog } from "../features/worldbook/WorldBookReviewDialog";
import { WorldBookPrecisionEditor } from "../features/worldbook/WorldBookPrecisionEditor";
import LinkPanel from "../components/LinkPanel";
import { indexWorldBook } from "../features/worldbook/folders";
import { EntryProtocols } from "../features/protocol/ProtocolAssociations";
import { FolderActions, WorldBookDialog, formatFolderPath, type FolderAction } from "../features/worldbook/WorldBookDialog";
import { useWorldBookCtx } from "../features/worldbook/worldbookContext";
import { worldBookBackupText } from "../features/worldbook/worldbookData";
import { worldBookToJsonText } from "../sillytavern/worldbook";
import { useWorkspace } from "../storage/workspaceContext";
import type { FolderId, WorldBook, WorldBookEntry, WorldBookFolder } from "../types/worldbook";
import { importTextFile, exportTextFile } from "../utils/fileio";
import { BatchExportDialog } from "../components/BatchExportDialog";
import { BatchItemPicker } from "../components/BatchItemPicker";

type Editor = ReturnType<typeof useWorldBookCtx>;
type FileAction = "import" | "export" | "backup" | "restore";
type DropTarget = { folderId: FolderId; beforeId?: string };
type DragItem = { kind: "entry"; id: string } | { kind: "folder"; id: string; blocked: Set<FolderId> };
type TreeRow = (
  { kind: "folder"; folder: WorldBookFolder } |
  { kind: "entry"; entry: WorldBookEntry }
) & { depth: number };

function bookLabel(book: WorldBook, i: number) {
  return book.name.trim() || `未命名世界书 ${i + 1}`;
}

export default function WorldBookPage({ visible, simulate }: { visible: boolean; simulate(bookId: string, entryId: string): void }) {
  const wb = useWorldBookCtx();
  const [fileOpen, setFileOpen] = useState(false);
  const [batchSelection, setBatchSelection] = useState<Set<string>>();
  const [error, setError] = useState("");
  const [editVersion, setEditVersion] = useState(0);
  const book = wb.activeBook;

  if (!wb.books) return null;
  const allBooks = wb.books;
  const selectedBooks = allBooks.filter(({ id }) => batchSelection?.has(id));
  const openBatch = () => setBatchSelection(new Set(book ? [book.id] : []));

  const handleFile = async (action: FileAction) => {
    setFileOpen(false);
    setError("");
    try {
      if (action === "export" || action === "backup") {
        if (!book) return;
        const base = book.name.trim() || "worldbook";
        if (action === "export") await exportTextFile(base + ".json", worldBookToJsonText(book));
        else await exportTextFile(base + ".stcm-worldbook.json", worldBookBackupText(book));
        return;
      }

      if (action === "import" && book && (book.entries.length > 0 || book.folders.length > 0) &&
          !window.confirm("导入标准世界书将替换当前世界书的条目和文件夹。是否继续？")) return;
      const file = await importTextFile(["json"]);
      if (!file) return;
      if (action === "restore") wb.restoreBackup(file.text);
      else {
        wb.importFromText(file.text);
        setEditVersion((version) => version + 1);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {wb.aiResult && <p className="border-b border-border px-4 py-2 text-xs text-muted" role="status">{wb.aiResult}</p>}
      {visible && wb.aiReview && <WorldBookReviewDialog review={wb.aiReview}
        confirm={wb.confirmAiOperations} close={wb.closeAiReview} />}
      {error && <div role="alert" className="border-b border-border bg-danger/10 px-4 py-2 text-xs text-danger">{error}</div>}
      {wb.saveError && (
        <div role="alert" className="flex items-center gap-2 border-b border-border bg-danger/10 px-4 py-2 text-xs text-danger">
          世界书保存失败：{wb.saveError}
          <button className="btn" onClick={wb.retrySave}>重试保存</button>
        </div>
      )}
      {book ? (
        <WorldBookEditor
          key={book.id + ":" + editVersion}
          book={book}
          books={wb.books}
          wb={wb}
          openFiles={() => setFileOpen(true)}
          openBatch={openBatch}
          simulate={(id) => simulate(book.id, id)}
        />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4">
          <p className="text-sm text-muted">还没有世界书</p>
          <div className="flex gap-2">
            <button className="btn btn-primary" onClick={wb.addBook}>+ 新建世界书</button>
            <button className="btn" onClick={() => setFileOpen(true)}>导入 / 导出</button>
          </div>
        </div>
      )}
      {fileOpen && (
        <WorldBookDialog title="导入 / 导出世界书" close={() => setFileOpen(false)}>
          <div className="space-y-4 text-sm">
            <div className="space-y-2">
              <h3 className="font-medium">SillyTavern 标准 JSON</h3>
              <p className="text-muted">包含全部条目和触发参数。导入时，所有条目位于根目录。</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn" onClick={() => void handleFile("import")}>导入标准 JSON</button>
                {book && <button className="btn" onClick={() => void handleFile("export")}>导出标准 JSON</button>}
                {book && <button className="btn" onClick={() => { setFileOpen(false); openBatch(); }}>批量导出标准 JSON</button>}
              </div>
            </div>
            <div className="space-y-2 border-t border-border pt-4">
              <h3 className="font-medium">编辑器备份</h3>
              <p className="text-muted">保留文件夹、条目归属和显示顺序。恢复备份会新建一本世界书。</p>
              <div className="flex flex-wrap gap-2">
                <button className="btn" onClick={() => void handleFile("restore")}>从编辑器备份恢复</button>
                {book && <button className="btn" onClick={() => void handleFile("backup")}>导出编辑器备份</button>}
              </div>
            </div>
          </div>
        </WorldBookDialog>
      )}
      {batchSelection && (
        <BatchExportDialog title="批量导出世界书" count={selectedBooks.length} onClose={() => setBatchSelection(undefined)}
          makeFiles={() => selectedBooks.map((selected) => ({
            name: selected.name, fallback: "worldbook", extension: "json",
            contents: () => ({ data: worldBookToJsonText(selected) }),
          }))}>
          <BatchItemPicker label="世界书" selection={batchSelection} onChange={setBatchSelection}
            items={allBooks.map((item, i) => ({ id: item.id, name: bookLabel(item, i), detail: item.entries.length + " 条" }))} />
        </BatchExportDialog>
      )}
    </div>
  );
}

function WorldBookEditor({ book, books, wb, openFiles, openBatch, simulate }: {
  book: WorldBook;
  books: WorldBook[];
  wb: Editor;
  openFiles(): void;
  openBatch(): void;
  simulate(id: string): void;
}) {
  const { pushSnapshot } = useWorkspace();
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [newEntryId, setNewEntryId] = useState<string | null>(null);
  const [foldersOpen, setFoldersOpen] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [folderAction, setFolderAction] = useState<FolderAction | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const dragRef = useRef<DragItem | null>(null);
  const highlightRef = useRef<HTMLElement | null>(null);

  const index = useMemo(() => indexWorldBook(book), [book]);
  const selected = new Set([...selectedIds].filter((id) => index.entriesById.has(id)));
  const q = search.trim().toLowerCase();
  const results = useMemo(() => q ? book.entries.filter((e) =>
    e.name.toLowerCase().includes(q) || e.keys.some((k) => k.toLowerCase().includes(q)) ||
    e.secondaryKeys.some((k) => k.toLowerCase().includes(q)) ||
    e.content.toLowerCase().includes(q),
  ) : book.entries, [book.entries, q]);
  const allSelected = results.length > 0 && results.every((e) => selected.has(e.id));
  const name = bookLabel(book, books.findIndex((b) => b.id === book.id));

  const rows = useMemo(() => {
    if (q) return [];
    const pending: TreeRow[] = [];
    const visible: TreeRow[] = [];
    const pushDirectory = (parent: FolderId, depth: number) => {
      const entries = index.displayEntries(parent);
      const children = index.children.get(parent) ?? [];
      for (let i = entries.length - 1; i >= 0; i--) pending.push({ kind: "entry", entry: entries[i], depth });
      for (let i = children.length - 1; i >= 0; i--) pending.push({ kind: "folder", folder: children[i], depth });
    };
    pushDirectory(null, 0);
    while (pending.length > 0) {
      const row = pending.pop()!;
      visible.push(row);
      if (row.kind === "folder" && foldersOpen.has(row.folder.id)) pushDirectory(row.folder.id, row.depth + 1);
    }
    return visible;
  }, [index, foldersOpen, q]);

  const showFolder = (id: FolderId, createdId?: string) => {
    const path = index.folderPath(id);
    setFoldersOpen((open) => new Set([...open, ...path.map((folder) => folder.id), ...(createdId ? [createdId] : [])]));
  };

  const addEntry = (folderId: FolderId) => {
    showFolder(folderId);
    setSearch("");
    const id = wb.addEntry(folderId);
    setExpandedId(id);
    setNewEntryId(id);
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const deleteSelected = () => {
    if (!window.confirm(`确定删除选中的 ${selected.size} 个条目吗？此操作不可撤销。`)) return;
    wb.removeEntries(selected);
    setSelectedIds(new Set());
  };

  const clearHighlight = () => {
    if (highlightRef.current) delete highlightRef.current.dataset.drop;
    highlightRef.current = null;
  };

  const clearDrag = () => {
    clearHighlight();
    dragRef.current = null;
  };

  const beginDrag = (event: DragEvent<HTMLButtonElement>, kind: DragItem["kind"], id: string) => {
    clearDrag();
    if (kind === "folder") {
      const folder = index.foldersById.get(id)!;
      const blocked: Set<FolderId> = new Set([id, folder.parentId]);
      for (const row of index.walk(id)) blocked.add(row.folder.id);
      dragRef.current = { kind, id, blocked };
    } else {
      dragRef.current = { kind, id };
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-stcm-worldbook", id);
  };

  const eventsFor = (target: DropTarget) => dropEvents(target, dragRef, highlightRef, clearHighlight, (item) => {
    clearDrag();
    if (item.kind === "folder") wb.moveFolder(item.id, target.folderId);
    else wb.moveEntries(new Set([item.id]), target.folderId, target.beforeId ?? null);
    showFolder(target.folderId);
  });

  const renderEntry = (entry: WorldBookEntry, path?: string) => (
    <EntryCard
      entry={entry}
      simulate={() => simulate(entry.id)}
      path={path}
      selected={selected.has(entry.id)}
      onToggleSelect={() => toggleSelect(entry.id)}
      expanded={expandedId === entry.id}
      focusName={newEntryId === entry.id}
      onToggle={() => {
        setNewEntryId(null);
        setExpandedId(expandedId === entry.id ? null : entry.id);
      }}
      onChange={(patch) => wb.updateEntry(entry.id, patch)}
      onDuplicate={() => wb.duplicateEntry(entry.id)}
      onMove={() => setFolderAction({ kind: "moveEntries", ids: new Set([entry.id]) })}
      onRemove={() => {
        if (window.confirm(`确定删除条目「${entry.name || entry.keys.join("/") || "未命名"}」吗？`)) {
          wb.removeEntry(entry.id);
        }
      }}
      onDragHandle={(event) => beginDrag(event, "entry", entry.id)}
      onDragEnd={clearDrag}
      drop={eventsFor({ folderId: entry.folderId, beforeId: entry.id })}
    />
  );

  const renderFolder = (folder: WorldBookFolder) => {
    const expanded = foldersOpen.has(folder.id);
    const direct = index.entriesInFolder(folder.id).length;
    const total = index.counts.get(folder.id)?.entries ?? 0;
    return (
      <div className="card flex items-center gap-1 bg-panel-2 data-[drop=true]:border-accent" {...eventsFor({ folderId: folder.id })}>
        <button
          className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm hover:text-accent"
          onClick={() => {
            const next = new Set(foldersOpen);
            if (expanded) next.delete(folder.id);
            else next.add(folder.id);
            setFoldersOpen(next);
          }}
          aria-expanded={expanded}
          title={folder.name}
        >
          <span aria-hidden="true" className="text-xs text-muted">{expanded ? "▼" : "▶"}</span>
          <span className="truncate font-medium">{folder.name}</span>
          <span className="shrink-0 text-xs text-muted" title={`直属 ${direct} 条，含子目录共 ${total} 条`}>
            {total === direct ? `${total} 条` : `${direct} / ${total} 条`}
          </span>
        </button>
        <button className="btn btn-ghost shrink-0 px-2 py-1" aria-label={`在「${folder.name}」中添加条目`} onClick={() => addEntry(folder.id)}>
          + 条目
        </button>
        <button
          className="btn btn-ghost shrink-0 px-2 py-1"
          aria-label={`管理文件夹「${folder.name}」`}
          onClick={() => setFolderAction({ kind: "manage", id: folder.id })}
        >⋯</button>
        <DragHandle
          label={`拖动文件夹「${folder.name}」`}
          onDragStart={(event) => beginDrag(event, "folder", folder.id)}
          onDragEnd={clearDrag}
        />
      </div>
    );
  };

  const resultPaths = new Map<FolderId, string>();
  return (
    <>
      <div className="flex h-12 shrink-0 flex-nowrap items-center gap-2 overflow-x-auto border-b border-border bg-panel px-4">
        <ResourceSelect label="切换世界书" value={book.id} onChange={wb.selectBook}
          nodes={books.map((item, index) => ({ id: item.id, key: item.id, label: bookLabel(item, index), search: item.entries.length + " 条" }))} />
        <button className="btn shrink-0" onClick={wb.addBook}>新建书</button>
        <button className="btn shrink-0" onClick={wb.duplicateBook}>复制书</button>
        <button className="btn btn-ghost shrink-0" onClick={() => setLinkOpen(true)}>🔗 联动</button>
        <button
          className="btn btn-ghost shrink-0"
          onClick={() => pushSnapshot("worldbook", book.id, `「${name}」手动存档`, { targetId: book.id, book }, "manual")}
          title="保存当前世界书及文件夹结构（每本保留最新一份手动存档）"
        >
          💾 存档
        </button>
        <span className="hidden whitespace-nowrap text-xs text-muted lg:inline">
          {wb.savedAt ? `已自动保存 ${wb.savedAt.toLocaleTimeString("zh-CN", { hour12: false })}` : "修改后自动保存"}
        </span>
        <div className="flex-1" />
        <button className="btn shrink-0" onClick={openFiles}>导入 / 导出</button>
        <button className="btn shrink-0" onClick={openBatch}>批量导出</button>
        <button
          className="btn shrink-0 text-danger"
          onClick={() => {
            if ((book.entries.length > 0 || book.folders.length > 0) &&
                !window.confirm(`确定删除世界书「${name}」及其所有文件夹和条目吗？`)) return;
            wb.removeActiveBook();
          }}
        >删除书</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel px-4 py-2">
        <input className="input max-w-[200px] flex-1" value={book.name} onChange={(e) => wb.updateBook({ name: e.target.value })} placeholder="当前世界书名称" />
        <input className="input min-w-36 flex-1" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索条目名称 / 关键词 / 内容…" />
        {!allSelected && results.length > 0 && (
          <button className="btn btn-ghost shrink-0" onClick={() => setSelectedIds(new Set(results.map((e) => e.id)))}>{q ? "全选结果" : "全选整本"}</button>
        )}
        {selected.size > 0 && (
          <>
            <button className="btn shrink-0" onClick={() => setFolderAction({ kind: "moveEntries", ids: selected })}>移动选中({selected.size})</button>
            <button className="btn shrink-0" onClick={() => { wb.duplicateEntries(selected); setSelectedIds(new Set()); }}>复制选中({selected.size})</button>
            <button className="btn shrink-0 text-danger" onClick={deleteSelected}>删除选中({selected.size})</button>
            <button className="btn btn-ghost shrink-0" onClick={() => setSelectedIds(new Set())}>取消选择</button>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel px-4 py-2">
        <button className="btn" onClick={() => setFolderAction({ kind: "create", parentId: null })}>+ 新建文件夹</button>
        <button className="btn btn-primary" onClick={() => addEntry(null)}>+ 添加根目录条目</button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-3xl space-y-2 pb-8">
          {q ? (
            results.length === 0 ? <p className="pt-12 text-center text-sm text-muted">没有匹配「{search}」的条目。</p> :
              results.map((entry) => {
                let path = resultPaths.get(entry.folderId);
                if (!path) {
                  path = formatFolderPath(index.entryPath(entry.id));
                  resultPaths.set(entry.folderId, path);
                }
                return <div key={entry.id}>{renderEntry(entry, path)}</div>;
              })
          ) : (
            <>
              <div
                className="card flex items-center gap-2 bg-panel-2 px-3 py-2 text-sm data-[drop=true]:border-accent"
                aria-label="根目录"
                {...eventsFor({ folderId: null })}
              >
                <span className="font-medium">根目录</span>
                <span className="text-xs text-muted">直属 {index.entriesInFolder(null).length} 条 · 全书 {book.entries.length} 条</span>
              </div>
              {rows.map((row) => (
                <div
                  key={row.kind === "folder" ? "folder:" + row.folder.id : "entry:" + row.entry.id}
                  style={{ marginInlineStart: Math.min(row.depth, 8) * 12 }}
                >
                  {row.kind === "folder" ? renderFolder(row.folder) : renderEntry(row.entry)}
                </div>
              ))}
              {rows.length === 0 && <p className="pt-12 text-center text-sm text-muted">这本世界书还没有条目。可手工创建，或在左侧点「正式生成」。</p>}
            </>
          )}
        </div>
      </div>

      {folderAction && (
        <FolderActions
          key={folderAction.kind}
          action={folderAction}
          index={index}
          close={() => setFolderAction(null)}
          setAction={setFolderAction}
          create={(folderName, parentId) => {
            showFolder(parentId, wb.createFolder(folderName, parentId));
            setSearch("");
          }}
          rename={wb.renameFolder}
          moveFolder={(id, parentId) => { wb.moveFolder(id, parentId); showFolder(parentId); }}
          moveEntries={(ids, folderId) => { wb.moveEntries(ids, folderId); showFolder(folderId); }}
          remove={wb.deleteFolder}
          reorder={wb.reorderFolder}
          reorderEntry={(id, direction) => {
            wb.reorderEntry(id, direction);
            const entry = index.entriesById.get(id);
            if (entry) showFolder(entry.folderId);
            setSearch("");
          }}
          addEntry={addEntry}
        />
      )}
      {linkOpen && <LinkPanel self={{ kind: "worldbook", id: book.id }} selfLabel={name} onClose={() => setLinkOpen(false)} />}
    </>
  );
}

function dropEvents(
  target: DropTarget,
  drag: { current: DragItem | null },
  highlight: { current: HTMLElement | null },
  clearHighlight: () => void,
  move: (item: DragItem) => void,
) {
  const accepts = (item: DragItem) => item.kind === "folder"
    ? target.beforeId === undefined && !item.blocked.has(target.folderId)
    : target.beforeId !== item.id;
  return {
    onDragOver(event: DragEvent<HTMLDivElement>) {
      if (!drag.current || !accepts(drag.current)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (highlight.current === event.currentTarget) return;
      clearHighlight();
      highlight.current = event.currentTarget;
      event.currentTarget.dataset.drop = "true";
    },
    onDragLeave(event: DragEvent<HTMLDivElement>) {
      if (highlight.current === event.currentTarget &&
          !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) clearHighlight();
    },
    onDrop(event: DragEvent<HTMLDivElement>) {
      const item = drag.current;
      if (!item || !accepts(item) || event.dataTransfer.getData("application/x-stcm-worldbook") !== item.id) return;
      event.preventDefault();
      move(item);
    },
  };
}

function DragHandle({ label, onDragStart, onDragEnd }: {
  label: string;
  onDragStart(event: DragEvent<HTMLButtonElement>): void;
  onDragEnd(): void;
}) {
  return (
    <button
      className="btn btn-ghost shrink-0 cursor-grab px-2 py-1 active:cursor-grabbing"
      tabIndex={-1}
      aria-label={label}
      title={label}
      draggable
      onClick={(event) => event.stopPropagation()}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >⠿</button>
  );
}

function EntryCard({
  entry,
  selected,
  onToggleSelect,
  expanded,
  focusName,
  onToggle,
  onChange,
  onDuplicate,
  onMove,
  path,
  onDragHandle,
  onDragEnd,
  drop,
  onRemove,
  simulate,
}: {
  entry: WorldBookEntry;
  selected: boolean;
  onToggleSelect(): void;
  expanded: boolean;
  focusName: boolean;
  onToggle(): void;
  onChange(patch: Partial<WorldBookEntry>): void;
  onDuplicate(): void;
  onMove(): void;
  path?: string;
  onDragHandle(event: DragEvent<HTMLButtonElement>): void;
  onDragEnd(): void;
  drop: ReturnType<typeof dropEvents>;
  onRemove(): void;
  simulate(): void;
}) {
  const [aiOpen, setAiOpen] = useState(false);
  const title = entry.name || entry.keys.join(" / ") || "未命名条目";

  return (
    <div {...drop} className={"card data-[drop=true]:border-accent " + (selected ? "border-accent/60" : "")}>
      <div className="flex cursor-pointer select-none items-center gap-2 px-4 py-3" onClick={onToggle}>
        <input
          type="checkbox"
          checked={selected}
          onClick={(e) => e.stopPropagation()}
          onChange={onToggleSelect}
          title="选中以批量操作"
        />
        <span className={"text-xs text-muted transition-transform " + (expanded ? "rotate-90" : "")}>▶</span>
        <div className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{title}</span>
          {path && <span className="block truncate text-xs text-muted" title={path}>{path}</span>}
        </div>
        {entry.keys.slice(0, 3).map((k, i) => (
          <span key={`${k}-${i}`} className="hidden rounded bg-panel-2 px-1.5 py-0.5 text-xs text-muted sm:inline">
            {k}
          </span>
        ))}
        {!entry.enabled && (
          <span className="rounded bg-danger/15 px-1.5 py-0.5 text-xs text-danger">已禁用</span>
        )}
        {entry.constant && (
          <span className="rounded bg-accent/15 px-1.5 py-0.5 text-xs text-accent">常驻</span>
        )}
        <span className="text-xs text-muted" title="注入顺序">#{entry.order}</span>
        <button
          className="btn btn-ghost shrink-0 px-2 py-1"
          onClick={(event) => { event.stopPropagation(); onMove(); }}
          aria-label={`移动条目「${title}」`}
          title="移动或调整显示顺序"
        >
          移动 / 排序
        </button>
        <button type="button" className="btn" onClick={(event) => { event.stopPropagation(); simulate(); }}>模拟 RP</button>
        <DragHandle
          label={`拖动条目「${title}」`}
          onDragStart={onDragHandle}
          onDragEnd={onDragEnd}
        />
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="label">条目名称</span>
              <input
                className="input"
                value={entry.name}
                autoFocus={focusName}
                onChange={(ev) => onChange({ name: ev.target.value })}
                placeholder="例如：神乐集团"
              />
            </label>
            <label className="block">
              <span className="label">主关键词 Keys（逗号分隔）</span>
              <input
                className="input"
                value={entry.keys.join(", ")}
                onChange={(ev) =>
                  onChange({ keys: ev.target.value.split(/[,，]/).map((k) => k.trim()) })
                }
                placeholder="神乐集团, 神乐"
              />
            </label>
            <label className="block">
              <span className="label">次要关键词（逗号分隔）</span>
              <input
                className="input"
                value={entry.secondaryKeys.join(", ")}
                onChange={(ev) => onChange({ secondaryKeys: ev.target.value.split(/[,，]/).map((k) => k.trim()) })}
              />
            </label>
            <label className="flex self-end items-center gap-1.5 py-2 text-sm">
              <input
                type="checkbox"
                checked={entry.selective}
                onChange={(ev) => onChange({ selective: ev.target.checked })}
              />
              使用次要关键词
            </label>
          </div>

          <EntryProtocols entry={entry} update={onChange} />
          <label className="block">
            <span className="label">内容 Content</span>
            <textarea
              className="textarea"
              rows={7}
              value={entry.content}
              onChange={(ev) => onChange({ content: ev.target.value })}
              placeholder="条目内容……"
            />
          </label>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={entry.enabled}
                onChange={(ev) => onChange({ enabled: ev.target.checked })}
              />
              启用
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={entry.constant}
                onChange={(ev) => onChange({ constant: ev.target.checked })}
              />
              Constant（常驻）
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              注入顺序
              <input
                className="input w-20"
                type="number"
                value={entry.order}
                onChange={(ev) => onChange({ order: Number(ev.target.value) || 0 })}
              />
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              位置
              <select
                className="input w-32"
                value={entry.position}
                onChange={(ev) =>
                  onChange({
                    position: ev.target.value === "before" || ev.target.value === "after"
                      ? ev.target.value : Number(ev.target.value),
                  })
                }
              >
                <option value="before">角色定义前</option>
                <option value="after">角色定义后</option>
                <option value={2}>作者注释前</option>
                <option value={3}>作者注释后</option>
                <option value={4}>聊天深度</option>
                <option value={5}>示例对话前</option>
                <option value={6}>示例对话后</option>
                <option value={7}>Outlet</option>
                {typeof entry.position === "number" && (entry.position < 2 || entry.position > 7 || !Number.isInteger(entry.position)) && (
                  <option value={entry.position}>位置 {entry.position}</option>
                )}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-between border-t border-border pt-3">
            <button
              className="text-xs text-accent hover:underline"
              onClick={() => {
                setAiOpen((v) => !v);
              }}
            >
              AI修改内容
            </button>
            <div className="flex gap-2">
              <button className="btn" onClick={onDuplicate}>
                复制
              </button>
              <button className="btn text-danger" onClick={onRemove}>
                删除
              </button>
            </div>
          </div>

          {aiOpen && <WorldBookPrecisionEditor entry={entry} close={() => setAiOpen(false)} />}
        </div>
      )}
    </div>
  );
}
