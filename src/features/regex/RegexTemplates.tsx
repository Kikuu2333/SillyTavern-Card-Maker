import { useState } from "react";
import type { RegexTestOptions, RegexTextTemplate, RegexWorkbenchState } from "../../types/regex";
import { exportTextFile, importTextFile } from "../../utils/fileio";
import { newTemplate, readTemplateBackup, templateBackup } from "./workbenchData";

export function RegexTemplates({ templates, state, saveTemplates, load, draft, onClose }: {
  templates: RegexTextTemplate[];
  state: RegexWorkbenchState;
  saveTemplates(next: RegexTextTemplate[], restored?: RegexWorkbenchState): void;
  load(template: RegexTextTemplate): void;
  draft?: { input: string; options?: RegexTestOptions };
  onClose(): void;
}) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<RegexTextTemplate | undefined>(() =>
    draft ? newTemplate(draft.input, draft.options) : undefined);
  const [error, setError] = useState("");
  const term = query.trim().toLocaleLowerCase();
  const filtered = templates.filter(({ name, category, description, input }) =>
    [name, category, description, input].some((value) => value.toLocaleLowerCase().includes(term)));
  const patch = (value: Partial<RegexTextTemplate>) => setEditing((current) => current ? { ...current, ...value } : current);
  const store = () => {
    if (!editing?.name.trim()) return;
    const record = { ...editing, name: editing.name.trim(), updatedAt: Date.now() };
    const exists = templates.some(({ id }) => id === record.id);
    saveTemplates(exists ? templates.map((item) => item.id === record.id ? record : item) : [...templates, record]);
    setEditing(undefined);
    if (draft && !exists) {
      load(record);
      onClose();
    }
  };
  const fileAction = (action: () => Promise<unknown>) => {
    setError("");
    void action().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-overlay p-4">
      <section role="dialog" aria-modal="true" aria-label="公共原文模板库"
        className="card max-h-[90vh] w-full max-w-3xl space-y-3 overflow-auto bg-panel p-4 shadow-xl">
        <header className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-sm font-semibold">公共原文模板库</h2>
          <button className="btn" onClick={() => setEditing(newTemplate(""))}>新建模板</button>
          <button className="btn" onClick={() => fileAction(async () => {
            const selected = await importTextFile(["json"]);
            if (!selected) return;
            const backup = readTemplateBackup(selected.text);
            if (!window.confirm("恢复备份将覆盖同一 ID 的模板，备份里的最近工作台配置也将恢复。")) return;
            const incoming = new Set(backup.templates.map(({ id }) => id));
            saveTemplates([...templates.filter(({ id }) => !incoming.has(id)), ...backup.templates], backup.state);
            setEditing(undefined);
          })}>导入 / 恢复</button>
          <button className="btn" onClick={() => fileAction(() => exportTextFile(
            "regex-templates.stcm.json", templateBackup(templates, state), ["json"], true,
          ))}>导出工作台备份</button>
          <button className="btn" onClick={onClose}>关闭模板库</button>
        </header>
        <input className="input" aria-label="搜索原文模板" placeholder="搜索名称、分类或原文" value={query}
          onChange={(event) => setQuery(event.target.value)} />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <ul className="max-h-56 space-y-1 overflow-auto">
          {filtered.map((template) => <li className="flex items-center gap-2 rounded bg-panel-2 p-2" key={template.id}>
            <span className="min-w-0 flex-1 truncate text-sm">{template.name}{template.category && " · " + template.category}</span>
            <button className="btn" onClick={() => { load(template); onClose(); }}>调用</button>
            <button className="btn" onClick={() => setEditing(template)}>编辑</button>
            <button className="btn" onClick={() => setEditing({
              ...template, id: newTemplate("").id, name: template.name + " 副本", createdAt: Date.now(),
            })}>复制</button>
            <button className="btn text-danger" onClick={() => {
              if (!window.confirm("删除模板「" + template.name + "」？")) return;
              saveTemplates(templates.filter(({ id }) => id !== template.id));
              if (editing?.id === template.id) setEditing(undefined);
            }}>删除</button>
          </li>)}
        </ul>
        {editing && <div className="space-y-2 border-t border-border pt-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs">模板名称<input className="input" value={editing.name}
              onChange={(event) => patch({ name: event.target.value })} /></label>
            <label className="text-xs">模板分类<input className="input" value={editing.category}
              onChange={(event) => patch({ category: event.target.value })} /></label>
          </div>
          <label className="block text-xs">模板说明<input className="input" value={editing.description}
            onChange={(event) => patch({ description: event.target.value })} /></label>
          <label className="block text-xs">原始文本<textarea className="textarea font-mono" rows={7} value={editing.input}
            onChange={(event) => patch({ input: event.target.value })} /></label>
          {editing.options && <button className="btn" onClick={() => patch({ options: undefined })}>移除附带的模拟设置</button>}
          <button className="btn btn-primary" disabled={!editing.name.trim()} onClick={store}>保存模板</button>
        </div>}
      </section>
    </div>
  );
}
