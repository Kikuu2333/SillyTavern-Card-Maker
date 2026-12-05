/**
 * AI / 文件返回内容中提取 JSON 的容错工具（需求五十一、五十二）。
 * 只做简单修复：去 code fence、截取首尾花括号之间，不写复杂修复引擎。
 */
export function extractJsonText(raw: string): string {
  let text = raw.trim();

  // 去除 ```json ... ``` 或 ``` ... ``` 包裹
  const fence = text.match(/^```[\w-]*\s*\n([\s\S]*?)\n?```$/);
  if (fence) text = fence[1].trim();

  // 去除 JSON 前后的自然语言（截取第一个 { 到最后一个 }）
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first > 0 || (last !== -1 && last < text.length - 1)) {
    if (first !== -1 && last > first) text = text.slice(first, last + 1);
  }

  return text;
}

/** 解析 JSON，失败返回 null（不抛异常） */
export function tryParseJson(raw: string): unknown | null {
  try {
    return JSON.parse(extractJsonText(raw));
  } catch {
    return null;
  }
}

/** 期望解析为对象，失败返回 null */
export function tryParseJsonObject(raw: string): Record<string, unknown> | null {
  const parsed = tryParseJson(raw);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
