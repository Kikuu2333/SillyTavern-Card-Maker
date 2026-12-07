import { useEffect, useMemo, useState } from "react";
import { previewDocument, sanitizePreview } from "./previewDocument";

export function RegexPlayerPreview({ text, width, theme }: { text: string; width: number; theme: "light" | "dark" }) {
  const [result, setResult] = useState<(ReturnType<typeof sanitizePreview> & { text: string })>();
  const [error, setError] = useState("");
  useEffect(() => {
    setError("");
    setResult(undefined);
    const worker = new Worker(new URL("./previewMarkdown.worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      worker.terminate();
      window.clearTimeout(timeout);
    };
    const timeout = window.setTimeout(() => {
      finish();
      setError("预览准备超时。仍可查看完整替换源码。");
    }, 15_000);
    worker.onmessage = ({ data }: MessageEvent<{ html?: string; error?: string }>) => {
      finish();
      if (data.error || data.html === undefined) {
        setError(data.error || "未收到预览结果。");
        return;
      }
      try {
        setResult({ ...sanitizePreview(data.html), text });
      } catch (reason) {
        setError(String(reason));
      }
    };
    worker.onerror = () => { finish(); setError("无法准备 Markdown 预览。"); };
    worker.onmessageerror = () => { finish(); setError("无法读取 Markdown 预览。"); };
    worker.postMessage(text);
    return finish;
  }, [text]);
  const doc = useMemo(() => result?.text === text ? previewDocument(result.body, theme) : undefined, [result, text, theme]);
  if (error) return <p role="alert" className="text-sm text-danger">{error}</p>;
  if (doc === undefined) return <p role="status" className="text-xs text-muted">正在准备玩家视图…</p>;
  return <div className="space-y-2">
    <p className="text-xs text-muted">
      沙箱仅渲染文本、Markdown 与 HTML/CSS。脚本、交互运行时、导航和外部请求均禁用。
      {result?.blocked ? " 已移除 " + result.blocked + " 项不允许的元素或属性。" : ""}
      {result?.cssUrls ? " 样式中的网络引用由内容安全策略阻止。" : ""}
    </p>
    <div className="overflow-auto rounded border border-border">
      <iframe title="隔离的玩家视图" sandbox="" referrerPolicy="no-referrer" srcDoc={doc}
        style={{ width, height: 390, display: "block", border: 0 }} />
    </div>
  </div>;
}
