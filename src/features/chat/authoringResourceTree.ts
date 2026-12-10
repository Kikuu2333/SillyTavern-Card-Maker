import { folderResourceNodes, resourceNodeId, type ResourceNode } from "../../components/resourceTreeData";
import type { RegexLibrary } from "../../types/regex";
import type { WorldBook } from "../../types/worldbook";

const kinds = {
  protocol: "输出协议", book: "世界书", entry: "世界书", script: "正则", group: "正则组",
  card: "角色卡", field: "角色卡", sample: "专属样本", template: "公共原文模板", preset: "预设",
} as const;
type Kind = keyof typeof kinds;
type Item = { kind: Kind; key: string; label: string; category?: string };

export function authoringResourceNodes(items: readonly Item[], library: RegexLibrary, books: readonly WorldBook[] = []) {
  const byKey = new Map(items.map((item) => [item.key, item]));
  const seen = new Set<string>();
  const roots = new Map<string, ResourceNode>();
  const nodes: ResourceNode[] = [];
  const categories = new Set<string>();
  const key = (...parts: string[]) => JSON.stringify(parts);
  const root = (kind: Kind) => {
    const id = resourceNodeId("type", kinds[kind]);
    roots.set(id, { id, label: kinds[kind] });
    return id;
  };
  const leaf = (kind: Kind, id: string, label: string) => {
    if (!byKey.has(id)) return undefined;
    seen.add(id);
    return { key: id, label: label.trim() || "未命名" + kinds[kind], search: byKey.get(id)?.label };
  };
  if (items.some(({ kind }) => kind === "script")) nodes.push(...folderResourceNodes(root("script"), library,
    (item) => leaf("script", key("script", item.id), item.script.scriptName)));
  for (const book of books) {
    const id = key("book", book.id);
    const name = book.name || "未命名世界书";
    const choice = leaf("book", id, name);
    const entries = folderResourceNodes(id, book, (item) =>
      leaf("entry", key("entry", book.id, item.id), item.name || item.keys.join(" / ")));
    if (choice || entries.some((item) => item.key)) {
      nodes.push({ id, parent: root("book"), label: name, ...choice }, ...entries);
    }
  }
  for (const item of items) {
    if (seen.has(item.key)) continue;
    const id = item.key;
    const [, cardId, field] = JSON.parse(id) as string[];
    let parent = item.kind === "field" && byKey.has(key("card", cardId)) ? key("card", cardId) : root(item.kind);
    if (item.kind === "template" && item.category) {
      const category = resourceNodeId(parent, item.category);
      if (!categories.has(category)) {
        categories.add(category);
        nodes.push({ id: category, parent, label: item.category });
      }
      parent = category;
    }
    nodes.push({ id, parent, key: id, label: item.kind === "field" ? field : item.label.replace(/^[^·]+ · /, ""), search: item.label });
    if (item.kind === "group") {
      const group = library.groups.find((group) => key("group", group.id) === id);
      for (const scriptId of group?.scriptIds ?? []) {
        const memberKey = key("script", scriptId);
        const member = byKey.get(memberKey);
        if (member) nodes.push({ id: resourceNodeId(id, scriptId), parent: id, key: memberKey,
          label: member.label.replace(/^[^·]+ · /, ""), search: member.label });
      }
    }
  }
  return [...roots.values(), ...nodes];
}
