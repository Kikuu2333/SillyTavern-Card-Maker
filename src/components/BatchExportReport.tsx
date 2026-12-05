import type { BatchFileResult } from "../utils/batchExport";

const LABELS = { success: "成功", failed: "失败", skipped: "跳过" };

export function BatchExportReport({ results }: { results: BatchFileResult[] }) {
  const counts = { success: 0, failed: 0, skipped: 0 };
  for (const { status } of results) counts[status]++;
  return (
    <div className="space-y-2">
      <p role="status" className="text-sm font-medium">
        成功 {counts.success} 个 · 失败 {counts.failed} 个 · 跳过 {counts.skipped} 个
      </p>
      <ul className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-border p-2 text-xs">
        {results.map(({ filename, status, reason }) => (
          <li key={filename} className={status === "failed" ? "break-all text-danger" : "break-all text-muted"}>
            {LABELS[status]} · {filename}{reason && " · " + reason}
          </li>
        ))}
      </ul>
    </div>
  );
}
