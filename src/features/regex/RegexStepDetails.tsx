import { useState } from "react";
import { RegexTextEditor } from "./RegexTextEditor";
import type { WorkbenchStep } from "./workbenchEngine";

export function RegexStepDetails({ step, refer }: { step: WorkbenchStep; refer?(): void }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const { result } = step;
  const count = result?.matches.length ?? 0;
  return <details className="rounded border border-border p-2 text-xs" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer break-all">
      {step.name} · {step.source} · {step.error ?? result?.skipped ?? "已运行，匹配 " + count + " 次"}
    </summary>
    {open && <div className="mt-2 space-y-2">
      {refer && <button className="btn" onClick={refer}>发送本步到 AI 参考</button>}
      <RegexTextEditor label="这条正则收到的文字" value={step.input} rows={3} />
      {result && <>
        {result.unresolvedMacros.length > 0 && <p className="text-muted">缺少测试值的占位符 {result.unresolvedMacros.join("、")}</p>}
        {count > 0 && <ol className="max-h-48 space-y-1 overflow-auto font-mono">
          {result.matches.slice(page * 25, page * 25 + 25).map(({ start, end, text, captures, named }, index) =>
            <li className="break-all rounded bg-panel-2 p-1.5" key={index}>
              <span>匹配到 {JSON.stringify(text)}</span>
              {captures.length > 0 && <span> · 括号捕获 {JSON.stringify(captures)}</span>}
              {Object.keys(named).length > 0 && <span> · 按名称捕获 {JSON.stringify(named)}</span>}
              <span className="text-muted"> · 位置 {start}–{end}</span>
            </li>)}
        </ol>}
        {count > 25 && <div className="flex items-center gap-2">
          <button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
          {page + 1} / {Math.ceil(count / 25)}
          <button className="btn" disabled={(page + 1) * 25 >= count} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
        <RegexTextEditor label="这条正则处理后的文字" value={result.output} rows={4} />
      </>}
    </div>}
  </details>;
}
