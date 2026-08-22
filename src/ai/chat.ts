import type { ApiProfile, ProviderType, ReasoningEffort } from "./types";
import { isTauri } from "../utils/fileio";
import { extractErrorMessage } from "./http";
import { consumeSse, extractDelta, extractUsage, fullFromJson, type UsageInfo } from "./sse";

/**
 * 统一聊天入口：流式输出（正文 + 思考过程），Provider 不支持流式时自动降级。
 */

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatStreamOptions {
  profile: ApiProfile;
  model: string;
  system: string;
  messages: ChatTurn[];
  signal?: AbortSignal;
  /** 思考强度（off = 不带参数） */
  effort?: ReasoningEffort;
  onDelta: (text: string) => void;
  /** 思考/推理过程增量（模型支持时才有） */
  onReasoning?: (text: string) => void;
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
function toErrorMessage(status: number, statusText: string, body: string): string {
  const detail = extractErrorMessage(body);
  const hint =
    status === 401
      ? "（API Key 无效或未授权）"
      : status === 429
        ? "（请求过于频繁或 API 配额已用尽，请稍后再试或到服务商控制台检查配额）"
        : "";
  return `${status} ${statusText || "Request Failed"}${hint}${detail ? `：${detail}` : ""}`;
}

async function rawFetch(url: string, init: RequestInit): Promise<Response> {
  if (isTauri()) {
    const { fetch } = await import("@tauri-apps/plugin-http");
    return fetch(url, init);
  }
  return window.fetch(url, init);
}

function buildRequest(
  provider: ProviderType,
  opts: ChatStreamOptions,
): { url: string; init: RequestInit } {
  const base = opts.profile.baseUrl.replace(/\/+$/, "");
  const temperature =
    typeof opts.profile.temperature === "number" ? opts.profile.temperature : undefined;
  const maxTokens = opts.profile.maxTokens ?? undefined;

  if (provider === "openai") {
    const body: Record<string, unknown> = {
      model: opts.model,
      messages: [{ role: "system", content: opts.system }, ...opts.messages],
      stream: true,
      ...(temperature !== undefined && { temperature }),
      ...(maxTokens !== undefined && { max_tokens: maxTokens }),
    };
    applyEffort(provider, body, opts.effort, maxTokens);
    return {
      url: `${base}/chat/completions`,
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${opts.profile.apiKey}`,
        },
        body: JSON.stringify(body),
      },
    };
  }

  if (provider === "gemini") {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: opts.messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      ...(temperature !== undefined && {
        generationConfig: { temperature, ...(maxTokens !== undefined && { maxOutputTokens: maxTokens }) },
      }),
    };
    applyEffort(provider, body, opts.effort, maxTokens);
    return {
      url: `${base}/v1beta/models/${encodeURIComponent(opts.model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(opts.profile.apiKey)}`,
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    };
  }

  // anthropic
  const body: Record<string, unknown> = {
    model: opts.model,
    system: opts.system,
    messages: opts.messages,
    stream: true,
    max_tokens: maxTokens ?? 4096,
    ...(temperature !== undefined && { temperature }),
  };
  applyEffort(provider, body, opts.effort, maxTokens);
  return {
    url: `${base}/v1/messages`,
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": opts.profile.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(body),
    },
  };
}

/** 执行聊天请求；返回 {正文, 思考, usage} */
export async function chatStream(
  opts: ChatStreamOptions,
): Promise<{ text: string; reasoning: string; usage?: UsageInfo }> {
  const provider = opts.profile.type;
  const { url, init } = buildRequest(provider, opts);

  let resp: Response;
  try {
    resp = await rawFetch(url, { ...init, signal: opts.signal });
  } catch (e) {
    if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    throw new Error(
      `无法连接服务器：${e instanceof Error ? e.message : String(e)}`,
    );
  }

  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(toErrorMessage(resp.status, resp.statusText, body));
  }

  const contentType = resp.headers.get("content-type") ?? "";
  const isSse = contentType.includes("text/event-stream");
  const stream = resp.body;

  // 降级：服务端忽略 stream 参数，直接返回完整 JSON
  if (!isSse || !stream) {
    const raw = await resp.text();
    const full = fullFromJson(provider, raw);
    let usage: UsageInfo | undefined;
    try {
      usage = extractUsage(provider, JSON.parse(raw) as Record<string, unknown>);
    } catch {
      usage = undefined;
    }
    if (full.reasoning) opts.onReasoning?.(full.reasoning);
    if (full.text) {
      opts.onDelta(full.text);
      return { text: full.text, reasoning: full.reasoning, usage };
    }
    throw new Error("AI 返回了无法解析的内容");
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
    const u = extractUsage(provider, parsed);
    if (u) usage = { ...usage, ...u };
  });
  return { text, reasoning, usage };
}
