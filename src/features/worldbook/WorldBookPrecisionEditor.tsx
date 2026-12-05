import { useDeferredValue, useState } from "react";
import {
  buildWorldBookPrecisionContext, DEFAULT_PRECISION_LIMITS, normalizeEntryLimits, type PrecisionReferences,
} from "../../ai/authoringContext";
import { prepareChatRequest } from "../../ai/chat";
import { ContextBudgetDetails } from "../../components/ContextBudgetDetails";
import { LimitInput } from "../../components/LinkInjectionSettings";
import { WorldBookReferencePicker } from "../../components/WorldBookReferencePicker";
import { useWorkspace } from "../../storage/workspaceContext";
import type { WorldBookEntry } from "../../types/worldbook";
import { useAuthoringSources } from "../chat/useAuthoringSources";
import { normalizeWorldBookReferences } from "../chat/worldBookReferences";
import { WorldBookDialog } from "./WorldBookDialog";
import { useWorldBookCtx, type PrecisionEditResult } from "./worldbookContext";

export function WorldBookPrecisionEditor({ entry, close }: { entry: WorldBookEntry; close(): void }) {
  const { activeProfileId, apiProfiles, effortOf, precisionReferences, setPrecisionReferences } = useWorkspace();
  const { activeBook, files, workspace, sources } = useAuthoringSources("worldbook");
  const { modifyEntryContent } = useWorldBookCtx();
  const [instruction, setInstruction] = useState("");
  const deferredInstruction = useDeferredValue(instruction);
  const [referencesOpen, setReferencesOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PrecisionEditResult>();
  if (!activeBook) return null;

  const stored = Object.prototype.hasOwnProperty.call(precisionReferences, activeBook.id)
    ? precisionReferences[activeBook.id] : undefined;
  const config: PrecisionReferences = {
    ...normalizeEntryLimits(stored && { ...stored, mode: stored.mode === "manual" ? "custom" : stored.mode }, DEFAULT_PRECISION_LIMITS),
    ...(stored?.mode === "manual" ? { mode: "manual" as const } : {}),
    selection: normalizeWorldBookReferences(stored?.selection),
  };
  const update = (patch: Partial<PrecisionReferences>) => setPrecisionReferences(activeBook.id, { ...config, ...patch });
  const [profileId, modelId] = (activeProfileId("worldbook") ?? "").split("::");
  const profile = apiProfiles.find(({ id }) => id === profileId);
  const model = modelId || profile?.models[0];
  const blocked = files.blocked || (files.selection?.unresolved.length || workspace?.unresolvedLegacy?.length
    ? "请在聊天工作区处理无法确认的旧文件。"
    : "");
  const makeRequest = (text: string) => profile && model ? {
    profile, model, effort: effortOf("worldbook"),
    ...buildWorldBookPrecisionContext(sources, activeBook, entry, config, text.trim()),
  } : undefined;
  const preview = budgetOpen && !blocked ? makeRequest(deferredInstruction) : undefined;

  const run = async () => {
    if (busy || blocked || !instruction.trim()) return;
    const request = makeRequest(instruction);
    if (!request) {
      setResult({ ok: false, message: "请先在左侧选择模型。" });
      return;
    }
    setBusy(true);
    try {
      const next = await modifyEntryContent(entry.id, request);
      setResult(next);
      if (next.ok) setInstruction("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-accent/30 bg-accent/5 p-2">
      <textarea className="textarea resize-none" rows={2} value={instruction} autoFocus
        aria-label="精准修改要求" placeholder="你希望 AI 如何修改这个条目的正文？"
        onChange={(event) => setInstruction(event.target.value)} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-36 flex-1">
          <span className="label">精准修改参考范围</span>
          <select className="input" value={config.mode}
            onChange={(event) => update({ mode: event.target.value as PrecisionReferences["mode"] })}>
            <option value="full">完整参考本书其他条目</option>
            <option value="custom">自定义数量和长度</option>
            <option value="manual">手动选择参考范围</option>
            <option value="off">不提供额外参考条目</option>
          </select>
        </label>
        {config.mode === "manual" && <button className="btn" onClick={() => setReferencesOpen(true)}>选择参考资料</button>}
      </div>
      {config.mode === "custom" && (
        <div className="grid grid-cols-2 gap-2">
          <LimitInput label="最多参考条目数" value={config.count} onChange={(count) => update({ count })} />
          <LimitInput label="参考正文长度（字符）" value={config.length} onChange={(length) => update({ length })} />
        </div>
      )}
      <p className="text-xs text-muted">当前条目全文会随请求发送，AI 只更新此条目的正文。</p>
      {referencesOpen && config.mode === "manual" &&
        <WorldBookDialog title="精准修改 · 选择世界书参考" close={() => setReferencesOpen(false)}>
          <WorldBookReferencePicker books={sources.books} selection={{ ...config.selection, mode: "manual" }}
            initialBookId={activeBook.id} excludedTarget={{ bookId: activeBook.id, entryId: entry.id }}
            onChange={(selection) => update({ selection })} />
        </WorldBookDialog>}
      <details onToggle={(event) => setBudgetOpen(event.currentTarget.open)} className="space-y-2 text-xs">
        <summary className="cursor-pointer">上下文容量</summary>
        {preview && <ContextBudgetDetails budget={prepareChatRequest(preview).budget} />}
        {!preview && <p className="text-muted">{blocked || "请先在左侧选择模型。"}</p>}
      </details>
      {result && <p role="status" className={`text-xs ${result.ok || result.cancelled ? "text-muted" : "text-danger"}`}>{result.message}</p>}
      {result?.budget && !result.cancelled && (
        <details className="space-y-2 text-xs">
          <summary className="cursor-pointer">上一条精准修改请求</summary>
          <ContextBudgetDetails budget={result.budget} usage={result.usage} />
        </details>
      )}
      <div className="flex justify-end gap-2">
        <button className="btn btn-ghost" onClick={close}>{result?.ok ? "关闭" : "取消"}</button>
        <button className="btn btn-primary" disabled={busy || Boolean(blocked) || !instruction.trim()} onClick={() => void run()}>
          {busy ? "修改中…" : "执行"}
        </button>
      </div>
      {blocked && <p className="text-xs text-danger">{blocked}</p>}
    </div>
  );
}
