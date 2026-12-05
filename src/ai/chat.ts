import type { ApiProfile, ProviderType, ReasoningEffort } from "./types";
import { isTauri } from "../utils/fileio";
import { contextWarning, DEFAULT_OUTPUT_RESERVE, estimateContext, type ContextBudget, type ContextPart } from "./contextBudget";
import { extractErrorMessage } from "./http";
import { openAiAuth, openAiEndpoint } from "./providers/openai";
import { consumeSse, extractDelta, extractUsage, fullFromJson, type UsageInfo } from "./sse";

/**
 * 统一聊天入口：流式输出（正文 + 思考过程），Provider 不支持流式时自动降级。
 */

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequestOptions {
  profile: ApiProfile;
  model: string;
  system: string | ContextPart[];
  messages: { role: ChatTurn["role"]; content: string | ContextPart[] }[];
  /** 思考强度（off = 不带参数） */
  effort?: ReasoningEffort;
}

interface StreamCallbacks {
  signal?: AbortSignal;
  onDelta: (text: string) => void;
  /** 思考/推理过程增量（模型支持时才有） */
  onReasoning?: (text: string) => void;
}

export type ChatStreamOptions = ChatRequestOptions & StreamCallbacks;

export class ContextSendCancelled extends Error {
  constructor() {
    super("已取消发送，可调整上下文后重试。");
    this.name = "ContextSendCancelled";
  }
}

export function confirmContext(budget: ContextBudget, confirm = (message: string) => window.confirm(message)) {
  return budget.excess === 0 || confirm(contextWarning(budget));
}

/** 各 provider 的思考强度参数映射 */
function applyEffort(
  provider: ProviderType,
  body: Record<string, unknown>,
  effort: ReasoningEffort | undefined,
  maxTokens: number | undefined,
) {
  if (!effort || effort === "off") return;
  if (provider === "openai") {
    body.reasoning_effort = effort; // 低/中/高：兼容端点忽略未知字段
  } else if (provider === "anthropic") {
    const budget = effort === "low" ? 2048 : effort === "medium" ? 8192 : 16384;
    body.thinking = { type: "enabled", budget_tokens: budget };
    // anthropic 要求 max_tokens > budget_tokens
    if (!maxTokens || maxTokens <= budget) body.max_tokens = budget + 2000;
  } else if (provider === "gemini") {
    const budget = effort === "low" ? 1024 : effort === "medium" ? 8192 : 24576;
    const gc = (body.generationConfig ?? {}) as Record<string, unknown>;
    gc.thinkingConfig = { thinkingBudget: budget };
    body.generationConfig = gc;
  }
}

/** 完整错误信息（不含 API Key） */
function requestError(body: string, key: string, status?: number, statusText?: string): Error {
  const clean = key ? body.split(key).join("[已隐藏]").split(encodeURIComponent(key)).join("[已隐藏]") : body;
  const detail = extractErrorMessage(clean);
  const contextError = /context_length_exceeded|context.window|context length|prompt is too long|input.{0,25}(too long|tokens?.{0,20}exceed)|token.{0,20}(limit|too large|exceed)|上下文.{0,10}(超|过长)/i.test(clean);
  const prefix = contextError ? "API 拒绝了请求，内容超出模型上下文限制。请调整资料、模型或输出预留。" : "";
  const hint =
    status === 401
      ? "（API Key 无效或未授权）"
      : status === 429
        ? "（请求过于频繁或 API 配额已用尽，请稍后再试或到服务商控制台检查配额）"
        : "";
  const summary = status ? `${status} ${statusText || "Request Failed"}${hint}` : "API 请求失败";
  return new Error(`${prefix}${summary}${detail ? `：${detail}` : ""}`);
}

async function rawFetch(url: string, init: RequestInit): Promise<Response> {
  if (isTauri()) {
    const { fetch } = await import("@tauri-apps/plugin-http");
    return fetch(url, init);
  }
  return window.fetch(url, init);
}

export interface PreparedChatRequest {
  url: string;
  configurationError?: string;
  init: RequestInit;
  budget: ContextBudget;
  provider: ProviderType;
  apiKey: string;
}

