import { useState } from "react";
import { useWorldBookCtx } from "../features/worldbook/worldbookContext";
import { useWorkspace } from "../storage/workspaceContext";
import { worldBookToJsonText } from "../sillytavern/worldbook";
import { importTextFile, exportTextFile } from "../utils/fileio";
import LinkPanel from "../components/LinkPanel";
import type { WorldBookEntry } from "../types/worldbook";

export default function WorldBookPage() {
  const {
    books,
    activeBook,
    activeId,
    savedAt,
    selectBook,
    addBook,
    removeActiveBook,
    updateBook,
    updateEntry,
    addEntry,
    duplicateEntry,
    removeEntry,
    removeEntries,
    duplicateEntries,
    importFromText,
    modifyEntryContent,
  } = useWorldBookCtx();
  const { pushSnapshot } = useWorkspace();
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [linkOpen, setLinkOpen] = useState(false);
  const [error, setError] = useState("");

  if (!books) return null;

  if (books.length === 0 || !activeBook) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <p className="text-sm text-muted">还没有世界书</p>
        <button className="btn btn-primary" onClick={addBook}>
          + 新建世界书
        </button>
      </div>
    );
  }

  const bookLabel = (b: { name: string }, i: number) =>
    b.name.trim() || `未命名世界书 ${i + 1}`;

  const q = search.trim().toLowerCase();
  const visible = q
    ? activeBook.entries.filter(
        (e) =>
          e.name.toLowerCase().includes(q) ||
          e.keys.some((k) => k.toLowerCase().includes(q)) ||
          e.content.toLowerCase().includes(q),
      )
    : activeBook.entries;

  const handleImport = async () => {
    if (
      activeBook.entries.length > 0 &&
      !window.confirm("导入将替换当前这本世界书的内容，是否继续？")
    )
      return;
    try {
      const file = await importTextFile(["json"]);
      if (!file) return;
      importFromText(file.text);
      setError("");
    } catch (e) {
      setError(`导入失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleExport = async () => {
    try {
      await exportTextFile(
        (activeBook.name.trim() || "worldbook") + ".json",
        worldBookToJsonText(activeBook),
      );
      setError("");
    } catch (e) {
      setError(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleRemoveBook = () => {
    const idx = books.findIndex((b) => b.id === activeId);
    if (
      activeBook.entries.length > 0 &&
      !window.confirm(
        `确定删除世界书「${bookLabel(activeBook, idx)}」吗？此操作不可撤销。`,
      )
    )
      return;
    removeActiveBook();
  };

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const deleteSelected = () => {
    if (
      !window.confirm(
        `确定删除选中的 ${selected.size} 个条目吗？此操作不可撤销。`,
      )
    )
      return;
    removeEntries(selected);
    setSelected(new Set());
  };

  const copySelected = () => {
    duplicateEntries(selected);
    setSelected(new Set());
  };

  const allVisibleSelected =
    visible.length > 0 && visible.every((e) => selected.has(e.id));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 flex-nowrap items-center gap-2 overflow-x-auto border-b border-border bg-panel px-4">
        <select
          className="max-w-[200px] truncate rounded-md border border-border bg-panel-2 px-2 py-1.5 text-sm font-medium text-text"
          value={activeBook.id}
          onChange={(e) => {
            selectBook(e.target.value);
            setSelected(new Set());
            setExpandedId(null);
          }}
          title="切换世界书（新建不会删除已有世界书）"
        >
          {books.map((b, i) => (
            <option key={b.id} value={b.id}>
              {bookLabel(b, i)}（{b.entries.length} 条）
            </option>
          ))}
        </select>
        <button className="btn" onClick={addBook}>
          新建书
        </button>
        <button className="btn btn-ghost" onClick={() => setLinkOpen(true)} title="与角色卡/预设联动绑定">
          🔗 联动
        </button>
        <button
          className="btn btn-ghost"
          onClick={() =>
            pushSnapshot(
              "worldbook",
              activeBook.id,
              `「${bookLabel(activeBook, books.findIndex((b) => b.id === activeId))}」手动存档`,
              { targetId: activeBook.id, book: activeBook },
              "manual",
            )
          }
          title="手动保存当前内容到存档（每本保留最新一份手动存档）"
        >
          💾 存档
        </button>
        <span className="hidden whitespace-nowrap text-xs text-muted lg:inline">
          {savedAt ? `已自动保存 ${savedAt.toLocaleTimeString("zh-CN", { hour12: false })}` : "修改后自动保存"}
        </span>
        <div className="flex-1" />
        <button className="btn btn-primary" onClick={addEntry}>
          + 添加条目
        </button>
        <button className="btn" onClick={() => void handleImport()}>
          导入JSON
        </button>
        <button className="btn" onClick={() => void handleExport()}>
          导出JSON
        </button>
        <button className="btn text-danger" onClick={handleRemoveBook} title="删除当前世界书">
          删除书
        </button>
      </div>

      {error && (
        <div className="border-b border-border bg-danger/10 px-4 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      <div className="flex items-center gap-2 border-b border-border bg-panel px-4 py-2">
        <input
          className="input max-w-[200px] shrink-0"
          value={activeBook.name}
          onChange={(e) => updateBook({ name: e.target.value })}
          placeholder="当前世界书名称"
          title="当前世界书名称"
        />
        <input
          className="input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜索条目名称 / 关键词 / 内容…"
        />
        {selected.size > 0 && (
          <>
            <button className="btn shrink-0" onClick={copySelected}>
              复制选中({selected.size})
            </button>
            <button className="btn shrink-0 text-danger" onClick={deleteSelected}>
              删除选中({selected.size})
            </button>
            <button
              className="btn btn-ghost shrink-0"
              onClick={() => setSelected(new Set())}
            >
              取消
            </button>
          </>
        )}
        {selected.size === 0 && activeBook.entries.length > 0 && (
          <button
            className="btn btn-ghost shrink-0"
            onClick={() => setSelected(new Set(visible.map((e) => e.id)))}
            title="全选（当前过滤视图）"
          >
            全选
          </button>
        )}
        {selected.size > 0 && !allVisibleSelected && (
          <button
            className="btn btn-ghost shrink-0"
            onClick={() => setSelected(new Set(visible.map((e) => e.id)))}
            title="全选（当前过滤视图）"
          >
            全选
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {activeBook.entries.length === 0 ? (
          <div className="pt-16 text-center text-sm text-muted">
            这本世界书还没有条目。可以点上方「+ 添加条目」手工创建，
            <br />
            或在左侧和 AI 讨论世界观后点「正式生成」。
          </div>
        ) : visible.length === 0 ? (
          <div className="pt-16 text-center text-sm text-muted">
            没有匹配「{search}」的条目。
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-2 pb-8">
            {visible.map((e) => (
              <EntryCard
                key={e.id}
                entry={e}
                selected={selected.has(e.id)}
                onToggleSelect={() => toggleSelect(e.id)}
                expanded={expandedId === e.id}
                onToggle={() => setExpandedId(expandedId === e.id ? null : e.id)}
                onChange={(patch) => updateEntry(e.id, patch)}
                onDuplicate={() => duplicateEntry(e.id)}
                onRemove={() => {
                  if (window.confirm(`确定删除条目「${e.name || e.keys.join("/") || "未命名"}」吗？`))
                    removeEntry(e.id);
                }}
                onAiModify={modifyEntryContent}
              />
            ))}
          </div>
        )}
      </div>

      {linkOpen && (
        <LinkPanel
          self={{ kind: "worldbook", id: activeBook.id }}
          selfLabel={`世界书「${bookLabel(activeBook, books.findIndex((b) => b.id === activeId))}」`}
          onClose={() => setLinkOpen(false)}
        />
      )}
    </div>
  );
}

function EntryCard({
  entry,
  selected,
  onToggleSelect,
  expanded,
  onToggle,
  onChange,
  onDuplicate,
  onRemove,
  onAiModify,
}: {
  entry: WorldBookEntry;
  selected: boolean;
  onToggleSelect(): void;
  expanded: boolean;
  onToggle(): void;
  onChange(patch: Partial<WorldBookEntry>): void;
  onDuplicate(): void;
  onRemove(): void;
  onAiModify(entryId: string, instruction: string): Promise<{ ok: boolean; message: string }>;
}) {
  const [aiOpen, setAiOpen] = useState(false);
  const [instr, setInstr] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const runAi = async () => {
    if (!instr.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    const res = await onAiModify(entry.id, instr.trim());
    setBusy(false);
    setMsg({ ok: res.ok, text: res.message });
    if (res.ok) {
      setAiOpen(false);
      setInstr("");
    }
  };

  const title = entry.name || entry.keys.join(" / ") || "未命名条目";

  return (
    <div className={"card " + (selected ? "border-accent/60" : "")}>
      <div className="flex cursor-pointer select-none items-center gap-2 px-4 py-3" onClick={onToggle}>
        <input
          type="checkbox"
          checked={selected}
          onClick={(e) => e.stopPropagation()}
          onChange={onToggleSelect}
          title="选中以批量操作"
        />
        <span className={"text-xs text-muted transition-transform " + (expanded ? "rotate-90" : "")}>▶</span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
        {entry.keys.slice(0, 3).map((k) => (
          <span key={k} className="hidden rounded bg-panel-2 px-1.5 py-0.5 text-xs text-muted sm:inline">
            {k}
          </span>
        ))}
        {!entry.enabled && (
          <span className="rounded bg-danger/15 px-1.5 py-0.5 text-xs text-danger">已禁用</span>
        )}
        {entry.constant && (
          <span className="rounded bg-accent/15 px-1.5 py-0.5 text-xs text-accent">常驻</span>
        )}
        <span className="text-xs text-muted">#{entry.order}</span>
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="label">条目名称</span>
              <input
                className="input"
                value={entry.name}
                onChange={(ev) => onChange({ name: ev.target.value })}
                placeholder="例如：神乐集团"
              />
            </label>
            <label className="block">
              <span className="label">关键词 Keys（逗号分隔）</span>
              <input
                className="input"
                value={entry.keys.join(", ")}
                onChange={(ev) =>
                  onChange({ keys: ev.target.value.split(/[,，]/).map((k) => k.trim()) })
                }
                placeholder="神乐集团, 神乐"
              />
            </label>
          </div>

          <label className="block">
            <span className="label">内容 Content</span>
            <textarea
              className="textarea"
              rows={7}
              value={entry.content}
              onChange={(ev) => onChange({ content: ev.target.value })}
              placeholder="条目内容……"
            />
          </label>

          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={entry.enabled}
                onChange={(ev) => onChange({ enabled: ev.target.checked })}
              />
              启用
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={entry.constant}
                onChange={(ev) => onChange({ constant: ev.target.checked })}
              />
              Constant（常驻）
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              顺序
              <input
                className="input w-20"
                type="number"
                value={entry.order}
                onChange={(ev) => onChange({ order: Number(ev.target.value) || 0 })}
              />
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              位置
              <select
                className="input w-32"
                value={entry.position}
                onChange={(ev) =>
                  onChange({ position: ev.target.value as "before" | "after" })
                }
              >
                <option value="before">角色定义前</option>
                <option value="after">角色定义后</option>
              </select>
            </label>
          </div>

          <div className="flex items-center justify-between border-t border-border pt-3">
            <button
              className="text-xs text-accent hover:underline"
              onClick={() => {
                setAiOpen((v) => !v);
                setMsg(null);
              }}
            >
              AI修改内容
            </button>
            <div className="flex gap-2">
              <button className="btn" onClick={onDuplicate}>
                复制
              </button>
              <button className="btn text-danger" onClick={onRemove}>
                删除
              </button>
            </div>
          </div>

          {aiOpen && (
            <div className="space-y-2 rounded-md border border-accent/30 bg-accent/5 p-2">
              <textarea
                className="textarea resize-none"
                rows={2}
                value={instr}
                onChange={(ev) => setInstr(ev.target.value)}
                placeholder="你希望 AI 如何修改这个条目？例如：更像垄断型巨型企业"
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setAiOpen(false);
                    setInstr("");
                    setMsg(null);
                  }}
                >
                  取消
                </button>
                <button
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void runAi()}
                >
                  {busy ? "修改中…" : "执行"}
                </button>
              </div>
            </div>
          )}
          {msg && (
            <div className={"text-xs " + (msg.ok ? "text-emerald-400" : "text-danger")}>
              {msg.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
