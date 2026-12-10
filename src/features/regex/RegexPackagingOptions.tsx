import type { CharacterCard } from "../../types/character";
import type { RegexLibrary } from "../../types/regex";
import { cardRegexAssociations, getEmbeddedRegex, packageCharacterRegex, type RegexPackagingSelection, type PackagedRegex } from "./characterRegex";
import { RegexAssociationPicker, RegexExportOrder } from "./RegexAssociationPicker";

export function RegexPackagingOptions({ card, library, value, onChange }: {
  card: CharacterCard;
  library: RegexLibrary;
  value: RegexPackagingSelection;
  onChange(value: RegexPackagingSelection): void;
}) {
  return <EmbeddedRegexPackagingOptions label="本卡" library={library} value={value} onChange={onChange}
    rows={packageCharacterRegex(card, library, value).rows} originalCount={getEmbeddedRegex(card).length}
    defaults={cardRegexAssociations(card)} />;
}

export function EmbeddedRegexPackagingOptions({ label, library, value, onChange, rows, originalCount, defaults }: {
  label: string;
  library: RegexLibrary;
  value: RegexPackagingSelection;
  onChange(value: RegexPackagingSelection): void;
  rows: PackagedRegex["rows"];
  originalCount: number;
  defaults?: RegexPackagingSelection["associations"];
}) {
  const selectable = value.mode === "associated" || value.mode === "merge" || value.mode === "replace";
  return (
    <section className="space-y-2 rounded-md border border-border p-3" aria-label="封装正则">
      <label>
        <span className="label">这次导出要带哪些正则</span>
        <select className="input" aria-label="封装正则" value={value.mode} onChange={(event) =>
          onChange({ ...value, mode: event.target.value as RegexPackagingSelection["mode"] })}>
          <option value="associated">按{label}关联（优先编辑版）</option>
          <option value="keep">保留原内嵌数据</option>
          <option value="merge">合并原内嵌数据与所选正则</option>
          <option value="replace">仅封装所选正则</option>
          <option value="omit">导出不含正则</option>
        </select>
      </label>
      <p className="text-xs text-muted">默认按{label}的正则关联导出。在这里调整只影响这次文件，请核对下方的实际数量和顺序。</p>
      {defaults?.length ? (
        <button className="btn" onClick={() => onChange({ mode: "associated", associations: defaults })}>
          选择{label}关联正则
        </button>
      ) : null}
      {selectable && <RegexAssociationPicker storageKey={"packaging:" + label} library={library} associations={value.associations}
        onChange={(associations) => onChange({ ...value, associations })} />}
      <p className="text-xs text-muted" aria-live="polite">原内嵌 {originalCount} 条 · 实际导出 {rows.length} 条</p>
      <RegexExportOrder rows={rows} />
    </section>
  );
}
