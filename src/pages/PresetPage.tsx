import { useState } from "react";
import { usePresetCtx } from "../features/preset/presetContext";
import { useWorkspace } from "../storage/workspaceContext";
import { presetToJsonText } from "../sillytavern/preset";
import { importTextFile, exportTextFile } from "../utils/fileio";
import LinkPanel from "../components/LinkPanel";
import type { PresetPrompt } from "../types/preset";

export default function PresetPage() {
  const {
    presets,
    activePreset,
    activeId,
    savedAt,
    selectPreset,
    addPreset,
    removeActivePreset,
    update,
    updatePrompt,
    addPrompt,
    removePrompt,
    removePrompts,
    duplicatePrompts,
    movePrompt,
    importFromText,
    modifyPromptContent,
  } = usePresetCtx();
  const { pushSnapshot } = useWorkspace();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [linkOpen, setLinkOpen] = useState(false);
  const [error, setError] = useState("");

  if (!presets) return null;

  if (presets.length === 0 || !activePreset) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4">
        <p className="text-sm text-muted">还没有预设</p>
        <button className="btn btn-primary" onClick={addPreset}>
          + 新建预设
        </button>
      </div>
    );
  }

  const presetLabel = (p: { name: string }, i: number) =>
    p.name.trim() || `未命名预设 ${i + 1}`;

  const handleImport = async () => {
    const hasPrompts = activePreset.prompts.some((x) => !x.marker);
    if (hasPrompts && !window.confirm("导入将替换当前这个预设的内容，是否继续？"))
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
        (activePreset.name.trim() || "preset") + ".json",
        presetToJsonText(activePreset),
      );
      setError("");
    } catch (e) {
      setError(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleRemovePreset = () => {
    const idx = presets.findIndex((p) => p.id === activeId);
    if (
      activePreset.prompts.some((x) => !x.marker) &&
      !window.confirm(
        `确定删除预设「${presetLabel(activePreset, idx)}」吗？此操作不可撤销。`,
      )
    )
      return;
    removeActivePreset();
  };

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const deleteSelected = () => {
    if (!window.confirm(`确定删除选中的 ${selected.size} 个 Prompt 吗？`)) return;
    removePrompts(selected);
    setSelected(new Set());
    setExpandedId(null);
  };

  const copySelected = () => {
    duplicatePrompts(selected);
    setSelected(new Set());
  };

  const realCount = activePreset.prompts.filter((x) => !x.marker).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 flex-nowrap items-center gap-2 overflow-x-auto border-b border-border bg-panel px-4">
        <select
          className="max-w-[200px] truncate rounded-md border border-border bg-panel-2 px-2 py-1.5 text-sm font-medium text-text"
          value={activePreset.id}
          onChange={(e) => {
            selectPreset(e.target.value);
            setSelected(new Set());
            setExpandedId(null);
          }}
          title="切换预设（新建不会删除已有预设）"
        >
          {presets.map((p, i) => (
            <option key={p.id} value={p.id}>
              {presetLabel(p, i)}
            </option>
          ))}
        </select>
        <button className="btn" onClick={addPreset}>
          新建
        </button>
        <span className="rounded bg-panel-2 px-2 py-0.5 text-xs text-muted">
          {realCount} 个 Prompt
        </span>
        <button className="btn btn-ghost" onClick={() => setLinkOpen(true)} title="与角色卡/世界书联动绑定">
          🔗 联动
        </button>
        <button
          className="btn btn-ghost"
          onClick={() =>
            pushSnapshot(
              "preset",
              activePreset.id,
              `「${presetLabel(activePreset, presets.findIndex((p) => p.id === activeId))}」手动存档`,
              { targetId: activePreset.id, preset: activePreset },
              "manual",
            )
          }
          title="手动保存当前内容到存档（每个保留最新一份手动存档）"
        >
          💾 存档
        </button>
        <span className="hidden whitespace-nowrap text-xs text-muted lg:inline">
          {savedAt ? `已自动保存 ${savedAt.toLocaleTimeString("zh-CN", { hour12: false })}` : "修改后自动保存"}
        </span>
        <div className="flex-1" />
        <button className="btn btn-primary" onClick={addPrompt}>
          + 添加 Prompt
        </button>
        <button className="btn" onClick={() => void handleImport()}>
          导入JSON
        </button>
        <button className="btn" onClick={() => void handleExport()}>
          导出JSON
        </button>
        <button className="btn text-danger" onClick={handleRemovePreset} title="删除当前预设">
          删除
        </button>
      </div>

      {error && (
        <div className="border-b border-border bg-danger/10 px-4 py-2 text-xs text-danger">
          {error}
        </div>
      )}

      {selected.size > 0 && (
        <div className="flex items-center gap-2 border-b border-border bg-panel px-4 py-2">
          <button className="btn" onClick={copySelected}>
            复制选中({selected.size})
          </button>
          <button className="btn text-danger" onClick={deleteSelected}>
            删除选中({selected.size})
          </button>
          <button className="btn btn-ghost" onClick={() => setSelected(new Set())}>
            取消
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-3xl space-y-4 pb-8">
          <div className="card grid grid-cols-3 gap-4 p-4">
            <label className="block">
              <span className="label">Temperature</span>
              <input
                className="input"
                type="number"
                step="0.05"
                min="0"
                max="2"
                value={activePreset.temperature ?? ""}
                onChange={(e) =>
                  update({
                    temperature: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </label>
            <label className="block">
              <span className="label">Top P</span>
              <input
                className="input"
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={activePreset.topP ?? ""}
                onChange={(e) =>
                  update({ topP: e.target.value === "" ? null : Number(e.target.value) })
                }
              />
            </label>
            <label className="block">
              <span className="label">Max Tokens</span>
              <input
                className="input"
                type="number"
                min="1"
                value={activePreset.maxTokens ?? ""}
                onChange={(e) =>
                  update({
                    maxTokens: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
              />
            </label>
          </div>

          <div className="space-y-2">
            {activePreset.prompts.map((p, i) => (
              <PromptCard
                key={p.id}
                prompt={p}
                first={i === 0}
                last={i === activePreset.prompts.length - 1}
                selected={selected.has(p.id)}
                onToggleSelect={() => toggleSelect(p.id)}
                expanded={expandedId === p.id}
                onToggle={() => setExpandedId(expandedId === p.id ? null : p.id)}
                onChange={(patch) => updatePrompt(p.id, patch)}
                onMove={(dir) => movePrompt(p.id, dir)}
                onRemove={() => {
                  if (window.confirm(`确定删除 Prompt「${p.name || "未命名"}」吗？`))
                    removePrompt(p.id);
                }}
                onAiModify={modifyPromptContent}
              />
            ))}
          </div>
        </div>
      </div>

      {linkOpen && (
        <LinkPanel
          self={{ kind: "preset", id: activePreset.id }}
          selfLabel={`预设「${presetLabel(activePreset, presets.findIndex((p) => p.id === activeId))}」`}
          onClose={() => setLinkOpen(false)}
        />
      )}
    </div>
  );
}

function PromptCard({
  prompt,
  first,
  last,
  selected,
  onToggleSelect,
  expanded,
  onToggle,
  onChange,
  onMove,
  onRemove,
  onAiModify,
}: {
  prompt: PresetPrompt;
  first: boolean;
  last: boolean;
  selected: boolean;
  onToggleSelect(): void;
  expanded: boolean;
  onToggle(): void;
  onChange(patch: Partial<PresetPrompt>): void;
  onMove(dir: -1 | 1): void;
  onRemove(): void;
  onAiModify(id: string, instruction: string): Promise<{ ok: boolean; message: string }>;
}) {
  const [aiOpen, setAiOpen] = useState(false);
  const [instr, setInstr] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const runAi = async () => {
    if (!instr.trim() || busy) return;
    setBusy(true);
    setMsg(null);
    const res = await onAiModify(prompt.id, instr.trim());
    setBusy(false);
    setMsg({ ok: res.ok, text: res.message });
    if (res.ok) {
      setAiOpen(false);
      setInstr("");
    }
  };

  return (
    <div className={"card " + (selected ? "border-accent/60 " : "") + (prompt.marker ? "opacity-70" : "")}>
      <div className="flex cursor-pointer select-none items-center gap-2 px-4 py-3" onClick={onToggle}>
        {!prompt.marker && (
          <input
            type="checkbox"
            checked={selected}
            onClick={(e) => e.stopPropagation()}
            onChange={onToggleSelect}
            title="选中以批量操作"
          />
        )}
        <span className={"text-xs text-muted transition-transform " + (expanded ? "rotate-90" : "")}>▶</span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {prompt.marker ? `${prompt.name}（系统标记）` : prompt.name || "未命名 Prompt"}
        </span>
        <span className="rounded bg-panel-2 px-1.5 py-0.5 text-xs text-muted">{prompt.role}</span>
        {!prompt.enabled && <span className="rounded bg-danger/15 px-1.5 py-0.5 text-xs text-danger">禁用</span>}
      </div>

      {expanded && !prompt.marker && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="label">名称</span>
              <input
                className="input"
                value={prompt.name}
                onChange={(e) => onChange({ name: e.target.value })}
                placeholder="Main Prompt"
              />
            </label>
            <label className="block">
              <span className="label">Role</span>
              <select
                className="input"
                value={prompt.role}
                onChange={(e) =>
                  onChange({ role: e.target.value as PresetPrompt["role"] })
                }
              >
                <option value="system">system</option>
                <option value="user">user</option>
                <option value="assistant">assistant</option>
              </select>
            </label>
          </div>

          <label className="block">
            <span className="label">内容</span>
            <textarea
              className="textarea"
              rows={8}
              value={prompt.content}
              onChange={(e) => onChange({ content: e.target.value })}
              placeholder="Prompt 内容……"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={prompt.enabled}
                  onChange={(e) => onChange({ enabled: e.target.checked })}
                />
                启用
              </label>
              <button
                className="text-xs text-accent hover:underline"
                onClick={() => {
                  setAiOpen((v) => !v);
                  setMsg(null);
                }}
              >
                AI修改
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button className="btn" disabled={first} onClick={() => onMove(-1)} title="上移">↑</button>
              <button className="btn" disabled={last} onClick={() => onMove(1)} title="下移">↓</button>
              <button className="btn text-danger" onClick={onRemove}>删除</button>
            </div>
          </div>

          {aiOpen && (
            <div className="space-y-2 rounded-md border border-accent/30 bg-accent/5 p-2">
              <textarea
                className="textarea resize-none"
                rows={2}
                value={instr}
                onChange={(e) => setInstr(e.target.value)}
                placeholder="你希望 AI 如何修改这个 Prompt？"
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
                <button className="btn btn-primary" disabled={busy} onClick={() => void runAi()}>
                  {busy ? "修改中…" : "执行"}
                </button>
              </div>
            </div>
          )}
          {msg && (
            <div className={"text-xs " + (msg.ok ? "text-emerald-400" : "text-danger")}>{msg.text}</div>
          )}
        </div>
      )}
    </div>
  );
}
