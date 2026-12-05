/** SSE（text/event-stream）解析工具：按行拆 data: 前缀事件 */

export async function consumeSse(
  body: ReadableStream<Uint8Array>,
  onData: (data: string) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data && data !== "[DONE]") onData(data);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach(processLine);
    }
    processLine(buffer + decoder.decode());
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
  cacheWrite?: number;
  reasoning?: number;
}

function numberField(obj: unknown, key: string): number | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const value = (obj as Record<string, unknown>)[key];
  return typeof value === "number" ? value : undefined;
}

/** API 返回的 usage。只合并有值的字段，避免流式增量覆盖先前的计数。 */
export function extractUsage(
  provider: "openai" | "gemini" | "anthropic",
  obj: Record<string, unknown> | null | undefined,
): UsageInfo | undefined {
  if (!obj) return undefined;
  let out: UsageInfo;
  if (provider === "openai") {
    const u = obj.usage as Record<string, unknown> | undefined;
    out = {
      prompt: numberField(u, "prompt_tokens"),
      completion: numberField(u, "completion_tokens"),
      cached: numberField(u?.prompt_tokens_details, "cached_tokens"),
      reasoning: numberField(u?.completion_tokens_details, "reasoning_tokens"),
    };
  } else if (provider === "gemini") {
    const u = obj.usageMetadata;
    const candidates = numberField(u, "candidatesTokenCount");
    const reasoning = numberField(u, "thoughtsTokenCount");
    out = {
      prompt: numberField(u, "promptTokenCount"),
      completion: candidates === undefined && reasoning === undefined ? undefined : (candidates ?? 0) + (reasoning ?? 0),
      cached: numberField(u, "cachedContentTokenCount"),
      reasoning,
    };
  } else {
    const u = obj.type === "message_start"
      ? (obj.message as Record<string, unknown> | undefined)?.usage
      : obj.usage;
    const input = numberField(u, "input_tokens");
    const cached = numberField(u, "cache_read_input_tokens");
    const cacheWrite = numberField(u, "cache_creation_input_tokens");
    out = {
      prompt: input === undefined ? undefined : input + (cached ?? 0) + (cacheWrite ?? 0),
      completion: numberField(u, "output_tokens"),
      cached,
      cacheWrite,
    };
  }
  const entries = Object.entries(out).filter(([, value]) => value !== undefined);
  return entries.length ? Object.fromEntries(entries) : undefined;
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
