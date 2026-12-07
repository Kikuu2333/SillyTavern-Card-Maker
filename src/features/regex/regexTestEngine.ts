import type { RegexMatch, RegexScript, RegexTestOptions, RegexTestResult } from "../../types/regex";

export function compileRegex(expression: string): RegExp {
  if (!expression) throw new Error("请输入查找表达式。");
  if (expression.startsWith("/")) {
    let delimiter = expression.length;
    while ((delimiter = expression.lastIndexOf("/", delimiter - 1)) > 0) {
      let backslashes = 0;
      for (let offset = delimiter - 1; expression[offset] === "\\"; offset--) backslashes++;
      if (backslashes % 2 === 0) {
        try {
          return new RegExp(expression.slice(1, delimiter), expression.slice(delimiter + 1));
        } catch (error) {
          throw new Error("无效的正则表达式或 flags。 " + String(error));
        }
      }
    }
  }
  return new RegExp(expression);
}

export function depthConfigurationError({ minDepth, maxDepth }: Pick<RegexScript, "minDepth" | "maxDepth">): string {
  if ([minDepth, maxDepth].some((depth) => depth !== null && !Number.isSafeInteger(depth))) {
    return "作用深度必须是整数或留空。";
  }
  if (minDepth !== null && maxDepth !== null && minDepth >= -1 && maxDepth >= 0 && minDepth > maxDepth) {
    return "最小作用深度不能大于最大作用深度。";
  }
  return "";
}

export function regexSkippedReason(script: RegexScript, input: string, options: RegexTestOptions): string | undefined {
  if (options.stage === "direct") return;
  if (script.disabled) return "脚本已禁用。";
  if (!script.findRegex) return "查找表达式为空。";
  if (!input) return "SillyTavern 消息流程会跳过空文本。";
  if (!script.placement.includes(options.placement)) return "当前消息来源不在作用对象中。";
  if (options.isEdit && !script.runOnEdit) return "脚本未启用编辑消息时执行。";
  const matchingStage = options.stage === "message" && !script.markdownOnly && !script.promptOnly ||
    options.stage === "display" && script.markdownOnly || options.stage === "prompt" && script.promptOnly;
  if (!matchingStage) return "当前处理层不适用。";
  if (options.depth !== null) {
    const { minDepth, maxDepth } = script;
    if (minDepth !== null && minDepth >= -1 && options.depth < minDepth ||
        maxDepth !== null && maxDepth >= 0 && options.depth > maxDepth) return "消息深度超出配置。";
  }
}

function escapeMacro(value: string): string {
  const controls: Record<string, string> = { "\n": "n", "\r": "r", "\t": "t", "\v": "v", "\f": "f", "\0": "0" };
  return value.replace(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/g, (character) => "\\" + (controls[character] ?? character));
}

export function testRegex(script: RegexScript, input: string, options: RegexTestOptions): RegexTestResult {
  if (options.depth !== null && !Number.isSafeInteger(options.depth)) throw new Error("模拟消息深度必须是整数或留空。");

  const skipped = regexSkippedReason(script, input, options);
  if (skipped) return { output: input, matches: [], unresolvedMacros: [], skipped };
  const invalidDepth = depthConfigurationError(script);
  if (invalidDepth) throw new Error(invalidDepth);

  const unresolved = new Set<string>();
  const macros = new Map(Object.entries(options.macros).map(([key, value]) => [key.trim().toLowerCase(), value]));
  const substitute = (text: string, escape = false) => text.replace(/\{\{([^{}]+)\}\}/g, (original, name: string) => {
    const value = macros.get(name.trim().toLowerCase());
    if (value !== undefined) return escape ? escapeMacro(value) : value;
    unresolved.add(name);
    return original;
  });
  const macroMode = Number(script.substituteRegex);
  const expression = macroMode === 1 || macroMode === 2
    ? substitute(script.findRegex, macroMode === 2) : script.findRegex;
  const regex = compileRegex(expression);

  const trimStrings = script.trimStrings.map((trim) => substitute(trim));
  const template = script.replaceString.replace(/\{\{match\}\}/gi, "$0");
  const matches: RegexMatch[] = [];
  // A replace callback lets the JS engine handle global/sticky advancement and zero-width matches.
  // Capture tokens are interpreted by the client convention, not by native replacement strings.
  const output = input.replace(regex, (text: string, ...args: unknown[]) => {
    const last = args[args.length - 1];
    const groups = last !== null && typeof last === "object" ? last as Record<string, string | undefined> : undefined;
    const offsetIndex = args.length - (groups ? 3 : 2);
    const start = args[offsetIndex] as number;
    const captures = args.slice(0, offsetIndex).map((value) => typeof value === "string" ? value : null);
    const named = Object.fromEntries(Object.entries(groups ?? {}).map(([name, value]) => [name, value ?? null]));
    matches.push({ start, end: start + text.length, text, captures, named });
    const replacement = template.replace(/\$(\d+)|\$<([^>]+)>/g, (_token, number: string | undefined, name: string | undefined) => {
      const index = Number(number);
      const value = number !== undefined ? (index === 0 ? text : captures[index - 1]) : groups?.[name!];
      return trimStrings.reduce((result, trim) => trim ? result.split(trim).join("") : result, value ?? "");
    });
    return substitute(replacement);
  });
  return { output, matches, unresolvedMacros: [...unresolved] };
}
