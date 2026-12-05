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
      <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border border-border p-2">
        {items.map(({ id, name, detail }) => (
          <label key={id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-panel-2">
            <input type="checkbox" checked={selection.has(id)} onChange={(event) => {
              const next = new Set(selection);
              if (event.target.checked) next.add(id);
              else next.delete(id);
              onChange(next);
            }} />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            {detail && <span className="text-xs text-muted">{detail}</span>}
          </label>
        ))}
      </div>
    </section>
  );
}
