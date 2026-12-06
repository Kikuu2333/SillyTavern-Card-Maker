import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { FolderId, WorldBookFolder } from "../../types/worldbook";
import type { EntryReorder, indexWorldBook } from "./folders";

export function WorldBookDialog({ title, close, children, wide }: {
  title: string;
  close(): void;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={"m-auto max-h-[85vh] overflow-y-auto rounded-lg border border-border bg-panel p-5 text-text shadow-xl backdrop:bg-black/50 " +
        (wide ? "w-[min(50rem,calc(100%-2rem))]" : "w-[min(32rem,calc(100%-2rem))]")}
      onCancel={(event) => { event.preventDefault(); close(); }}
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <h2 id={titleId} className="min-w-0 truncate text-base font-semibold">{title}</h2>
        <button className="btn btn-ghost" onClick={close} aria-label="关闭对话框">×</button>
      </div>
      {children}
    </dialog>
  );
}

export type FolderAction =
  | { kind: "create"; parentId: FolderId }
  | { kind: "manage" | "rename" | "moveFolder" | "delete"; id: string }
  | { kind: "moveEntries"; ids: ReadonlySet<string> };

export function formatFolderPath(folders: WorldBookFolder[]) {
  return ["根目录", ...folders.map((folder) => folder.name)].join(" / ");
}

export function FolderActions({
  action, index, close, setAction, create, rename, moveFolder, moveEntries, remove, reorder, reorderEntry, addEntry, entryLabel = "条目",
}: {
  action: FolderAction;
  entryLabel?: string;
  index: ReturnType<typeof indexWorldBook>;
  close(): void;
  setAction(action: FolderAction): void;
  create(name: string, parentId: FolderId): void;
  rename(id: string, name: string): void;
  moveFolder(id: string, parentId: FolderId): void;
  moveEntries(ids: ReadonlySet<string>, folderId: FolderId): void;
  remove(id: string, mode: "keep" | "recursive"): void;
  reorder(id: string, delta: -1 | 1): void;
  reorderEntry(id: string, direction: EntryReorder): void;
  addEntry(id: string): void;
}) {
  const folder = "id" in action ? index.foldersById.get(action.id) : undefined;

  if (action.kind === "create" || action.kind === "rename") {
    const title = action.kind === "create" ? "新建文件夹" : "重命名文件夹";
    const path = action.kind === "create"
      ? formatFolderPath(index.folderPath(action.parentId))
      : folder && formatFolderPath(index.folderPath(folder.parentId));
    return (
      <NameDialog
        key={action.kind}
        title={title}
        path={path}
        initialName={folder?.name ?? ""}
        close={close}
        submit={(name) => {
          if (action.kind === "create") create(name, action.parentId);
          else rename(action.id, name);
          close();
        }}
      />
    );
  }

  if (action.kind === "moveEntries") {
    const ids = new Set([...action.ids].filter((id) => index.entriesById.has(id)));
    const sources = new Set([...ids].map((id) => index.entriesById.get(id)!.folderId));
    const entry = ids.size === 1 ? index.entriesById.get([...ids][0]) : undefined;
    const siblings = entry ? index.displayEntries(entry.folderId) : [];
    const position = entry ? siblings.findIndex((sibling) => sibling.id === entry.id) : -1;
    return (
      <MoveDialog
        title={entry ? "移动或排序" + entryLabel : `移动 ${ids.size} 个${entryLabel}`}
        index={index}
        current={sources.size === 1 ? [...sources][0] : undefined}
        close={close}
        submit={(destination) => { moveEntries(ids, destination); close(); }}
        sorting={entry && (
          <div className="mb-4 space-y-2 border-b border-border pb-4">
            <p className="break-words text-xs text-muted">
              {formatFolderPath(index.folderPath(entry.folderId))} · 显示位置 {position + 1} / {siblings.length}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn" disabled={position === 0} onClick={() => reorderEntry(entry.id, "up")}>上移一位</button>
              <button type="button" className="btn" disabled={position === siblings.length - 1} onClick={() => reorderEntry(entry.id, "down")}>下移一位</button>
              <button type="button" className="btn" disabled={position === 0} onClick={() => reorderEntry(entry.id, "top")}>移至顶部</button>
              <button type="button" className="btn" disabled={position === siblings.length - 1} onClick={() => reorderEntry(entry.id, "bottom")}>移至底部</button>
            </div>
          </div>
        )}
      />
    );
  }
  if (!folder) return null;

  if (action.kind === "moveFolder") {
    return (
      <MoveDialog
        title={`移动文件夹「${folder.name}」`}
        index={index}
        current={folder.parentId}
        excluded={folder.id}
        close={close}
        submit={(destination) => { moveFolder(folder.id, destination); close(); }}
      />
    );
  }

  if (action.kind === "delete") {
    const count = index.counts.get(folder.id)!;
    return (
      <DeleteDialog
        name={folder.name}
        path={formatFolderPath(index.folderPath(folder.parentId))}
        count={count}
        entryLabel={entryLabel}
        close={close}
        submit={(mode) => { remove(folder.id, mode); close(); }}
      />
    );
  }

  const siblings = index.children.get(folder.parentId) ?? [];
  const position = siblings.findIndex((sibling) => sibling.id === folder.id);
  return (
    <WorldBookDialog title={`文件夹「${folder.name}」`} close={close}>
      <p className="mb-3 break-words text-xs text-muted">{formatFolderPath(index.folderPath(folder.id))}</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn" onClick={() => setAction({ kind: "create", parentId: folder.id })}>新建子文件夹</button>
        <button className="btn" onClick={() => { addEntry(folder.id); close(); }}>添加{entryLabel}</button>
        <button className="btn" onClick={() => setAction({ kind: "rename", id: folder.id })}>重命名</button>
        <button className="btn" onClick={() => setAction({ kind: "moveFolder", id: folder.id })}>移动文件夹</button>
        <button className="btn" disabled={position === 0} onClick={() => reorder(folder.id, -1)}>上移</button>
        <button className="btn" disabled={position === siblings.length - 1} onClick={() => reorder(folder.id, 1)}>下移</button>
        <button className="btn text-danger" onClick={() => setAction({ kind: "delete", id: folder.id })}>删除文件夹</button>
      </div>
    </WorldBookDialog>
  );
}

