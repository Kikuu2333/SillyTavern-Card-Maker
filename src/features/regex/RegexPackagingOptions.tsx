import type { CharacterCard } from "../../types/character";
import type { RegexLibrary } from "../../types/regex";
import { getEmbeddedRegex, packageCharacterRegex, type RegexPackagingSelection } from "./characterRegex";
import { RegexOrder, RegexPicker } from "./RegexPicker";

export function RegexPackagingOptions({ card, library, value, onChange }: {
  card: CharacterCard;
  library: RegexLibrary;
  value: RegexPackagingSelection;
  onChange(value: RegexPackagingSelection): void;
}) {
  const { rows } = packageCharacterRegex(card, library, value);
  const originalCount = getEmbeddedRegex(card).length;
  const selectable = value.mode === "associated" || value.mode === "merge" || value.mode === "replace";
  return (
    <section className="space-y-2 rounded-md border border-border p-3" aria-label="封装正则">
      <label>
        <span className="label">封装正则</span>
        <select className="input" aria-label="封装正则" value={value.mode} onChange={(event) =>
          onChange({ ...value, mode: event.target.value as RegexPackagingSelection["mode"] })}>
          <option value="associated">按本卡关联（优先编辑版）</option>
          <option value="keep">保留原内嵌数据</option>
          <option value="merge">合并原内嵌数据与所选正则</option>
          <option value="replace">仅封装所选正则</option>
          <option value="omit">导出不含正则</option>
        </select>
      </label>
      {card.regexIds?.length ? (
        <button className="btn" onClick={() => onChange({ mode: "associated", ids: [...(card.regexIds ?? [])] })}>
          选择本卡关联正则
        </button>
      ) : null}
      {selectable && <>
        <RegexPicker library={library} ids={value.ids} onChange={(ids) => onChange({ ...value, ids })} />
        <RegexOrder library={library} ids={value.ids} onChange={(ids) => onChange({ ...value, ids })} />
      </>}
      <p className="text-xs text-muted" aria-live="polite">原内嵌 {originalCount} 条 · 实际导出 {rows.length} 条</p>
      {rows.length > 0 && (
        <ol aria-label="最终导出顺序" className="max-h-28 list-decimal space-y-1 overflow-y-auto pl-5 text-xs">
          {rows.map((row) => <li key={row.key} className="break-words">{row.name}
            {row.original && "（原内嵌）"}{row.disabled && "（禁用）"}</li>)}
        </ol>
      )}
    </section>
  );
}
