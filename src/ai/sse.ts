/** SSE（text/event-stream）解析工具：按行拆 data: 前缀事件 */

export async function consumeSse(
  body: ReadableStream<Uint8Array>,
  onData: (data: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        onData(data);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export interface StreamDelta {
  /** 正文增量 */
  text: string;
  /** 思考/推理过程增量（reasoning_content / thinking） */
  reasoning: string;
}

export interface UsageInfo {
  prompt?: number;
  completion?: number;
  cached?: number;
}

/** 从 SSE JSON / 完整响应中提取 usage（各 provider 字段不同；无则 undefined） */
export function extractUsage(
  _provider: "openai" | "gemini" | "anthropic",
  obj: Record<string, unknown> | null | undefined,
): UsageInfo | undefined {
  if (!obj) return undefined;
  // openai 兼容：末 chunk {usage:{prompt_tokens, completion_tokens, prompt_tokens_details:{cached_tokens}}}
  const u = obj.usage as Record<string, unknown> | undefined;
  if (u && typeof u === "object") {
    const out: UsageInfo = {};
    if (typeof u.prompt_tokens === "number") out.prompt = u.prompt_tokens;
    if (typeof u.completion_tokens === "number") out.completion = u.completion_tokens;
    const pd = u.prompt_tokens_details as Record<string, unknown> | undefined;
    if (pd && typeof pd.cached_tokens === "number") out.cached = pd.cached_tokens;
    if (Object.keys(out).length) return out;
  }
  // gemini：usageMetadata
  const um = obj.usageMetadata as Record<string, unknown> | undefined;
  if (um && typeof um === "object") {
    const out: UsageInfo = {};
    if (typeof um.promptTokenCount === "number") out.prompt = um.promptTokenCount;
    if (typeof um.candidatesTokenCount === "number")
      out.completion = um.candidatesTokenCount;
    if (typeof um.cachedContentTokenCount === "number")
      out.cached = um.cachedContentTokenCount;
    if (Object.keys(out).length) return out;
  }
  // anthropic：message_start / message_delta
  if (obj.type === "message_start") {
    const mu = (obj.message as Record<string, unknown> | undefined)?.usage as
      | Record<string, unknown>
      | undefined;
    if (mu && typeof mu.input_tokens === "number")
      return { prompt: mu.input_tokens, cached: mu.cache_read_input_tokens as number | undefined };
  }
  if (obj.type === "message_delta") {
    const mu = obj.usage as Record<string, unknown> | undefined;
    if (mu && typeof mu.output_tokens === "number")
      return { completion: mu.output_tokens };
  }
  return undefined;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** 从 SSE JSON data 中提取正文与思考增量，按 provider 格式 */
export function extractDelta(
  provider: "openai" | "gemini" | "anthropic",
  data: string,
): StreamDelta {
  let obj: unknown;
  try {
    obj = JSON.parse(data);
  } catch {
    return { text: "", reasoning: "" };
  }
  if (!obj || typeof obj !== "object") return { text: "", reasoning: "" };
  const o = obj as Record<string, unknown>;

  if (provider === "openai") {
    const choice = (o.choices as { delta?: Record<string, unknown> }[] | undefined)?.[0];
    const delta = choice?.delta ?? {};
    return {
      text: str(delta.content),
      reasoning: str(delta.reasoning_content) || str(delta.reasoning),
    };
  }

  if (provider === "gemini") {
    const cand = (
      o.candidates as { content?: { parts?: Record<string, unknown>[] } }[] | undefined
    )?.[0];
    const parts = cand?.content?.parts ?? [];
    let text = "";
    let reasoning = "";
    for (const p of parts) {
      const t = str(p.text);
      if (!t) continue;
      if (p.thought === true) reasoning += t;
      else text += t;
    }
    return { text, reasoning };
  }

  // anthropic: content_block_delta → text_delta / thinking_delta
  if (o.type === "content_block_delta") {
    const delta = o.delta as Record<string, unknown> | undefined;
    if (delta?.type === "thinking_delta" || typeof delta?.thinking === "string")
      return { text: "", reasoning: str(delta.thinking) };
    return { text: str(delta?.text), reasoning: "" };
  }
  return { text: "", reasoning: "" };
}

/** 非流式响应中提取正文与思考 */
export function fullFromJson(
  provider: "openai" | "gemini" | "anthropic",
  body: string,
): StreamDelta & { raw: string } {
  try {
    const obj = JSON.parse(body);
    if (provider === "openai") {
      const msg = obj?.choices?.[0]?.message ?? {};
      return {
        text: msg.content ?? "",
        reasoning: msg.reasoning_content ?? msg.reasoning ?? "",
        raw: body,
      };
    }
    if (provider === "gemini") {
      const parts = obj?.candidates?.[0]?.content?.parts ?? [];
      let text = "";
      let reasoning = "";
      for (const p of parts) {
        if (typeof p?.text !== "string") continue;
        if (p.thought === true) reasoning += p.text;
        else text += p.text;
      }
      return { text, reasoning, raw: body };
    }
    const blocks = obj?.content ?? [];
    let text = "";
    let reasoning = "";
    for (const b of blocks) {
      if (b?.type === "thinking") reasoning += b.thinking ?? "";
      else if (typeof b?.text === "string") text += b.text;
    }
    return { text, reasoning, raw: body };
  } catch {
    return { text: "", reasoning: "", raw: body };
  }
}
