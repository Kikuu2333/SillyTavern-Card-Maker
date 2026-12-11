import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { exportTextFile, isTauri, pickLocalFile } from "../utils/fileio";
import { getWorkspaceStatus, loadWorkspace, restoreWorkspaceFile, retryWorkspaceSave, subscribeWorkspace, workspaceDraft, workspaceOriginal } from "./workspace";

export function WorkspaceGate({ children }: { children: ReactNode }) {
  const status = useSyncExternalStore(subscribeWorkspace, getWorkspaceStatus);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadWorkspace(); }, []);
  if (status.kind === "loading") return <p className="p-4" role="status">正在读取工作区…</p>;
  if (["read-failed", "damaged", "unsupported-version"].includes(status.kind)) {
    const action = async (run: () => Promise<void>) => {
      setBusy(true);
      setError("");
      try { await run(); } catch (cause) { setError(String(cause)); }
      finally { setBusy(false); }
    };
    return <main className="mx-auto max-w-2xl space-y-4 p-8">
      <h1 className="text-xl font-semibold">工作区已停止写入</h1>
      <p role="alert">{status.message}</p>
      {status.originalAvailable ? <p>可以导出原件，并选择一份与当前版本兼容的工作区 JSON。恢复会先留存原件。工作区文件可能包含 API 配置及私人内容，请妥善保管。</p>
        : <p>{isTauri() ? "请在应用数据目录 com.cardmaker.dev 中备份 workspace.json，检查文件是否可读，再重新打开应用。" : "请检查此站点的存储权限和浏览器配置，再重新加载。"} </p>}
      <div className="flex flex-wrap gap-3">
        <button className="rounded border border-border px-3 py-1" disabled={busy} onClick={() => location.reload()}>重新读取</button>
        {status.originalAvailable && <>
          <button className="rounded border border-border px-3 py-1" disabled={busy} onClick={() => void action(async () => {
            const original = workspaceOriginal();
            if (original !== null) await exportTextFile("workspace-original.json", original);
          })}>导出工作区原件</button>
          <button className="rounded border border-border px-3 py-1" disabled={busy} onClick={() => void action(async () => {
            const file = await pickLocalFile(["json"]);
            if (!file || !window.confirm("建立恢复点并用所选文件恢复当前工作区？")) return;
            await restoreWorkspaceFile(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer()));
            location.reload();
          })}>从工作区文件恢复</button>
        </>}
      </div>
      {error && <p role="alert">{error}</p>}
    </main>;
  }
  return <>{children}</>;
}

export function WorkspaceSaveIndicator() {
  const status = useSyncExternalStore(subscribeWorkspace, getWorkspaceStatus);
  const [exportError, setExportError] = useState("");
  useEffect(() => {
    if (!["pending", "failed", "migration-failed"].includes(status.kind)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [status.kind]);
  if (status.kind === "failed" || status.kind === "migration-failed") {
    return <div role="alert" className="flex items-center gap-2 text-xs text-text">
      <span title={status.message}>{status.kind === "migration-failed" ? "迁移失败" : "工作区保存失败"}</span>
      <button className="rounded border border-border px-2 py-1" onClick={() => void retryWorkspaceSave()}>重试保存</button>
      <details className="relative"><summary>诊断</summary><div className="absolute right-0 z-30 w-72 space-y-2 rounded border border-border bg-panel p-2 shadow">
        <p>{status.message}</p>
        <p>工作区草稿可能包含 API 配置及私人内容。</p>
        <button className="btn" onClick={() => {
          setExportError("");
          void exportTextFile("workspace-unsaved.json", workspaceDraft()).catch((cause) => setExportError(String(cause)));
        }}>导出未保存草稿</button>
        {exportError && <p>{exportError}</p>}
      </div></details>
    </div>;
  }
  return <span role="status" className="whitespace-nowrap text-xs text-muted">
    {status.kind === "pending" ? "工作区待保存" : status.savedAt
      ? "已自动保存 " + status.savedAt.toLocaleTimeString("zh-CN", { hour12: false }) : ""}
  </span>;
}
