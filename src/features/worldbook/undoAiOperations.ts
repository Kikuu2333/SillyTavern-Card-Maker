import type { WorldBook, WorldBookEntry, WorldBookFolder } from "../../types/worldbook";
import { sameEntryValue } from "./aiOperations";

export interface WorldBookUndo {
  before: WorldBook;
  after: WorldBook;
}

function byId<T extends { id: string }>(items: readonly T[]) {
  return new Map(items.map((item) => [item.id, item]));
}

function sameEntry(a: WorldBookEntry, b: WorldBookEntry): boolean {
  return (Object.keys(a).length === Object.keys(b).length &&
    (Object.keys(a) as (keyof WorldBookEntry)[]).every((key) => sameEntryValue(a[key], b[key])));
}

/** Insert only resources removed by the AI, keeping today's relative order of surviving resources. */
function restoreOrder<T extends { id: string }>(current: T[], before: T[], restore: ReadonlySet<string>): T[] {
  const existing = byId(current);
  const oldIds = new Set(before.map(({ id }) => id));
  const insert = new Map<string | undefined, T[]>();
  let anchor: string | undefined;
  for (let i = before.length - 1; i >= 0; i--) {
    const item = before[i];
    if (existing.has(item.id)) anchor = item.id;
    else if (restore.has(item.id)) {
      const items = insert.get(anchor) ?? [];
      items.push(item);
      insert.set(anchor, items);
    }
  }
  const tail = (insert.get(undefined) ?? []).reverse();
  const lastOriginal = current.reduce((last, item, index) => oldIds.has(item.id) ? index : last, -1);
  const result = current.flatMap((item) => [...(insert.get(item.id) ?? []).reverse(), item]);
  const tailIndex = lastOriginal < 0 ? 0 : result.findIndex(({ id }) => id === current[lastOriginal].id) + 1;
  return tail.length ? [...result.slice(0, tailIndex), ...tail, ...result.slice(tailIndex)] : result;
}

function restoreEntries(
  current: WorldBookEntry[], before: WorldBookEntry[], after: WorldBookEntry[], folders: ReadonlySet<string>,
): WorldBookEntry[] {
  const old = byId(before);
  const applied = byId(after);
  const stillExists = byId(current);
  const validFolder = (id: WorldBookEntry["folderId"]) => id === null || folders.has(id);
  const removed = new Set(before.filter((item) =>
    !applied.has(item.id) && !stillExists.has(item.id) && validFolder(item.folderId)).map(({ id }) => id));
  const remaining = current.flatMap((entry) => {
    const previous = old.get(entry.id);
    const proposed = applied.get(entry.id);
    if (!proposed) return [entry];
    if (!previous) return sameEntry(entry, proposed) ? [] : [entry];
    const changes = Object.fromEntries((Object.keys(previous) as (keyof WorldBookEntry)[])
      .filter((key) => key !== "folderId" && key !== "displayOrder" &&
        !sameEntryValue(previous[key], proposed[key]) && sameEntryValue(entry[key], proposed[key]))
      .map((key) => [key, previous[key]]));
    const moved = previous.folderId !== proposed.folderId || previous.displayOrder !== proposed.displayOrder;
    if (!moved || entry.folderId !== proposed.folderId || entry.displayOrder !== proposed.displayOrder || !validFolder(previous.folderId))
      return [Object.keys(changes).length ? { ...entry, ...changes } : entry];
    const { displayOrder: _currentOrder, ...unranked } = entry;
    return [{
      ...unranked, ...changes, folderId: previous.folderId,
      ...(previous.displayOrder !== undefined && { displayOrder: previous.displayOrder }),
    }];
  });
  return restoreOrder(remaining, before, removed);
}

export function undoWorldBookOperations(current: WorldBook, { before, after }: WorldBookUndo): WorldBook {
  if (current.id !== before.id || current.id !== after.id) return current;
  const old = byId(before.folders);
  const applied = byId(after.folders);
  const live = byId(current.folders);
  const removed = new Set(before.folders.filter(({ id }) => !applied.has(id) && !live.has(id)).map(({ id }) => id));

  for (const id of removed) {
    const visited = new Set<string>();
    for (let parent = old.get(id)?.parentId; parent != null && !live.has(parent); parent = old.get(parent)?.parentId) {
      if (visited.has(parent) || !removed.has(parent)) {
        removed.delete(id);
        break;
      }
      visited.add(parent);
    }
  }

  const folders = restoreOrder(current.folders, before.folders, removed).map((folder) => {
    const previous = old.get(folder.id);
    const proposed = applied.get(folder.id);
    if (!previous || !proposed) return folder;
    const name = folder.name === proposed.name ? previous.name : folder.name;
    const parentId = folder.parentId === proposed.parentId &&
      (previous.parentId === null || live.has(previous.parentId) || removed.has(previous.parentId))
      ? previous.parentId : folder.parentId;
    // A manual move can make the old parent a descendant. Check the final relation before restoring it.
    return { ...folder, name, parentId };
  });
  const desired = byId(folders);
  for (const folder of folders) {
    const previous = live.get(folder.id);
    if (!previous || previous.parentId === folder.parentId) continue;
    const visited = new Set([folder.id]);
    for (let parent = folder.parentId; parent !== null; parent = desired.get(parent)?.parentId ?? null) {
      if (visited.has(parent)) {
        folder.parentId = previous.parentId;
        break;
      }
      visited.add(parent);
    }
  }

  const entries = restoreEntries(current.entries, before.entries, after.entries, new Set(desired.keys()));
  const appliedAdded = new Set(after.folders.filter(({ id }) => !old.has(id)).map(({ id }) => id));
  const toRemove = new Set(folders.flatMap((folder) => {
    if (!appliedAdded.has(folder.id)) return [];
    const previous = applied.get(folder.id)!;
    if (folder.name !== previous.name || folder.parentId !== previous.parentId) return [];
    const siblings = new Set(current.folders.filter((item) => item.parentId === folder.parentId).map(({ id }) => id));
    const comparable = new Set(after.folders.filter((item) => item.parentId === folder.parentId && siblings.has(item.id)).map(({ id }) => id));
    const oldIndex = after.folders.filter(({ id }) => comparable.has(id)).findIndex(({ id }) => id === folder.id);
    const newIndex = current.folders.filter(({ id }) => comparable.has(id)).findIndex(({ id }) => id === folder.id);
    return oldIndex === newIndex ? [folder.id] : [];
  }));
  const keep = (id: WorldBookFolder["parentId"]) => {
    for (let parent = id; parent !== null && toRemove.delete(parent);) {
      parent = desired.get(parent)?.parentId ?? null;
    }
  };
  for (const entry of entries) keep(entry.folderId);
  for (const folder of folders) if (!toRemove.has(folder.id)) keep(folder.parentId);

  return { ...current, folders: folders.filter(({ id }) => !toRemove.has(id)), entries };
}