function NameDialog({ title, path, initialName, close, submit }: {
  title: string;
  path?: string;
  initialName: string;
  close(): void;
  submit(name: string): void;
}) {
  const [name, setName] = useState(initialName);
  return (
    <WorldBookDialog title={title} close={close}>
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim()) submit(name.trim()); }}>
        {path && <p className="mb-3 break-words text-xs text-muted">{path}</p>}
        <label className="block">
          <span className="label">文件夹名称</span>
          <input className="input" autoFocus required value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={close}>取消</button>
          <button className="btn btn-primary" disabled={!name.trim()}>保存</button>
        </div>
      </form>
    </WorldBookDialog>
  );
}

function MoveDialog({ title, index, current, excluded, close, submit, sorting }: {
  title: string;
  index: ReturnType<typeof indexWorldBook>;
  current?: FolderId;
  excluded?: string;
  close(): void;
  submit(destination: FolderId): void;
  sorting?: ReactNode;
}) {
  const [destination, setDestination] = useState(current ?? "");
  return (
    <WorldBookDialog title={title} close={close}>
      {sorting}
      <form onSubmit={(event) => {
        event.preventDefault();
        if ((destination || null) !== current) submit(destination || null);
      }}>
        <label className="block">
          <span className="label">目标目录</span>
          <select className="input" autoFocus value={destination} onChange={(event) => setDestination(event.target.value)}>
            <option value="">根目录</option>
            {Array.from(index.walk(null, (id) => id !== excluded), ({ folder }) =>
              folder.id === excluded ? null : (
                <option key={folder.id} value={folder.id}>{formatFolderPath(index.folderPath(folder.id))}</option>
              ),
            )}
          </select>
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={close}>取消</button>
          <button className="btn btn-primary" disabled={(destination || null) === current}>移动</button>
        </div>
      </form>
    </WorldBookDialog>
  );
}

function DeleteDialog({ name, path, count, close, submit, entryLabel }: {
  name: string;
  path: string;
  count: { folders: number; entries: number };
  entryLabel: string;
  close(): void;
  submit(mode: "keep" | "recursive"): void;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const nonempty = count.folders > 0 || count.entries > 0;
  return (
    <WorldBookDialog title={`删除文件夹「${name}」`} close={close}>
      <p className="text-sm">此文件夹包含 {count.folders} 个子文件夹、{count.entries} 个{entryLabel}（含后代）。</p>
      {nonempty && (
        <>
          <p className="mt-2 break-words text-sm text-muted">保留内容会将直属子文件夹和{entryLabel}移至「{path}」，保留子文件夹内的结构。</p>
          <label className="mt-4 flex items-center gap-2 text-sm text-danger">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            确认永久删除此文件夹及全部内容
          </label>
        </>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button className="btn btn-ghost" autoFocus onClick={close}>取消</button>
        {nonempty && (
          <button className="btn text-danger" disabled={!confirmed} onClick={() => submit("recursive")}>删除全部</button>
        )}
        <button className="btn btn-primary" onClick={() => submit("keep")}>{nonempty ? "保留内容并删除" : "删除空文件夹"}</button>
      </div>
    </WorldBookDialog>
  );
}
