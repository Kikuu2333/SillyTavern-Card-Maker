import { asRecord } from "../../utils/json";
import type { FolderId, WorldBookFolder } from "../../types/worldbook";

export interface FolderEntry {
  id: string;
  folderId: FolderId;
  displayOrder?: number;
}

interface FolderCollection {
  folders: WorldBookFolder[];
  entries: FolderEntry[];
}

function groupsByFolder<T>(items: T[], folderOf: (item: T) => FolderId) {
  const groups = new Map<FolderId, T[]>();
  for (const item of items) {
    const id = folderOf(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function indexWorldBook<Entry extends FolderEntry>(book: { folders: WorldBookFolder[]; entries: Entry[] }) {
  const foldersById = new Map(book.folders.map((folder) => [folder.id, folder]));
  const entriesById = new Map(book.entries.map((entry) => [entry.id, entry]));
  const children = groupsByFolder(book.folders, (folder) => folder.parentId);
  const direct = groupsByFolder(book.entries, (entry) => entry.folderId);

  function* walk(parentId: FolderId, isExpanded: (id: string) => boolean = () => true) {
    const pending = (children.get(parentId) ?? []).slice().reverse().map((folder) => ({ folder, depth: 0 }));
    while (pending.length > 0) {
      const row = pending.pop()!;
      yield row;
      if (!isExpanded(row.folder.id)) continue;
      const nested = children.get(row.folder.id) ?? [];
      for (let i = nested.length - 1; i >= 0; i--) {
        pending.push({ folder: nested[i], depth: row.depth + 1 });
      }
    }
  }

  function folderPath(folderId: FolderId): WorldBookFolder[] {
    const path: WorldBookFolder[] = [];
    for (let id = folderId; id !== null;) {
      const folder = foldersById.get(id);
      if (!folder) break;
      path.push(folder);
      id = folder.parentId;
    }
    return path.reverse();
  }

  function entriesInFolder(folderId: FolderId, recursive = false): Entry[] {
    if (!recursive) return direct.get(folderId) ?? [];
    return resolveSelection([folderId], []);
  }

  /** 合并同一本书中的递归目录及单条选择，沿用底层条目顺序。 */
  function resolveSelection(folderIds: Iterable<FolderId>, entryIds: Iterable<string>) {
    const ids = new Set(entryIds);
    const visited = new Set<FolderId>();
    const pending = [...folderIds];
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const entry of direct.get(id) ?? []) ids.add(entry.id);
      for (const child of children.get(id) ?? []) pending.push(child.id);
    }
    return book.entries.filter((entry) => ids.has(entry.id));
  }

  const counts = new Map<FolderId, { entries: number; folders: number }>();
  for (const { folder } of [...walk(null)].reverse()) {
    const count = counts.get(folder.id) ?? { entries: 0, folders: 0 };
    count.entries += direct.get(folder.id)?.length ?? 0;
    counts.set(folder.id, count);
    const parent = counts.get(folder.parentId) ?? { entries: 0, folders: 0 };
    parent.entries += count.entries;
    parent.folders += count.folders + 1;
    counts.set(folder.parentId, parent);
  }
  const root = counts.get(null) ?? { entries: 0, folders: 0 };
  counts.set(null, { ...root, entries: book.entries.length });

  return {
    foldersById,
    entriesById,
    children,
    walk,
    folderPath,
    entriesInFolder,
    resolveSelection,
    counts,
    entryPath: (id: string) => folderPath(entriesById.get(id)?.folderId ?? null),
    displayEntries: (id: FolderId) => (direct.get(id) ?? []).slice().sort((a, b) =>
      (a.displayOrder ?? Infinity) - (b.displayOrder ?? Infinity)),
  };
}

export function addFolder<Book extends FolderCollection>(book: Book, folder: WorldBookFolder): Book {
  const name = folder.name.trim();
  if (!name || book.folders.some((f) => f.id === folder.id)) return book;
  if (folder.parentId !== null && !book.folders.some((f) => f.id === folder.parentId)) return book;
  return { ...book, folders: [...book.folders, { ...folder, name }] };
}

export function renameFolder<Book extends FolderCollection>(book: Book, id: string, name: string): Book {
  const trimmed = name.trim();
  if (!trimmed || !book.folders.some((f) => f.id === id && f.name !== trimmed)) return book;
  return { ...book, folders: book.folders.map((f) => f.id === id ? { ...f, name: trimmed } : f) };
}

export function moveFolder<Book extends FolderCollection>(
  book: Book, id: string, parentId: FolderId, beforeId?: string | null,
): Book {
  const folder = book.folders.find((f) => f.id === id);
  if (!folder || (beforeId === undefined && folder.parentId === parentId) || beforeId === id) return book;
  const byId = new Map(book.folders.map((f) => [f.id, f]));
  for (let ancestor = parentId; ancestor !== null;) {
    const parent = byId.get(ancestor);
    if (!parent || ancestor === id) return book;
    ancestor = parent.parentId;
  }
  const folders = book.folders.filter((f) => f.id !== id);
  const position = typeof beforeId === "string"
    ? folders.findIndex((f) => f.id === beforeId && f.parentId === parentId)
    : folders.length;
  if (position < 0) return book;
  folders.splice(position, 0, { ...folder, parentId });
  return { ...book, folders };
}

export function reorderFolder<Book extends FolderCollection>(book: Book, id: string, delta: -1 | 1): Book {
  const index = book.folders.findIndex((f) => f.id === id);
  const folder = book.folders[index];
  if (!folder) return book;
  const folders = book.folders.slice();
  for (let i = index + delta; i >= 0 && i < folders.length; i += delta) {
    if (folders[i].parentId !== folder.parentId) continue;
    [folders[index], folders[i]] = [folders[i], folder];
    return { ...book, folders };
  }
  return book;
}

export type EntryReorder = "up" | "down" | "top" | "bottom";

export function reorderEntry<Book extends FolderCollection>(book: Book, id: string, direction: EntryReorder): Book {
  const index = indexWorldBook(book);
  const entry = index.entriesById.get(id);
  if (!entry) return book;
  const siblings = index.displayEntries(entry.folderId);
  const position = siblings.findIndex((sibling) => sibling.id === id);
  const target = { up: position - 1, down: position + 1, top: 0, bottom: siblings.length - 1 }[direction];
  if (target < 0 || target >= siblings.length || target === position) return book;

  const ordered = siblings.slice();
  ordered.splice(position, 1);
  ordered.splice(target, 0, entry);
  return applyDisplayOrder(book, entry.folderId, ordered);
}

function applyDisplayOrder<Book extends FolderCollection>(book: Book, folderId: FolderId, display: FolderEntry[]): Book {
  const ordering = new Map(display.map((entry, order) => [entry.id, order]));
  return {
    ...book,
    entries: book.entries.map((entry) => {
      const displayOrder = ordering.get(entry.id);
      if (displayOrder === undefined || (entry.folderId === folderId && entry.displayOrder === displayOrder))
        return entry;
      return { ...entry, folderId, displayOrder };
    }),
  };
}

export function moveEntries<Book extends FolderCollection>(
  book: Book,
  ids: ReadonlySet<string>,
  folderId: FolderId,
  beforeId?: string | null,
): Book {
  const index = indexWorldBook(book);
  if (folderId !== null && !index.foldersById.has(folderId)) return book;
  const current = index.displayEntries(folderId);
  if (typeof beforeId === "string" && (ids.has(beforeId) || index.entriesById.get(beforeId)?.folderId !== folderId))
    return book;

  const moved = [...ids]
    .map((id) => index.entriesById.get(id))
    .filter((entry): entry is FolderEntry =>
      entry !== undefined && (beforeId !== undefined || entry.folderId !== folderId));
  if (moved.length === 0) return book;
  const movedIds = new Set(moved.map((entry) => entry.id));
  const destination = current.filter((entry) => !movedIds.has(entry.id));
  const insertAt = typeof beforeId === "string" ? destination.findIndex((e) => e.id === beforeId) : destination.length;
  const display = [...destination.slice(0, insertAt), ...moved, ...destination.slice(insertAt)];
  if (display.every((entry, i) => entry === current[i])) return book;
  return applyDisplayOrder(book, folderId, display);
}

export function deleteFolder<Book extends FolderCollection>(book: Book, id: string, mode: "keep" | "recursive"): Book {
  const index = indexWorldBook(book);
  const folder = index.foldersById.get(id);
  if (!folder) return book;
  if (mode === "keep") {
    const moved = moveEntries(book, new Set(index.entriesInFolder(id).map((e) => e.id)), folder.parentId);
    const promoted = (index.children.get(id) ?? []).map((child) => ({ ...child, parentId: folder.parentId }));
    return {
      ...moved,
      folders: book.folders.flatMap((f) => {
        if (f.id === id) return promoted;
        return f.parentId === id ? [] : [f];
      }),
    };
  }

  const removed = new Set([id, ...Array.from(index.walk(id), ({ folder: child }) => child.id)]);
  return {
    ...book,
    folders: book.folders.filter((f) => !removed.has(f.id)),
    entries: book.entries.filter((e) => e.folderId === null || !removed.has(e.folderId)),
  };
}

export function normalizeFolders(input: unknown): WorldBookFolder[] {
  if (!Array.isArray(input)) return [];
  const folders = new Map<string, WorldBookFolder>();
  for (const value of input) {
    const { id, name, parentId } = asRecord(value);
    if (typeof id !== "string" || !id || folders.has(id)) continue;
    folders.set(id, {
      id,
      parentId: typeof parentId === "string" && parentId ? parentId : null,
      name: typeof name === "string" && name.trim() ? name : "未命名文件夹",
    });
  }

  // 每条父边只需访问一次。遇到断链或循环时提升一个文件夹，保留其条目与子树。
  const checked = new Set<string>();
  for (const start of folders.values()) {
    const path = new Set<string>();
    let current = start;
    while (!checked.has(current.id)) {
      path.add(current.id);
      const parent = current.parentId === null ? undefined : folders.get(current.parentId);
      if (!parent || path.has(parent.id)) {
        current.parentId = null;
        break;
      }
      current = parent;
    }
    for (const id of path) checked.add(id);
  }
  return [...folders.values()];
}
