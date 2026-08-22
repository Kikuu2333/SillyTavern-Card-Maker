import type { ApiProfile } from "../types";
import { httpError, httpRequest } from "../http";

/** Anthropic Claude（api.anthropic.com） */

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function headers(profile: ApiProfile): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-api-key": profile.apiKey,
    "anthropic-version": "2023-06-01",
  };
}

export async function testConnection(
  profile: ApiProfile,
  model: string,
): Promise<number> {
  const start = performance.now();
  const result = await httpRequest(`${trimBase(profile.baseUrl)}/v1/messages`, {
    method: "POST",
    headers: headers(profile),
    body: JSON.stringify({
      model,
      max_tokens: 16,
      messages: [{ role: "user", content: "Reply with just: ok" }],
    }),
    timeoutMs: 30_000,
  });
  if (!result.ok) throw httpError(result, "Bad Request");
  return performance.now() - start;
}

/** GET /v1/models，返回模型 id 列表 */
export async function listModels(profile: ApiProfile): Promise<string[]> {
  const result = await httpRequest(`${trimBase(profile.baseUrl)}/v1/models?limit=1000`, {
    method: "GET",
    headers: headers(profile),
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
