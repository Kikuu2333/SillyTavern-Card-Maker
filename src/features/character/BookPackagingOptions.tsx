import { useState } from "react";
import type { CharacterCard } from "../../types/character";
import type { WorldBook } from "../../types/worldbook";
import { getEmbeddedBook, type EmbeddedBookMode } from "../../sillytavern/characterBook";
import { findEditableCharacterBook, type BookPackagingSelection } from "./embeddedWorldBook";

export function BookPackagingOptions({ card, books, linkedIds, value, onChange }: {
  card: CharacterCard;
  books: readonly WorldBook[];
  linkedIds: ReadonlySet<string>;
  value: BookPackagingSelection;
  onChange(value: BookPackagingSelection): void;
}) {
  const [query, setQuery] = useState("");
  const original = getEmbeddedBook(card.extra.character_book);
  const editable = findEditableCharacterBook(card, books);
  const candidates = books.filter((book) => book.id !== editable?.id || value.mode === "replace");
  const shown = candidates.filter((book) => (book.name.trim() || "未命名世界书").toLowerCase().includes(query.trim().toLowerCase()));
  const linked = candidates.filter((book) => linkedIds.has(book.id));
  const select = (ids: string[]) => {
    const mode = original && value.mode === "keep" && ids.length ? "merge" : value.mode;
    onChange({ mode, ids: new Set([...value.ids, ...ids]) });
  };

  return (
    <section className="space-y-2">
      {original && (
        <label className="block">
          <span className="label">原内嵌世界书（{original.entries.length} 条）</span>
          <select className="input" value={value.mode} onChange={(event) =>
            onChange({ ...value, mode: event.target.value as EmbeddedBookMode })}>
            {editable && <option value="edited">使用关联编辑版（{editable.entries.length} 条）及所选世界书</option>}
            <option value="keep">只保留原内嵌世界书</option>
            <option value="merge">合并原内嵌书和所选世界书</option>
            <option value="replace">用所选世界书替换</option>
          </select>
        </label>
      )}
      <h3 className="text-sm font-semibold">选择要写入角色卡的世界书</h3>
      <p className="text-xs text-muted">若想把 AI 创作参考里的世界书也写入卡文件，可以点「选择已联动」后核对清单。</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-32 flex-1" value={query} onChange={(event) => setQuery(event.target.value)}
          aria-label="搜索世界书" placeholder="搜索书名" />
        <button className="btn" disabled={!linked.length} onClick={() => select(linked.map(({ id }) => id))}>选择已联动</button>
        <button className="btn" disabled={!shown.length} onClick={() => select(shown.map(({ id }) => id))}>
          {query.trim() ? "全选搜索结果" : "全选"}
        </button>
        <button className="btn" disabled={!value.ids.size} onClick={() => onChange({ ...value, ids: new Set() })}>清空选择</button>
      </div>
      <div className="max-h-36 space-y-1 overflow-auto rounded-md border border-border p-2">
        {shown.map((book) => (
          <label key={book.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-panel-2">
            <input type="checkbox" checked={value.ids.has(book.id)} onChange={(event) => {
              if (event.target.checked) select([book.id]);
              else onChange({ ...value, ids: new Set([...value.ids].filter((id) => id !== book.id)) });
            }} />
            <span className="min-w-0 flex-1 truncate">{book.name || "未命名世界书"}</span>
            {linkedIds.has(book.id) && <span className="text-xs text-accent">已联动</span>}
            <span className="text-xs text-muted">{book.entries.length} 条</span>
          </label>
        ))}
        {!shown.length && <p className="px-2 py-1 text-xs text-muted">
          {query.trim() ? "没有匹配的世界书" : "没有其他可选世界书"}
        </p>}
      </div>
      {original && value.ids.size > 0 && value.mode === "keep" &&
        <p className="text-xs text-muted">当前只导出原内嵌书。可切换封装方式以加入所选条目。</p>}
    </section>
  );
}
