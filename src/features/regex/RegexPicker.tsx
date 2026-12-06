import { useDeferredValue, useMemo, useState } from "react";
import type { RegexLibrary } from "../../types/regex";
import { matchesRegexSearch, reorderIds } from "./regexData";

export function regexLabel(name: string) {
  return name.trim() || "未命名正则";
}

export function RegexOrder({ ids, library, onChange }: {
  ids: string[];
  library: RegexLibrary;
  onChange(ids: string[]): void;
}) {
  const byId = new Map(library.entries.map((entry) => [entry.id, entry]));
  const rows = ids.map((id) => {
    const entry = byId.get(id);
    return {
      key: id, name: entry ? regexLabel(entry.script.scriptName) : "资源已移除",
      detail: entry?.script.disabled ? "禁用" : undefined,
    };
  });
  return <RegexOrderList rows={rows} onMove={(index, delta) => onChange(reorderIds(ids, ids[index], delta))}
    onRemove={(index) => onChange(ids.filter((_, position) => position !== index))} />;
}

export function RegexOrderList({ rows, label = "执行顺序", onMove, onRemove }: {
  rows: { key: string; name: string; detail?: string }[];
  label?: string;
  onMove?(index: number, delta: -1 | 1): void;
  onRemove?(index: number): void;
}) {
  if (!rows.length) return <p className="text-xs text-muted">尚未选择正则。</p>;
  return (
    <ol aria-label={label} className="max-h-48 space-y-1 overflow-y-auto">
      {rows.map(({ key, name, detail }, index) => (
        <li key={key} className="flex flex-wrap items-center gap-1 text-xs">
          <span className="min-w-0 flex-1 break-words">{index + 1}. {name}{detail && "（" + detail + "）"}</span>
          {onMove && <>
            <button className="btn" disabled={index === 0} aria-label={"上移 " + name} onClick={() => onMove(index, -1)}>↑</button>
            <button className="btn" disabled={index === rows.length - 1} aria-label={"下移 " + name} onClick={() => onMove(index, 1)}>↓</button>
          </>}
          {onRemove && <button className="btn" aria-label={"移除 " + name} onClick={() => onRemove(index)}>移除</button>}
        </li>
      ))}
    </ol>
  );
}

export function RegexPicker({ library, ids, onChange, groupSelection, onCopy }: {
  library: RegexLibrary;
  ids: string[];
  onChange(ids: string[]): void;
  groupSelection?: { ids: ReadonlySet<string>; add(id: string): void; clear(): void };
  onCopy?(ids: string[]): void;
}) {
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search.trim().toLocaleLowerCase());
  const entries = useMemo(() => library.entries.filter((entry) => matchesRegexSearch(entry, term)), [library.entries, term]);
  const selected = new Set(ids);
  const add = (next: string[]) => onChange([...new Set([...ids, ...next])]);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="搜索可选正则" placeholder="搜索名称、表达式或替换内容" className="input min-w-40 flex-1"
          value={search} onChange={(event) => setSearch(event.target.value)} />
        <button className="btn" disabled={entries.every(({ id }) => selected.has(id))}
          onClick={() => add(entries.map(({ id }) => id))}>全选匹配项</button>
        <button className="btn" disabled={!ids.length && !groupSelection?.ids.size}
          onClick={() => groupSelection ? groupSelection.clear() : onChange([])}>清空</button>
      </div>
      <div className="max-h-40 space-y-1 overflow-y-auto rounded border border-border p-2">
        {entries.length === 0 && <p className="text-xs text-muted">没有匹配的正则。</p>}
        {entries.map(({ id, script }) => (
          <div key={id} className="flex items-center gap-2">
            <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
              <input type="checkbox" checked={selected.has(id)} onChange={(event) =>
                event.target.checked ? add([id]) : onChange(ids.filter((item) => item !== id))} />
              <span className="truncate">{regexLabel(script.scriptName)}</span>
            </label>
            {onCopy && <button className="btn" onClick={() => onCopy([id])}>创建独立副本并关联</button>}
          </div>
        ))}
      </div>
      {groupSelection && library.groups.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">选择正则组</summary>
          <ul className="mt-1 max-h-36 space-y-1 overflow-y-auto">
            {library.groups.map((group) => (
              <li key={group.id} className="flex flex-wrap items-center gap-1 text-xs">
                <span className="min-w-28 flex-1 break-words">{group.name} · {group.scriptIds.length} 条</span>
                <button className="btn" disabled={groupSelection.ids.has(group.id)}
                  onClick={() => groupSelection.add(group.id)}>动态引用组</button>
                <button className="btn" disabled={group.scriptIds.every((id) => selected.has(id))}
                  onClick={() => add(group.scriptIds)}>展开并逐条关联</button>
                {onCopy && <button className="btn" disabled={!group.scriptIds.length}
                  onClick={() => onCopy(group.scriptIds)}>创建独立副本并关联</button>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
