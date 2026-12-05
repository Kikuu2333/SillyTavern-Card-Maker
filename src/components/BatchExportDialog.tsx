import { useState, type ReactNode } from "react";
import { chooseBatchTarget, writeBatchFiles, type BatchFile, type BatchFileResult } from "../utils/batchExport";
import { BatchExportReport } from "./BatchExportReport";
import { WorldBookDialog } from "../features/worldbook/WorldBookDialog";

export function BatchExportDialog({ title, makeFiles, count, blocked = false, onClose, children }: {
  title: string;
  makeFiles(): BatchFile[];
  count: number;
  blocked?: boolean;
  onClose(): void;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<BatchFileResult[]>();
  const [error, setError] = useState("");

  const run = async () => {
    if (!count || blocked || busy) return;
    setError("");
    setBusy(true);
    try {
      const target = await chooseBatchTarget();
      if (target) setResults(await writeBatchFiles(makeFiles(), target));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorldBookDialog title={title} close={() => { if (!busy) onClose(); }} wide>
      <fieldset className="min-w-0 space-y-3" disabled={busy}>
        {children}
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        {results && <BatchExportReport results={results} />}
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
          <span className="mr-auto text-xs text-muted">共 {count} 个文件</span>
          <button className="btn" onClick={onClose}>关闭</button>
          <button className="btn btn-primary" disabled={!count || blocked} onClick={() => void run()}>
            {busy ? "导出中…" : "选择文件夹并导出"}
          </button>
        </footer>
      </fieldset>
    </WorldBookDialog>
  );
}
