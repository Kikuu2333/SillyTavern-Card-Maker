import type { ApiProfile } from "../types";
import { httpError, httpRequest } from "../http";

/**
 * OpenAI Compatible（官方 / 中转 / OpenRouter / DeepSeek 等统一走此适配）。
 * 远程服务按用户填写的路径访问，环回地址可省略 /v1。
 */

export function openAiEndpoint(baseUrl: string, endpoint: "chat/completions" | "models"): string {
  const value = baseUrl.trim();
  const hasLoopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(value);
  const message = "请填写有效的 HTTP 或 HTTPS OpenAI Compatible 地址。";
  let url: URL;
  try {
    url = new URL(hasLoopback ? "http://" + value : value);
  } catch {
    throw new Error(message);
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) throw new Error(message);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  let path = url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/, "");
  if (!path && loopback) path = "/v1";
  url.pathname = path + "/" + endpoint;
  return url.toString();
}

export function openAiAuth(apiKey: string): Record<string, string> {
  return apiKey.trim() ? { Authorization: "Bearer " + apiKey.trim() } : {};
}

function hideKey(message: string, key: string): string {
  return key.trim() ? message.split(key.trim()).join("[已隐藏]").split(encodeURIComponent(key.trim())).join("[已隐藏]") : message;
}

async function request(profile: ApiProfile, endpoint: "chat/completions" | "models", init: RequestInit) {
  try {
    const result = await httpRequest(openAiEndpoint(profile.baseUrl, endpoint), {
      ...init, headers: { ...init.headers, ...openAiAuth(profile.apiKey) }, timeoutMs: 30_000,
    });
    if (!result.ok) throw httpError(result, "Bad Request");
    return result;
  } catch (error) {
    throw new Error(hideKey(error instanceof Error ? error.message : String(error), profile.apiKey));
  }
}

export async function testConnection(
  profile: ApiProfile,
  model: string,
): Promise<number> {
  const start = performance.now();
  await request(profile, "chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "Reply with just: ok" }] }),
  });
  return performance.now() - start;
}

/** GET /models，返回模型 id 列表（按字母排序） */
export async function listModels(profile: ApiProfile): Promise<string[]> {
  const result = await request(profile, "models", { method: "GET" });
  const parsed = JSON.parse(result.bodyText) as {
    data?: { id?: string }[];
  };
  const ids = (parsed.data ?? [])
    .map((m) => (typeof m?.id === "string" ? m.id : ""))
    .filter(Boolean);
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}
