import { isTauri } from "../utils/fileio";

/**
 * 统一 HTTP 请求封装。
 * Tauri 环境走 plugin-http（Rust 侧请求，无 CORS 限制，兼容各种中转 API）；
 * 浏览器调试模式用原生 fetch。
 * 注意：任何日志与错误信息中不得包含 API Key（需求四十七）。
 */

export interface HttpResult {
  ok: boolean;
  status: number;
  statusText: string;
  bodyText: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;

export async function httpRequest(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<HttpResult> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const doFetch = isTauri()
      ? (await import("@tauri-apps/plugin-http")).fetch
      : window.fetch;
    const resp = await doFetch(url, { ...rest, signal: controller.signal });
    const bodyText = await resp.text();
    return {
      ok: resp.ok,
      status: resp.status,
      statusText: resp.statusText,
      bodyText,
    };
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new Error(`请求超时（${Math.round(timeoutMs / 1000)} 秒）`);
    }
    throw new Error(
      `无法连接服务器：${e instanceof Error ? e.message : String(e)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

/** 从错误响应体提取人类可读信息（不包含 API Key） */
export function extractErrorMessage(bodyText: string): string {
  const text = bodyText.trim();
  if (!text) return "";
  try {
    const obj = JSON.parse(text) as Record<string, unknown>;
    const err = obj.error ?? obj;
    if (err && typeof err === "object") {
      const msg = (err as Record<string, unknown>).message;
      if (typeof msg === "string" && msg) return msg.slice(0, 300);
    }
    if (typeof obj.message === "string" && obj.message) {
      return obj.message.slice(0, 300);
    }
  } catch {
    // 非 JSON 响应体
  }
  return text.slice(0, 300);
}

export function httpError(result: HttpResult, fallback: string): Error {
  const detail = extractErrorMessage(result.bodyText);
  const hint =
    result.status === 401
      ? "（API Key 无效或未授权）"
      : result.status === 429
        ? "（请求过于频繁或 API 配额已用尽，请稍后再试或到服务商控制台检查配额）"
        : "";
  return new Error(
    `${result.status} ${result.statusText || fallback}${hint}${detail ? `：${detail}` : ""}`,
  );
}
