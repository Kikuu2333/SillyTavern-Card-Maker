import type { ApiProfile } from "../types";
import { httpError, httpRequest } from "../http";

/**
 * OpenAI Compatible（官方 / 中转 / OpenRouter / DeepSeek 等统一走此适配）。
 * Base URL 需含版本路径，如 https://api.openai.com/v1
 */

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

export async function testConnection(
  profile: ApiProfile,
  model: string,
): Promise<number> {
  const start = performance.now();
  const result = await httpRequest(
    `${trimBase(profile.baseUrl)}/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${profile.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Reply with just: ok" }],
      }),
      timeoutMs: 30_000,
    },
  );
  if (!result.ok) throw httpError(result, "Bad Request");
  return performance.now() - start;
}

/** GET /models，返回模型 id 列表（按字母排序） */
export async function listModels(profile: ApiProfile): Promise<string[]> {
  const result = await httpRequest(`${trimBase(profile.baseUrl)}/models`, {
    method: "GET",
    headers: { Authorization: `Bearer ${profile.apiKey}` },
    timeoutMs: 30_000,
  });
  if (!result.ok) throw httpError(result, "Bad Request");
  const parsed = JSON.parse(result.bodyText) as {
    data?: { id?: string }[];
  };
  const ids = (parsed.data ?? [])
    .map((m) => (typeof m?.id === "string" ? m.id : ""))
    .filter(Boolean);
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}
