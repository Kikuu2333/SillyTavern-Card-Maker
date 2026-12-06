import type { RegexScript } from "../types/regex";
import { genId } from "../utils/id";
import { asRecord } from "../utils/json";

export const REGEX_PLACEMENTS = [
  { value: 1, name: "用户输入" },
  { value: 2, name: "AI 输出" },
  { value: 3, name: "斜杠命令" },
  { value: 5, name: "世界信息" },
  { value: 6, name: "推理" },
] as const;

export function newRegexScript(): RegexScript {
  return {
    id: genId(), scriptName: "新建正则", findRegex: "", replaceString: "", trimStrings: [],
    placement: [1], disabled: false, markdownOnly: false, promptOnly: false, runOnEdit: false,
    substituteRegex: 0, minDepth: null, maxDepth: null,
  };
}

/** Import the client's fields at the file boundary. Internal resource metadata lives outside this record. */
export function normalizeRegexScript(value: unknown): RegexScript {
  const script = asRecord(value);
  const strings = (input: unknown) => Array.isArray(input)
    ? input.filter((item): item is string => typeof item === "string") : [];
  const placements = (input: unknown) => Array.isArray(input)
    ? input.filter((item): item is string | number => typeof item === "string" || typeof item === "number" && Number.isFinite(item)) : [];
  return {
    ...script,
    id: typeof script.id === "string" && script.id ? script.id : genId(),
    scriptName: typeof script.scriptName === "string" ? script.scriptName : "新建正则",
    findRegex: typeof script.findRegex === "string" ? script.findRegex : "",
    replaceString: typeof script.replaceString === "string" ? script.replaceString : "",
    trimStrings: strings(script.trimStrings),
    placement: placements(script.placement),
    disabled: script.disabled === true,
    markdownOnly: script.markdownOnly === true,
    promptOnly: script.promptOnly === true,
    runOnEdit: script.runOnEdit === true,
    substituteRegex: typeof script.substituteRegex === "number" || typeof script.substituteRegex === "string" ||
      typeof script.substituteRegex === "boolean" ? script.substituteRegex : 0,
    minDepth: typeof script.minDepth === "number" ? script.minDepth : null,
    maxDepth: typeof script.maxDepth === "number" ? script.maxDepth : null,
  };
}

export function isRegexScript(value: unknown): value is Record<string, unknown> {
  const item = asRecord(value);
  return typeof item.scriptName === "string" && typeof item.findRegex === "string";
}

export function readRegexJson(text: string): RegexScript[] {
  const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
  const scripts: unknown[] = Array.isArray(value) ? value : [value];
  if (scripts.length === 0 || !scripts.every(isRegexScript)) {
    throw new Error("请选择包含 scriptName 和 findRegex 的 SillyTavern 正则对象或非空数组。");
  }
  return scripts.map(normalizeRegexScript);
}

export function regexJson(scripts: readonly RegexScript[]): string {
  return JSON.stringify(scripts.length === 1 ? scripts[0] : scripts, null, 2);
}
