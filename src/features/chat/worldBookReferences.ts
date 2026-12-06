import type { FolderId, WorldBook, WorldBookEntry } from "../../types/worldbook";
import { indexWorldBook } from "../worldbook/folders";

export type ReferenceMode = "off" | "full" | "manual";
export interface BookSelection {
  folders: string[];
  entries: string[];
  excluded: string[];
}

export interface WorldBookReferences {
  mode: ReferenceMode;
  wholeBookId?: string;
  scopes: Record<string, BookSelection>;
}

export const NO_WORLD_BOOK_REFERENCES: WorldBookReferences = { mode: "off", scopes: {} };
export const EMPTY_BOOK_SELECTION: BookSelection = { folders: [], entries: [], excluded: [] };

function ids(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && id !== ""))] : [];
}

export function normalizeWorldBookReferences(value?: Partial<WorldBookReferences>): WorldBookReferences {
  if (!value || typeof value !== "object") return NO_WORLD_BOOK_REFERENCES;
  const mode = value.mode === "full" || value.mode === "manual" ? value.mode : "off";
  const scopes = Object.fromEntries(Object.entries(value.scopes ?? {}).flatMap(([key, scope]) =>
    scope && typeof scope === "object"
      ? [[key, { folders: ids(scope.folders), entries: ids(scope.entries), excluded: ids(scope.excluded) }]]
      : [],
  ));
  return { mode, wholeBookId: typeof value.wholeBookId === "string" ? value.wholeBookId : undefined, scopes };
}

export function resolveBookSelection(
  index: ReturnType<typeof indexWorldBook<WorldBookEntry>>, selection: BookSelection,
): WorldBookEntry[] {
  const folders = selection.folders.filter((id) => index.foldersById.has(id));
  const excluded = new Set(selection.excluded);
  return index.resolveSelection(folders, selection.entries).filter((entry) => !excluded.has(entry.id));
}

export function resolveWorldBookReferences(books: readonly WorldBook[], selection: WorldBookReferences) {
  if (selection.mode === "off") return [];
  return books.flatMap((book) => {
    if (selection.mode === "full") return book.id === selection.wholeBookId ? [{ book, entries: book.entries }] : [];
    const scope = Object.prototype.hasOwnProperty.call(selection.scopes, book.id) ? selection.scopes[book.id] : undefined;
    if (!scope) return [];
    const entries = resolveBookSelection(indexWorldBook(book), scope);
    return entries.length ? [{ book, entries }] : [];
  });
}

export function toggleReferenceEntry(selection: BookSelection, id: string, checked: boolean): BookSelection {
  return {
    ...selection,
    entries: checked ? [...new Set([...selection.entries, id])] : selection.entries.filter((entryId) => entryId !== id),
    excluded: checked ? selection.excluded.filter((entryId) => entryId !== id) : [...new Set([...selection.excluded, id])],
  };
}

export function toggleReferenceFolder(
  index: ReturnType<typeof indexWorldBook<WorldBookEntry>>, selection: BookSelection, id: string, checked: boolean,
): BookSelection {
  const descendants = new Set([id, ...Array.from(index.walk(id), ({ folder }) => folder.id)]);
  const entries = index.entriesInFolder(id, true);
  const inside = new Set(entries.map((entry) => entry.id));
  const excluded = selection.excluded.filter((entryId) => !inside.has(entryId));
  const folders = checked
    ? [...new Set([...selection.folders, id])]
    : selection.folders.filter((folderId) => !descendants.has(folderId));
  if (!checked && index.folderPath(id).some((folder) => folders.includes(folder.id))) {
    excluded.push(...inside);
  }
  return {
    folders,
    entries: checked ? selection.entries : selection.entries.filter((entryId) => !inside.has(entryId)),
    excluded,
  };
}

export function countSelectedByFolder(index: ReturnType<typeof indexWorldBook<WorldBookEntry>>, entries: WorldBookEntry[]) {
  const counts = new Map<FolderId, number>();
  for (const entry of entries) counts.set(entry.folderId, (counts.get(entry.folderId) ?? 0) + 1);
  for (const { folder } of [...index.walk(null)].reverse()) {
    counts.set(folder.parentId, (counts.get(folder.parentId) ?? 0) + (counts.get(folder.id) ?? 0));
  }
  return counts;
}
