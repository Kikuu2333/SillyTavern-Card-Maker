import type { RegexLibrary } from "../../types/regex";
import { defaultRegexPackaging, packageCharacterRegex, type RegexPackagingSelection } from "../regex/characterRegex";
import { RegexPackagingOptions } from "../regex/RegexPackagingOptions";
import { useState } from "react";
import { BatchExportDialog } from "../../components/BatchExportDialog";
import { BatchItemPicker } from "../../components/BatchItemPicker";
import { characterV2LossFields, type CharacterCardVersion } from "../../sillytavern/character";
import type { CharacterExportFormat } from "../../sillytavern/characterExport";
import type { Link } from "../../storage/workspace";
import type { CharacterCard } from "../../types/character";
import type { WorldBook } from "../../types/worldbook";
import { BookPackagingOptions } from "./BookPackagingOptions";
import { characterBatchFiles } from "./characterBatchFiles";
import { defaultBookPackaging, findEditableCharacterBook, linkedBookIds, linkedBookPackaging, type BookPackagingSelection } from "./embeddedWorldBook";

export function CharacterBatchExport({ cards, books, links, activeId, regexLibrary, onClose }: {
  cards: CharacterCard[];
  books: WorldBook[];
  links: Link[];
  activeId: string;
  regexLibrary: RegexLibrary;
  onClose(): void;
}) {
  const [selection, setSelection] = useState(() => new Set([activeId]));
  const [containers, setContainers] = useState<"json" | "png" | "both">("json");
  const [jsonVersion, setJsonVersion] = useState<CharacterCardVersion>("v2");
  const [pngVersion, setPngVersion] = useState<CharacterCardVersion | "dual">("v2");
  const [adjusted, setAdjusted] = useState(() => new Map<string, BookPackagingSelection>());

  const [regexAdjusted, setRegexAdjusted] = useState(() => new Map<string, RegexPackagingSelection>());

  const formats: CharacterExportFormat[] = [];
  if (containers !== "png") formats.push({ container: "json", version: jsonVersion });
  if (containers !== "json") formats.push({ container: "png", version: pngVersion });
  const chosen = cards.filter(({ id }) => selection.has(id)).map((card) => {
    const linked = linkedBookIds(links, card.id);
    return {
      card, linked, packaging: adjusted.get(card.id) ?? defaultBookPackaging(card, books),
      regex: regexAdjusted.get(card.id) ?? defaultRegexPackaging(card),
    };
  });
  const hasV2Loss = formats.some(({ version }) => version !== "v3") &&
    chosen.some(({ card }) => characterV2LossFields(card).length > 0);
  const invalid = chosen.some(({ packaging }) => packaging.mode === "replace" &&
    !books.some(({ id }) => packaging.ids.has(id)));
  const items = cards.map((card, index) => ({
    id: card.id, name: card.name.trim() || `未命名角色 ${index + 1}`,
    detail: card.coverId ? "有导入封面" : undefined,
  }));
  const labels = new Map(items.map(({ id, name }) => [id, name]));
  const anyLinked = chosen.some(({ linked }) => books.some(({ id }) => linked.has(id)));

  return (
    <BatchExportDialog title="批量导出角色卡" count={chosen.length * formats.length} onClose={onClose}
      blocked={invalid}
      makeFiles={() => chosen.flatMap(({ card, packaging, regex }) =>
        characterBatchFiles(card, books, packaging, formats, packageCharacterRegex(card, regexLibrary, regex)))}>
      <BatchItemPicker items={items} selection={selection} onChange={setSelection} label="角色卡" />
      <div className="flex flex-wrap gap-3">
        <label className="min-w-36 flex-1">
          <span className="label">文件类型</span>
          <select className="input" value={containers} onChange={(event) => setContainers(event.target.value as typeof containers)}>
            <option value="json">JSON</option>
            <option value="png">PNG</option>
            <option value="both">JSON 和 PNG</option>
          </select>
        </label>
        {containers !== "png" && <label className="min-w-36 flex-1">
          <span className="label">JSON 版本</span>
          <select className="input" value={jsonVersion} onChange={(event) => setJsonVersion(event.target.value as CharacterCardVersion)}>
            <option value="v2">Character Card V2</option>
            <option value="v3">Character Card V3</option>
          </select>
        </label>}
        {containers !== "json" && <label className="min-w-36 flex-1">
          <span className="label">PNG 版本</span>
          <select className="input" value={pngVersion} onChange={(event) => setPngVersion(event.target.value as typeof pngVersion)}>
            <option value="v2">Character Card V2</option>
            <option value="v3">Character Card V3</option>
            <option value="dual">V2/V3 双数据块</option>
          </select>
        </label>}
      </div>
      {chosen.length > 0 && <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">逐卡确认封装世界书及正则</h3>
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={!anyLinked} onClick={() => setAdjusted((previous) => {
              const next = new Map(previous);
              for (const { card, linked } of chosen) next.set(card.id, linkedBookPackaging(card, books, linked));
              return next;
            })}>按联动选择世界书</button>
            <button className="btn" disabled={!regexAdjusted.size}
              onClick={() => setRegexAdjusted(new Map())}>按各卡关联选择正则</button>
          </div>
        </div>
        {chosen.map(({ card, linked, packaging, regex }) => {
          const editable = findEditableCharacterBook(card, books);
          const names = books.filter(({ id }) => packaging.ids.has(id) &&
            (packaging.mode === "replace" || id !== editable?.id)).map(({ name }) => name || "未命名世界书");
          const regexCount = packageCharacterRegex(card, regexLibrary, regex).rows.length;
          const activeNames = packaging.mode === "keep" ? [] : names;
          return (
            <details key={card.id} className="rounded-md border border-border px-3 py-2">
              <summary className="cursor-pointer text-sm">
                {labels.get(card.id)}
                <span className="ml-2 text-xs text-muted">
                  {packaging.mode === "edited" && editable && "关联编辑版 · "}{activeNames.length} 本另选书 · {regexCount} 条正则
                </span>
              </summary>
              {activeNames.length > 0 && <p className="mt-2 text-xs text-muted">另选 {activeNames.join("、")}</p>}
              <div className="mt-2">
                <BookPackagingOptions card={card} books={books} linkedIds={linked} value={packaging}
                  onChange={(value) => setAdjusted((previous) => new Map(previous).set(card.id, value))} />
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs">调整本卡正则</summary>
                  <RegexPackagingOptions card={card} library={regexLibrary} value={regex}
                    onChange={(value) => setRegexAdjusted((previous) => new Map(previous).set(card.id, value))} />
                </details>
              </div>
            </details>
          );
        })}
      </section>}
      {containers !== "json" && <p className="text-xs text-muted">PNG 优先使用导入封面，缺失时生成文字封面。</p>}
      {hasV2Loss && <p className="text-xs text-muted">V2 客户端可能无法使用保存在扩展中的 V3 专有字段。</p>}
      {invalid && <p role="alert" className="text-xs text-danger">使用替换模式的角色卡需至少选择一本世界书。</p>}
    </BatchExportDialog>
  );
}
