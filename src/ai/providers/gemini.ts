import type { ApiProfile } from "../types";
import { httpError, httpRequest } from "../http";

/** Google Gemini（generativelanguage.googleapis.com） */

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

export async function testConnection(
  profile: ApiProfile,
  model: string,
): Promise<number> {
  const start = performance.now();
  const base = trimBase(profile.baseUrl);
  const url = `${base}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(profile.apiKey)}`;
  const result = await httpRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: "Reply with just: ok" }] }],
    }),
    timeoutMs: 30_000,
  });
  if (!result.ok) throw httpError(result, "Bad Request");
  return performance.now() - start;
}

/** GET /v1beta/models，name 形如 "models/gemini-2.5-pro"，去掉前缀 */
export async function listModels(profile: ApiProfile): Promise<string[]> {
  const base = trimBase(profile.baseUrl);
  const url = `${base}/v1beta/models?pageSize=1000&key=${encodeURIComponent(profile.apiKey)}`;
  const result = await httpRequest(url, { method: "GET", timeoutMs: 30_000 });
  if (!result.ok) throw httpError(result, "Bad Request");
  const parsed = JSON.parse(result.bodyText) as {
    models?: { name?: string }[];
  };
  const names = (parsed.models ?? [])
    .map((m) => (typeof m?.name === "string" ? m.name.replace(/^models\//, "") : ""))
    .filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
