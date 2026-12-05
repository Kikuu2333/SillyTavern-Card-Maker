import { useState } from "react";
import type { WorldBookPlan } from "./aiOperations";
import { WorldBookDialog } from "./WorldBookDialog";
import type { WorldBookReview } from "./worldbookContext";

export function WorldBookReviewDialog({ review, confirm, close }: {
  review: WorldBookReview;
  confirm(acknowledged: boolean): void;
  close(): void;
}) {
  const [approved, setApproved] = useState<WorldBookPlan>();
  const { plan, applied, notice } = review;
  const destructive = plan.rows.filter((row) => row.status === "valid" && row.destructive).length;
  const status = applied ? plan.failed ? "部分成功" : "应用成功"
    : plan.valid && plan.failed ? "部分操作可应用" : plan.valid ? "待确认"
      : plan.failed ? "全部操作失败" : "无需改动";
  const labels = { valid: applied ? "已应用" : "可应用", failed: "失败", unchanged: "无变化" };
  return (
    <WorldBookDialog title={`AI 操作计划 · ${plan.before.name || "未命名世界书"}`} close={close} wide>
      <div className="space-y-3 text-sm">
        <p role="status" className="font-medium">{status} · {applied ? "已应用" : "可应用"} {plan.valid} 项 · 失败 {plan.failed} 项 · 无变化 {plan.unchanged} 项</p>
        <p className="break-all text-xs text-muted">目标世界书 ID · {plan.before.id}</p>
        {notice && !applied && <p className="text-xs text-danger">{notice}</p>}
        <ol className="space-y-2">
          {plan.rows.map((row, i) => (
            <li key={i} className="break-words rounded-md border border-border p-2">
              <p className={row.status === "failed" || row.destructive ? "font-medium text-danger" : "font-medium"}>
                {labels[row.status]} · {row.action} · {row.target}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-xs text-muted">{row.detail}</p>
              {row.preview && <details className="mt-1">
                <summary className="cursor-pointer text-xs">{row.destructive ? "查看受影响资源" : "查看实际字段"}</summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-bg p-2 text-xs">{row.preview}</pre>
              </details>}
            </li>
          ))}
        </ol>
        {!applied && destructive > 0 && <label className="flex items-start gap-2 text-sm text-danger">
          <input type="checkbox" className="mt-1" checked={approved === plan}
            onChange={(event) => setApproved(event.target.checked ? plan : undefined)} />
          我已检查影响范围，确认执行 {destructive} 项删除。
        </label>}
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={close}>{!applied && plan.valid ? "放弃计划" : "关闭"}</button>
          {!applied && plan.valid > 0 && <button className="btn btn-primary" disabled={destructive > 0 && approved !== plan}
            onClick={() => confirm(approved === plan)}>应用 {plan.valid} 项操作</button>}
        </div>
      </div>
    </WorldBookDialog>
  );
}