export function prepareChatRequest(opts: ChatRequestOptions): PreparedChatRequest {
  const provider = opts.profile.type;
  const systemParts = typeof opts.system === "string"
    ? [{ category: "system" as const, text: opts.system }]
    : opts.system;
  const messageParts = opts.messages.map(({ content }, i) => typeof content === "string"
    ? [{ category: i === opts.messages.length - 1 ? "input" as const : "history" as const, text: content }]
    : content);
  const join = (parts: ContextPart[]) => parts.map(({ text }) => text).join("");
  const system = join(systemParts);
  const messages = messageParts.map((parts, i) => ({ role: opts.messages[i].role, content: join(parts) }));
  const prepare = (url: string, headers: Record<string, string>, body: Record<string, unknown>, reserve: number) => ({
    url,
    provider,
    apiKey: provider === "openai" ? opts.profile.apiKey.trim() : opts.profile.apiKey,
    init: { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) },
    budget: estimateContext(opts.profile, opts.model, reserve, systemParts, messageParts),
  });
  const base = opts.profile.baseUrl.replace(/\/+$/, "");
  const temperature =
    typeof opts.profile.temperature === "number" ? opts.profile.temperature : undefined;
  const maxTokens = opts.profile.maxTokens && opts.profile.maxTokens > 0 ? opts.profile.maxTokens : undefined;

  if (provider === "openai") {
    const body: Record<string, unknown> = {
      model: opts.model,
      messages: [{ role: "system", content: system }, ...messages],
      stream: true,
      stream_options: { include_usage: true },
      ...(temperature !== undefined && { temperature }),
      ...(maxTokens !== undefined && { max_tokens: maxTokens }),
    };
    applyEffort(provider, body, opts.effort, maxTokens);
    const request = prepare("", openAiAuth(opts.profile.apiKey), body, maxTokens ?? DEFAULT_OUTPUT_RESERVE);
    try {
      request.url = openAiEndpoint(opts.profile.baseUrl, "chat/completions");
      return request;
    } catch (err) {
      return { ...request, configurationError: err instanceof Error ? err.message : String(err) };
    }
  }

  if (provider === "gemini") {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      ...(temperature !== undefined || maxTokens !== undefined ? {
        generationConfig: { ...(temperature !== undefined && { temperature }), ...(maxTokens !== undefined && { maxOutputTokens: maxTokens }) },
      } : {}),
    };
    applyEffort(provider, body, opts.effort, maxTokens);
    const thinking = (body.generationConfig as { thinkingConfig?: { thinkingBudget: number } } | undefined)
      ?.thinkingConfig?.thinkingBudget ?? 0;
    return prepare(
      `${base}/v1beta/models/${encodeURIComponent(opts.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(opts.profile.apiKey)}`,
      {}, body, (maxTokens ?? DEFAULT_OUTPUT_RESERVE) + thinking,
    );
  }

  // anthropic
  const body: Record<string, unknown> = {
    model: opts.model,
    system,
    messages,
    stream: true,
    max_tokens: maxTokens ?? DEFAULT_OUTPUT_RESERVE,
    ...(temperature !== undefined && { temperature }),
  };
  applyEffort(provider, body, opts.effort, maxTokens);
  return prepare(`${base}/v1/messages`, {
    "x-api-key": opts.profile.apiKey, "anthropic-version": "2023-06-01",
  }, body, Number(body.max_tokens));
}

export async function chatStream(opts: ChatStreamOptions) {
  const request = prepareChatRequest(opts);
  if (!confirmContext(request.budget)) throw new ContextSendCancelled();
  return sendChatRequest(request, opts);
}

export async function sendChatRequest(
  { url, init, provider, apiKey, configurationError }: PreparedChatRequest,
  opts: StreamCallbacks,
): Promise<{ text: string; reasoning: string; usage?: UsageInfo }> {
  if (configurationError) throw new Error(configurationError);
  const fetchRequest = async (options: RequestInit) => {
    try {
      return await rawFetch(url, { ...options, signal: opts.signal });
    } catch (e) {
      if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const detail = e instanceof Error ? e.message : String(e);
      throw new Error(`无法连接服务器：${apiKey ? detail.split(apiKey).join("[已隐藏]").split(encodeURIComponent(apiKey)).join("[已隐藏]") : detail}`);
    }
  };
  let resp = await fetchRequest(init);
  const optional = ["stream_options", "reasoning_effort"] as const;
  const payload = provider === "openai" && !resp.ok ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  while (!resp.ok) {
    const body = await resp.text();
    // Retry only fields the server explicitly rejected, keeping the prompt and output limit.
    const rejected = optional.filter((key) => key in payload &&
      (key === "stream_options" ? /stream_options|include_usage/i : /reasoning_effort/i).test(body));
    if (![400, 422].includes(resp.status) || rejected.length === 0 ||
        !/unsupported|unknown|unexpected|unrecognized|not (supported|allowed|permitted)|extra_forbidden|extra inputs|不支持/i.test(body)) {
      throw requestError(body, apiKey, resp.status, resp.statusText);
    }
    for (const key of rejected) delete payload[key];
    resp = await fetchRequest({ ...init, body: JSON.stringify(payload) });
  }

  const contentType = resp.headers.get("content-type") ?? "";
  let stream = contentType.toLowerCase().includes("text/event-stream") ? resp.body : null;
  if (!stream) {
    const raw = await resp.text();
    if (provider === "openai" && /^(?:data:|event:|id:|retry:|:)/.test(raw.trimStart())) {
      stream = new Blob([raw]).stream();
    } else {
      const full = fullFromJson(provider, raw);
      let parsed: Record<string, unknown> | undefined;
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // 非 JSON 响应体。
      }
      if (parsed?.error) throw requestError(raw, apiKey);
      if (full.reasoning) opts.onReasoning?.(full.reasoning);
      if (full.text) {
        opts.onDelta(full.text);
        return { text: full.text, reasoning: full.reasoning, usage: extractUsage(provider, parsed) };
      }
      throw new Error("AI 返回了无法解析的内容");
    }
  }

  let text = "";
  let reasoning = "";
  let usage: UsageInfo | undefined;
  await consumeSse(stream, (data) => {
    const d = extractDelta(provider, data);
    if (d.text) {
      text += d.text;
      opts.onDelta(d.text);
    }
    if (d.reasoning) {
      reasoning += d.reasoning;
      opts.onReasoning?.(d.reasoning);
    }
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(data) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
    if (parsed?.error) throw requestError(data, apiKey);
    const u = extractUsage(provider, parsed);
    if (u) usage = { ...usage, ...u };
  });
  return { text, reasoning, usage };
}
