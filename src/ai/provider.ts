import type { ApiProfile } from "./types";
import * as openai from "./providers/openai";
import * as gemini from "./providers/gemini";
import * as anthropic from "./providers/anthropic";

/**
 * Provider 统一入口（需求五十七）。
 * testConnection 使用第一个模型（返回耗时 ms，失败抛含真实原因的 Error）；
 * listModels 用于「一键获取模型」。
 * Phase 4 在此扩展 chat / streaming。
 */

export async function testProfileConnection(
  profile: ApiProfile,
  modelOverride?: string,
): Promise<number> {
  if (!profile.baseUrl.trim()) throw new Error("请填写 Base URL");
  if (profile.type !== "openai" && !profile.apiKey.trim()) throw new Error("请填写 API Key");
  const model = modelOverride?.trim() || profile.models[0];
  if (!model) throw new Error("请至少填写一个 Model");

  switch (profile.type) {
    case "openai":
      return openai.testConnection(profile, model);
    case "gemini":
      return gemini.testConnection(profile, model);
    case "anthropic":
      return anthropic.testConnection(profile, model);
  }
}

export async function listProfileModels(
  profile: ApiProfile,
): Promise<string[]> {
  if (!profile.baseUrl.trim()) throw new Error("请填写 Base URL");
  if (profile.type !== "openai" && !profile.apiKey.trim()) throw new Error("请填写 API Key");

  switch (profile.type) {
    case "openai":
      return openai.listModels(profile);
    case "gemini":
      return gemini.listModels(profile);
    case "anthropic":
      return anthropic.listModels(profile);
  }
}
