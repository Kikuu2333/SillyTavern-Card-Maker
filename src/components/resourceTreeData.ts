import { indexWorldBook, type FolderEntry } from "../features/worldbook/folders";
import type { FolderId, WorldBookFolder } from "../types/worldbook";

export interface ResourceNode {
  id: string;
  parent?: string;
  label: string;
  key?: string;
  search?: string;
}

export const resourceNodeId = (...parts: string[]) => JSON.stringify(parts);

export function folderResourceNodes<Entry extends FolderEntry>(
  root: string, collection: { folders: WorldBookFolder[]; entries: Entry[] },
  leaf: (entry: Entry) => Pick<ResourceNode, "key" | "label" | "search"> | undefined,
): ResourceNode[] {
  const index = indexWorldBook(collection);
  const folderKey = (id: string) => resourceNodeId(root, "folder", id);
  const entries = (folderId: FolderId, parent: string) => index.displayEntries(folderId).flatMap((entry) => {
    const item = leaf(entry);
    return item ? [{ ...item, id: resourceNodeId(root, "entry", entry.id), parent }] : [];
  });
  const result: ResourceNode[] = [];
  for (const { folder } of index.walk(null)) {
    const id = folderKey(folder.id);
    result.push({ id, parent: folder.parentId === null ? root : folderKey(folder.parentId), label: folder.name },
      ...entries(folder.id, id));
  }
  const unfiled = resourceNodeId(root, "unfiled");
  const main = entries(null, collection.folders.length ? unfiled : root);
  if (main.length && collection.folders.length) result.push({ id: unfiled, parent: root, label: "未分类" });
  return [...result, ...main];
}

export function selectableFolderNodes(index: ReturnType<typeof indexWorldBook>, excluded?: string): ResourceNode[] {
  return Array.from(index.walk(null, (id) => id !== excluded), ({ folder }) => folder)
    .filter(({ id }) => id !== excluded)
    .map(({ id, name, parentId }) => ({ id, label: name, key: id, parent: parentId ?? undefined }));
}

export function indexResourceTree(nodes: readonly ResourceNode[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map<string | undefined, ResourceNode[]>();
  for (const node of nodes) {
    const parent = node.parent && byId.has(node.parent) ? node.parent : undefined;
    const siblings = children.get(parent);
    if (siblings) siblings.push(node);
    else children.set(parent, [node]);
  }
  const rows: { node: ResourceNode; depth: number; path: string; branch: boolean }[] = [];
  const pending = (children.get(undefined) ?? []).map((node) => ({ node, depth: 0, prefix: "" })).reverse();
  while (pending.length) {
    const { node, depth, prefix } = pending.pop()!;
    const path = prefix ? prefix + " / " + node.label : node.label;
    const nested = children.get(node.id) ?? [];
    rows.push({ node, depth, path, branch: nested.length > 0 });
    for (let index = nested.length - 1; index >= 0; index--) {
      pending.push({ node: nested[index], depth: depth + 1, prefix: path });
    }
  }
  return { byId, children, rows };
}

export function treeDescendantKeys(tree: ReturnType<typeof indexResourceTree>, id: string) {
  const keys = new Set<string>();
  const pending = [...tree.children.get(id) ?? []].reverse();
  while (pending.length) {
    const node = pending.pop()!;
    if (node.key) keys.add(node.key);
    const nested = tree.children.get(node.id) ?? [];
    for (let index = nested.length - 1; index >= 0; index--) pending.push(nested[index]);
  }
  return [...keys];
}
