import { useEffect, useMemo, useState } from "react";
import type { WorkspaceConfig } from "../../storage/workspace";
import { isTauri } from "../../utils/fileio";
import { formatWorkspaceContext, resolveWorkspaceSelection, scanWorkspace, type WorkspaceScan } from "./workspaceFiles";

export function useWorkspaceFiles(config: WorkspaceConfig | undefined) {
  const [revision, setRevision] = useState(0);
  const { path, maxFiles, maxDepth } = config ?? {};
  const query = useMemo(() => ({ path, maxFiles, maxDepth, revision }), [path, maxFiles, maxDepth, revision]);
  const [scanState, setScanState] = useState<{ query: typeof query; result?: WorkspaceScan; error?: string }>();

  useEffect(() => {
    if (!query.path || !isTauri()) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const [{ readDir }, { join }] = await Promise.all([
          import("@tauri-apps/plugin-fs"), import("@tauri-apps/api/path"),
        ]);
        const result = await scanWorkspace(
          { path: query.path!, included: [], maxFiles: query.maxFiles, maxDepth: query.maxDepth },
          { readDir, join },
          controller.signal,
        );
        if (!controller.signal.aborted) setScanState({ query, result });
      } catch (error) {
        if (!controller.signal.aborted) setScanState({ query, error: String(error) });
      }
    })();
    return () => controller.abort();
  }, [query]);

  const current = scanState?.query === query ? scanState : undefined;
  const scan = current?.result;
  const selection = useMemo(() => config && scan ? resolveWorkspaceSelection(config, scan) : undefined, [config, scan]);
  const [readState, setReadState] = useState<{
    selection: typeof selection;
    text?: string;
    error?: string;
  }>();

  useEffect(() => {
    if (!selection?.paths.length || !scan) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { readTextFile } = await import("@tauri-apps/plugin-fs");
        const byPath = new Map(scan.files.map((file) => [file.relativePath, file.path]));
        const files = [];
        for (const relativePath of new Set(selection.paths)) {
          controller.signal.throwIfAborted();
          const file = byPath.get(relativePath);
          if (!file) throw new Error(`「${relativePath}」不在扫描结果中，请调整扫描范围或取消勾选。`);
          try {
            files.push({ relativePath, text: await readTextFile(file) });
          } catch (error) {
            throw new Error(`读取「${relativePath}」失败：${String(error)}`);
          }
        }
        if (!controller.signal.aborted)
          setReadState({ selection, text: formatWorkspaceContext(files) });
      } catch (error) {
        if (!controller.signal.aborted) setReadState({ selection, error: String(error) });
      }
    })();
    return () => controller.abort();
  }, [scan, selection]);

  const reading = readState?.selection === selection ? readState : undefined;
  const scanError = path && !isTauri() ? "工作区目录需要在桌面应用中打开。" : current?.error;
  const loading = Boolean(path && !current && !scanError);
  const blocked = config?.included.length
    ? scanError ?? (!scan
      ? "正在扫描工作区，请稍后发送。"
      : selection?.paths.length && reading?.text === undefined
        ? reading?.error ?? "正在读取已勾选的工作区文件，请稍后发送。"
        : undefined)
    : undefined;

  return {
    scan, selection, loading, scanError, blocked,
    text: reading?.text ?? "",
    refresh: () => setRevision((value) => value + 1),
  };
}
