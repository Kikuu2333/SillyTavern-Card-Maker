import {
  getWorldBookSelective,
  normalizeWorldBookKeywords,
  type EntryPosition,
  type WorldBook,
  type WorldBookEntry,
  type WorldBookFolder,
} from "../../types/worldbook";
import { genId } from "../../utils/id";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function nonEmptyId(id: unknown): id is string {
  return typeof id === "string" && id.length > 0;
}

function normalizeFolders(input: unknown): WorldBookFolder[] {
  if (!Array.isArray(input)) return [];
  const folders = new Map<string, WorldBookFolder>();
  for (const value of input) {
    const { id, name, parentId } = record(value);
    if (!nonEmptyId(id) || folders.has(id)) continue;
    folders.set(id, {
      id,
      parentId: nonEmptyId(parentId) ? parentId : null,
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

export function normalizeWorldBook(input: unknown): WorldBook {
  const raw = record(input);
  const folders = normalizeFolders(raw.folders);
  const folderIds = new Set(folders.map((f) => f.id));
  const entries = (Array.isArray(raw.entries) ? raw.entries : []).map(record);
  const reserved = new Set(entries.map((entry) => entry.id).filter(nonEmptyId));
  const used = new Set<string>();
  return {
    id: nonEmptyId(raw.id) ? raw.id : genId(),
    ...(nonEmptyId(raw.embeddedFromCardId) ? { embeddedFromCardId: raw.embeddedFromCardId } : {}),
    name: typeof raw.name === "string" ? raw.name : "",
    folders,
    entries: entries.map((e): WorldBookEntry => {
      let id = nonEmptyId(e.id) ? e.id : "";
      if (!id || used.has(id)) {
        do { id = genId(); } while (reserved.has(id) || used.has(id));
      }
      used.add(id);
      const { keysecondary, secondary_keys, selective, ...extra } = record(e.extra);
      const secondaryKeys = normalizeWorldBookKeywords(e.secondaryKeys ?? keysecondary ?? secondary_keys);
      const position: EntryPosition =
        e.position === "after" || (typeof e.position === "number" && Number.isFinite(e.position))
          ? e.position : "before";
      return {
        id,
        ...(typeof e.sourceId === "number" || typeof e.sourceId === "string" ? { sourceId: e.sourceId } : {}),
        ...(typeof e.sourceComment === "string" ? { sourceComment: e.sourceComment } : {}),
        ...(typeof e.embeddedEntryIndex === "number" && Number.isInteger(e.embeddedEntryIndex) && e.embeddedEntryIndex >= 0
          ? { embeddedEntryIndex: e.embeddedEntryIndex } : {}),
        folderId: nonEmptyId(e.folderId) && folderIds.has(e.folderId) ? e.folderId : null,
        ...(typeof e.displayOrder === "number" && Number.isFinite(e.displayOrder)
          ? { displayOrder: e.displayOrder } : {}),
        name: typeof e.name === "string" ? e.name : "",
        keys: normalizeWorldBookKeywords(e.keys),
        secondaryKeys,
        selective: getWorldBookSelective(e.selective ?? selective, secondaryKeys),
        content: typeof e.content === "string" ? e.content : "",
        enabled: e.enabled !== false,
        constant: e.constant === true,
        order: typeof e.order === "number" && Number.isFinite(e.order) ? e.order : 100,
        position,
        extra,
      };
    }),
    ...(raw.extra ? { extra: record(raw.extra) } : {}),
  };
}

export function loadWorldBooks(workspace: { worldbooks?: unknown[]; worldbook?: unknown }): WorldBook[] {
  if (Array.isArray(workspace.worldbooks) && workspace.worldbooks.length > 0) {
    return workspace.worldbooks.map(normalizeWorldBook);
  }
  return workspace.worldbook ? [normalizeWorldBook(workspace.worldbook)] : [];
}

export function copyWorldBook(book: WorldBook): WorldBook {
  const { embeddedFromCardId: _source, ...independentBook } = book;
  const ids = new Map(book.folders.map((f) => [f.id, genId()]));
  return {
    ...independentBook,
    id: genId(),
    name: (book.name.trim() || "未命名世界书") + " (副本)",
    folders: book.folders.map((f) => ({
      ...f,
      id: ids.get(f.id)!,
      parentId: f.parentId === null ? null : ids.get(f.parentId)!,
    })),
    entries: book.entries.map((e) => ({
      ...e,
      id: genId(),
      folderId: e.folderId === null ? null : ids.get(e.folderId)!,
    })),
  };
}

export function worldBookBackupText(book: WorldBook): string {
  return JSON.stringify({ format: "stcm.worldbook", version: 1, book }, null, 2);
}

export function readWorldBookBackup(text: string): WorldBook {
  const envelope = record(JSON.parse(text));
  const book = record(envelope.book);
  if (envelope.format !== "stcm.worldbook" || envelope.version !== 1 ||
      !Array.isArray(book.entries) || !Array.isArray(book.folders)) {
    throw new Error("请选择本编辑器导出的世界书备份（版本 1）。");
  }
  return normalizeWorldBook({ ...book, id: genId(), embeddedFromCardId: undefined });
}
