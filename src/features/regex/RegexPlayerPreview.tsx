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
      setError("准备预览花费的时间太长。可切换到「替换后的文字」查看完整内容。");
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
  if (doc === undefined) return <p role="status" className="text-xs text-muted">正在准备玩家看到的效果…</p>;
  return <div className="space-y-2">
    <p className="text-xs text-muted">
      预览会显示文字和静态美化。依赖脚本或联网的内容不会在这里运行。
      {result?.blocked ? " 已移除 " + result.blocked + " 项不允许的元素或属性。" : ""}
      {result?.cssUrls ? " 样式中的网络引用由内容安全策略阻止。" : ""}
    </p>
    <div className="overflow-auto rounded border border-border">
      <iframe title="隔离的玩家视图" sandbox="" referrerPolicy="no-referrer" srcDoc={doc}
        style={{ width, height: 390, display: "block", border: 0 }} />
    </div>
  </div>;
}
