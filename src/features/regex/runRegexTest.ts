import type { RegexScript, RegexTestOptions, RegexTestResult } from "../../types/regex";

export function runRegexTest(
  script: RegexScript, input: string, options: RegexTestOptions, timeoutMs = 1500, signal?: AbortSignal,
): Promise<RegexTestResult> {
  return new Promise((resolve, reject) => {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      reject(new Error("超时必须是有效的正整数毫秒数。"));
      return;
    }
    if (signal?.aborted) {
      reject(new DOMException("测试已取消。", "AbortError"));
      return;
    }
    const worker = new Worker(new URL("./regexTest.worker.ts", import.meta.url), { type: "module" });
    const finish = (data: { result: RegexTestResult } | { error: Error }) => {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      worker.terminate();
      if ("result" in data) resolve(data.result);
      else reject(data.error);
    };
    const abort = () => finish({ error: new DOMException("测试已取消。", "AbortError") });
    const timer = window.setTimeout(() => finish({ error: new Error("正则测试执行超时，已终止 Worker。") }), timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<{ result: RegexTestResult } | { error: string }>) => {
      if ("result" in data) finish(data);
      else finish({ error: new Error(data.error) });
    };
    worker.onerror = () => finish({ error: new Error("无法启动或运行正则测试 Worker。") });
    worker.onmessageerror = () => finish({ error: new Error("无法读取 Worker 的测试结果。") });
    try {
      worker.postMessage({ script, input, options });
    } catch (error) {
      finish({ error: error instanceof Error ? error : new Error(String(error)) });
    }
  });
}
