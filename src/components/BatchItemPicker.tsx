import { ResourceTree } from "./ResourceTree";
export function BatchItemPicker({ items, selection, onChange, label }: {
  items: { id: string; name: string; detail?: string }[];
  selection: Set<string>;
  onChange: (ids: Set<string>) => void;
  label: string;
}) {
  return (
    <section aria-label={label} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm font-medium">{label} · 已选 {items.filter(({ id }) => selection.has(id)).length} 项</span>
        <button className="btn" disabled={items.every(({ id }) => selection.has(id))}
          onClick={() => onChange(new Set(items.map(({ id }) => id)))}>全选{label}</button>
        <button className="btn" disabled={!selection.size} onClick={() => onChange(new Set())}>清空{label}选择</button>
      </div>
      <ResourceTree label={"搜索" + label} storageKey={"batch:" + label}
        nodes={items.map(({ id, name, detail }) => ({ id, key: id, label: name, search: detail }))}
        channels={[{
          label: "选择", selected: selection,
          change: (keys, on) => onChange(new Set(on ? [...selection, ...keys] : [...selection].filter((key) => !keys.includes(key)))),
        }]}
        action={(node) => node.search && <span className="text-xs text-muted">{node.search}</span>} />

    </section>
  );
}
