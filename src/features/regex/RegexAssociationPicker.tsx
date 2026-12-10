import type { RegexAssociation, RegexLibrary } from "../../types/regex";
import { regexAssociationKey, type PackagedRegex } from "./characterRegex";
import { regexLabel, RegexOrderList, RegexPicker } from "./RegexPicker";
import { reorderItems } from "./regexData";

export function RegexAssociationPicker({ library, associations, onChange, onCopy, storageKey }: {
  library: RegexLibrary;
  associations: RegexAssociation[];
  onChange(associations: RegexAssociation[]): void;
  onCopy?(ids: string[]): void;
  storageKey?: string;
}) {
  const scriptIds = associations.flatMap((ref) => ref.kind === "script" ? [ref.id] : []);
  const groupIds = new Set(associations.flatMap((ref) => ref.kind === "group" ? [ref.id] : []));
  return (
    <div className="space-y-2">
      <RegexPicker storageKey={storageKey} library={library} ids={scriptIds}
        groupSelection={{
          ids: groupIds, add: (id) => onChange([...associations, { kind: "group", id }]),
          clear: () => onChange([]),
        }}
        onCopy={onCopy}
        onChange={(ids) => {
          const next = new Set(ids);
          const current = new Set(scriptIds);
          onChange([
            ...associations.filter((ref) => ref.kind === "group" || next.has(ref.id)),
            ...ids.filter((id) => !current.has(id)).map((id): RegexAssociation => ({ kind: "script", id })),
          ]);
        }} />
      <RegexAssociationOrder library={library} associations={associations} onChange={onChange} />
    </div>
  );
}

export function RegexAssociationOrder({ library, associations, onChange }: {
  library: RegexLibrary;
  associations: RegexAssociation[];
  onChange?(associations: RegexAssociation[]): void;
}) {
  const entries = new Map(library.entries.map((entry) => [entry.id, entry]));
  const groups = new Map(library.groups.map((group) => [group.id, group]));
  const rows = associations.map((ref) => {
    const key = regexAssociationKey(ref);
    if (ref.kind === "group") {
      const group = groups.get(ref.id);
      return {
        key, name: group?.name || (group ? "未命名正则组" : "正则组已失效"),
        detail: "跟随整组更新" + (group ? " · " + group.scriptIds.filter((id) => entries.has(id)).length + " 条成员" : ""),
      };
    }
    const entry = entries.get(ref.id);
    return {
      key, name: entry ? regexLabel(entry.script.scriptName) : "正则资源已失效",
      detail: (ref.copied ? "独立副本" : "共享这条正则") + (entry?.script.disabled ? " · 禁用" : ""),
    };
  });
  return <RegexOrderList rows={rows} label="关联执行顺序"
    onMove={onChange && ((index, delta) => onChange(reorderItems(associations, index, delta)))}
    onRemove={onChange && ((index) => onChange(associations.filter((_, position) => position !== index)))} />;
}

export function RegexExportOrder({ rows, onEdit }: { rows: PackagedRegex["rows"]; onEdit?(id: string): void }) {
  if (!rows.length) return null;
  return (
    <ol aria-label="最终导出顺序" className="max-h-36 list-decimal space-y-1 overflow-auto pl-5 text-xs">
      {rows.map(({ key, name, original, disabled, resourceId }) => (
        <li key={key} className="break-words">
          {name}{original && "（原内嵌）"}{disabled && "（禁用）"}
          {resourceId && onEdit && <button className="btn ml-2" onClick={() => onEdit(resourceId)}>编辑</button>}
        </li>
      ))}
    </ol>
  );
}
