import { ResourceTree } from "../../components/ResourceTree";
import { authoringResourceNodes } from "../chat/authoringResourceTree";
import type { RegexLibrary } from "../../types/regex";
import { reorderIds } from "./regexData";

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

export function RegexPicker({ library, ids, onChange, groupSelection, onCopy, storageKey = "regex-picker" }: {
  library: RegexLibrary;
  ids: string[];
  onChange(ids: string[]): void;
  groupSelection?: { ids: ReadonlySet<string>; add(id: string): void; clear(): void };
  onCopy?(ids: string[]): void;
  storageKey?: string;
}) {
  const keyOf = (kind: "script" | "group", id: string) => JSON.stringify([kind, id]);
  const selected = new Set(ids.map((id) => keyOf("script", id)));
  for (const id of groupSelection?.ids ?? []) selected.add(keyOf("group", id));
  const nodes = authoringResourceNodes([
    ...library.entries.map(({ id, script }) => ({ key: keyOf("script", id), label: "正则 · " + regexLabel(script.scriptName), kind: "script" as const })),
    ...(groupSelection ? library.groups.map(({ id, name }) => ({ key: keyOf("group", id), label: "正则组 · " + name, kind: "group" as const })) : []),
  ], library);
  const add = (next: string[]) => onChange([...new Set([...ids, ...next])]);
  const groups = new Map(library.groups.map((group) => [group.id, group]));
  return <div className="space-y-2">
    <ResourceTree label="搜索可选正则" storageKey={storageKey} nodes={nodes} channels={[{
      label: "选择", selected, batch: true,
      eligible: (key) => JSON.parse(key)[0] === "script",
      change: (keys, on) => {
        const incoming = new Set(keys.map((key) => JSON.parse(key)[1] as string));
        if (on) add([...incoming]);
        else onChange(ids.filter((id) => !incoming.has(id)));
      },
    }]} action={(node) => {
      if (!node.key) return;
      const [kind, id] = JSON.parse(node.key) as [string, string];
      const group = groups.get(id);
      if (kind === "group" && group && groupSelection) return <>
        <button type="button" className="btn" disabled={groupSelection.ids.has(id)} onClick={() => groupSelection.add(id)}>动态引用组</button>
        <button type="button" className="btn" disabled={group.scriptIds.every((id) => ids.includes(id))}
          onClick={() => add(group.scriptIds)}>展开并逐条关联</button>
        {onCopy && <button type="button" className="btn" disabled={!group.scriptIds.length}
          onClick={() => onCopy(group.scriptIds)}>创建独立副本并关联</button>}
      </>;
      if (kind === "script" && onCopy) return <button type="button" className="btn" onClick={() => onCopy([id])}>创建独立副本并关联</button>;
    }} />
    <button type="button" className="btn" disabled={!selected.size}
      onClick={() => groupSelection ? groupSelection.clear() : onChange([])}>清空</button>
  </div>;
}
