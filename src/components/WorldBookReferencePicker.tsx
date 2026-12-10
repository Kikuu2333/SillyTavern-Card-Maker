import { useMemo } from "react";
import type { WorldBook } from "../types/worldbook";
import { indexWorldBook } from "../features/worldbook/folders";
import {
  EMPTY_BOOK_SELECTION, resolveWorldBookReferences, toggleReferenceEntry, toggleReferenceFolder, type WorldBookReferences,
} from "../features/chat/worldBookReferences";
import { ResourceTree } from "./ResourceTree";
import { folderResourceNodes, resourceNodeId, type ResourceNode } from "./resourceTreeData";

export function WorldBookReferencePicker({ books, selection, onChange, initialBookId, excludedTarget }: {
  books: readonly WorldBook[];
  selection: WorldBookReferences;
  onChange(next: WorldBookReferences): void;
  initialBookId?: string;
  excludedTarget?: { bookId: string; entryId: string };
}) {
  const full = selection.mode === "full";
  const { nodes, folders, indexes } = useMemo(() => {
    const folders = new Map<string, { bookId: string; id: string }>();
    const indexes = new Map(books.map((book) => [book.id, indexWorldBook(book)]));
    const nodes = books.flatMap((book): ResourceNode[] => {
      const id = resourceNodeId("reference-book", book.id);
      const label = book.name || "未命名世界书";
      if (full) return [{ id, label, key: book.id }];
      for (const folder of book.folders) folders.set(resourceNodeId(id, "folder", folder.id), { bookId: book.id, id: folder.id });
      const children = folderResourceNodes(id, book, (entry) => {
        if (excludedTarget?.bookId === book.id && excludedTarget.entryId === entry.id) return undefined;
        return { key: resourceNodeId("entry", book.id, entry.id),
          label: entry.name || entry.keys.join(" / ") || "未命名条目",
          search: [...entry.keys, ...entry.secondaryKeys, entry.content].join(" ") };
      });
      return [{ id, label }, ...children.map((node) => folders.has(node.id) ? { ...node, key: node.id } : node)];
    });
    return { nodes, folders, indexes };
  }, [books, full, excludedTarget?.bookId, excludedTarget?.entryId]);
  const resolved = resolveWorldBookReferences(books, selection);
  const checked = new Set(resolved.flatMap(({ book, entries }) => entries.filter((entry) =>
    excludedTarget?.bookId !== book.id || excludedTarget.entryId !== entry.id)
    .map((entry) => resourceNodeId("entry", book.id, entry.id))));
  const count = checked.size;
  for (const [node, { bookId, id }] of folders) {
    if (selection.scopes[bookId]?.folders.includes(id)) checked.add(node);
  }

  function changeEntries(keys: string[], on: boolean) {
    const scopes = { ...selection.scopes };
    for (const key of keys) {
      const [, bookId, id] = JSON.parse(key) as string[];
      scopes[bookId] = toggleReferenceEntry(scopes[bookId] ?? EMPTY_BOOK_SELECTION, id, on);
    }
    onChange({ ...selection, scopes });
  }

  if (full) return <div className="space-y-2">
    <ResourceTree label="参考世界书" storageKey="worldbook-full-reference" nodes={nodes} noneLabel="请选择世界书"
      single={{ selected: selection.wholeBookId ?? "", change: (id) => onChange({ ...selection, wholeBookId: id || undefined }) }} />
    <p className="text-xs text-muted">将发送整本世界书的 {count} 个条目。</p>
  </div>;

  return <div className="space-y-2">
    <p className="text-xs text-muted">选择真实文件夹会动态跟随其条目。选择整本目录中的当前条目只记录这次选中的条目。已选 {count} 条。</p>
    <ResourceTree nodes={nodes} label="搜索参考条目" storageKey={excludedTarget ? "worldbook-precision-reference" : "worldbook-reference"}
      defaultExpanded={initialBookId ? [resourceNodeId("reference-book", initialBookId)] : []}
      channels={[{
        label: "参考", selected: checked, batch: true, eligible: (key) => !folders.has(key),
        aria: (node) => "参考条目 " + node.label,
        describe: (node) => folders.has(node.id) ? "动态引用此文件夹及其下属条目" : "一次性选择当前条目",
        batchState: (node, keys) => {
          if (!folders.has(node.id)) return undefined;
          const chosen = keys.filter((key) => checked.has(key)).length;
          if (!keys.length) return checked.has(node.id);
          return chosen === keys.length || chosen > 0 && "mixed";
        },
        changeBranch: (node, keys, on) => {
          const folder = folders.get(node.id);
          if (!folder) return changeEntries(keys, on);
          const index = indexes.get(folder.bookId)!;
          const scope = selection.scopes[folder.bookId] ?? EMPTY_BOOK_SELECTION;
          onChange({ ...selection, scopes: { ...selection.scopes,
            [folder.bookId]: toggleReferenceFolder(index, scope, folder.id, on),
          } });
        },
        change: changeEntries,
      }]} />
    <button className="btn" disabled={!Object.keys(selection.scopes).length}
      onClick={() => onChange({ ...selection, scopes: {} })}>清空选择</button>
  </div>;
}
