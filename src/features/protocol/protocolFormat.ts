import type { OutputField, OutputProtocol, RegexProtocolBinding } from "../../types/protocol";
import type { RegexMatch } from "../../types/regex";
import { protocolError, validateFieldValue } from "./protocolData";

const escapeRegex = (value: string) => value.replace(/[.*+?^\x24{}()|[\]\\\/]/g, "\\$&");
const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
const encode = (value: string) => value.replace(/[&<>"']/g, (char) => entities[char]);
const decode = (value: string) => value.replace(/&(amp|lt|gt|quot|apos);/g, (entity) =>
  Object.keys(entities).find((char) => entities[char] === entity) ?? entity);
const wireValue = String.raw`(?:[^<>&\r\n]|&(?:amp|lt|gt|quot|apos);)*`;
const h = String.raw`[ \t]*`;
const nl = String.raw`\r?\n`;
const lineEnd = String.raw`(?=\r?$)`;

function fieldName(field: OutputField, compatible: boolean): string[] {
  return compatible ? [field.outputName, ...field.aliases] : [field.outputName];
}

function fieldPattern(protocol: OutputProtocol, field: OutputField, compatible: boolean, groupsSoFar: number) {
  const names = fieldName(field, compatible).map(escapeRegex).join("|");
  if (protocol.format === "labels") return {
    source: h + "(?:" + names + ")" + h + "[:：](" + wireValue + ")", group: groupsSoFar + 1,
  };
  if (compatible && field.aliases.length) {
    const paired = fieldName(field, compatible).map(escapeRegex)
      .map((name) => "<" + name + ">" + wireValue + "</" + name + ">").join("|");
    return {
      source: h + "(?=(?:" + paired + "))<(?:" + names + ")>(" + wireValue + ")</(?:" + names + ")>" + h,
      group: groupsSoFar + 1,
    };
  }
  return { source: h + "<" + names + ">(" + wireValue + ")</" + names + ">" + h, group: groupsSoFar + 1 };
}

export function compileProtocol(protocol: OutputProtocol, compatible = false) {
  const error = protocolError(protocol);
  if (error) throw new Error(error);
  const captures: RegexProtocolBinding["captures"] = [];
  let group = 0;
  const fields = protocol.fields.map((field) => {
    const part = fieldPattern(protocol, field, compatible, group);
    group = part.group;
    captures.push({ fieldId: field.id, group });
    return field.required ? part.source + nl : "(?:" + part.source + nl + ")?";
  });
  const tag = escapeRegex(protocol.blockTag);
  const source = "^" + h + "<" + tag + ">" + h + nl + fields.join("") + h + "</" + tag + ">" + h + lineEnd;
  return { findRegex: "/" + source + "/gm", binding: { protocolId: protocol.id, captures, acceptAliases: compatible } };
}

export type ProtocolSampleKind = "normal" | "missing" | "malformed" | "alias";
export const protocolSampleKinds: Record<ProtocolSampleKind, string> = {
  normal: "标准输出", missing: "缺失必需字段", malformed: "错误格式", alias: "旧字段别名",
};

function sampleValue(field: OutputField): string {
  if (field.example) return field.example;
  if (field.constraints.choices?.length) return field.constraints.choices[0];
  if (field.type === "number") return String(field.constraints.min ?? Math.min(0, field.constraints.max ?? 0));
  if (field.type === "boolean") return "true";
  const length = field.constraints.min ?? Math.min(2, field.constraints.max ?? 2);
  if (length > 10000) throw new Error("请为该字段填写符合约束的示例值。");
  const value = "例".repeat(length);
  if (validateFieldValue(field, value)) throw new Error("请为该字段填写符合约束的示例值。");
  return value;
}

export function protocolSample(protocol: OutputProtocol, kind: ProtocolSampleKind) {
  const omitted = kind === "missing" ? protocol.fields.find(({ required }) => required)?.id : undefined;
  if (kind === "missing" && !omitted) throw new Error("该协议没有必需字段。");
  if (kind === "alias" && !protocol.fields.some(({ aliases }) => aliases.length)) throw new Error("该协议没有字段别名。");
  return ["<" + protocol.blockTag + ">", ...protocol.fields.filter(({ id }) => id !== omitted).map((field) => {
    const name = kind === "alias" ? field.aliases[0] ?? field.outputName : field.outputName;
    const value = encode(sampleValue(field));
    return protocol.format === "tags" ? "<" + name + ">" + value + "</" + name + ">" : name + "：" + value;
  }), "</" + protocol.blockTag + (kind === "malformed" ? "_错误" : "") + ">"].join("\n");
}

export function protocolInstructions(protocol: OutputProtocol) {
  const lines = protocol.fields.map((field) => {
    const { min, max, choices } = field.constraints;
    return [
      field.outputName + "（" + field.displayName + "，" + field.type + "，" + (field.required ? "必需" : "可省略") + "）",
      field.constraints.allowEmpty ? "允许留空" : "如无法确认值，遵循该字段的未知信息规则，不要编造",
      min !== undefined ? "最小值或最短长度 " + min : "",
      max !== undefined ? "最大值或最长长度 " + max : "",
      choices?.length ? "允许值 " + choices.join(" / ") : "", field.description,
    ].filter(Boolean).join("；");
  });
  return [
    protocol.description,
    "满足本条目规定的触发条件时，在正文以外另起一行输出以下区块。外层标签、字段名和字段顺序按示例，每个字段占一行。"
      + (protocol.format === "tags" ? "字段必须使用成对的标签。" : "字段名称后使用全角冒号，值紧随冒号。"),
    "值中的 &、<、>、引号使用对应 XML 实体。布尔值使用 true 或 false。",
    ...lines,
    "格式示例（示例值只是占位，实际值以剧情已确认信息和字段规则为准）\n" + protocolSample(protocol, "normal"),
  ].filter(Boolean).join("\n");
}

export interface ProtocolBlock {
  start: number;
  end: number;
  values: Map<string, string>;
}
export interface ProtocolCheck {
  blocks: ProtocolBlock[];
  issues: string[];
}

export function checkProtocolOutput(protocol: OutputProtocol, input: string, compatible = false): ProtocolCheck {
  const issues: string[] = [];
  const blocks: ProtocolBlock[] = [];
  const tag = escapeRegex(protocol.blockTag);
  const outer = new RegExp("^" + h + "<(/?)" + tag + ">" + h + lineEnd, "gm");
  const fieldIndex = new Map(protocol.fields.flatMap((field, index) =>
    fieldName(field, compatible).map((name) => [name, { field, index }] as const)));
  const patterns = protocol.format === "tags"
    ? new RegExp("^" + h + "<([^<>]+)>(" + wireValue + ")</\\1>" + h + "$", "u")
    : new RegExp("^" + h + "([^:：<>]+?)" + h + "[:：](" + wireValue + ")$", "u");
  let open: RegExpMatchArray | undefined;
  for (const token of input.matchAll(outer)) {
    if (!token[1]) {
      if (open) issues.push("遇到新的区块前，前一区块没有结束。");
      open = token;
      continue;
    }
    if (!open) {
      issues.push("区块结束标签缺少匹配的起始标签。");
      continue;
    }
    const start = open.index!;
    const end = token.index! + token[0].length;
    const values = new Map<string, string>();
    const content = input.slice(start + open[0].length, token.index);
    const parts = content.split(/\r?\n/).slice(1, -1);
    if (!/^\r?\n/.test(content)) issues.push("字段必须与外层标签分行。");
    let previous = -1;
    for (const [index, line] of parts.entries()) {
      const match = patterns.exec(line);
      if (!match) {
        issues.push("区块第 " + (index + 2) + " 行格式无效。");
        continue;
      }
      const found = fieldIndex.get(match[1]);
      if (!found) {
        issues.push("未知字段 " + match[1] + "。");
        continue;
      }
      const { field, index: order } = found;
      if (values.has(field.id)) issues.push("重复字段 " + field.outputName + "。");
      else if (order < previous) issues.push("字段顺序不符合协议：" + field.outputName + "。");
      previous = order;
      const value = decode(match[2]);
      values.set(field.id, value);
      const error = validateFieldValue(field, value);
      if (error) issues.push(field.outputName + " " + error + "。");
    }
    for (const field of protocol.fields) if (field.required && !values.has(field.id)) {
      issues.push("缺少必需字段 " + field.outputName + "。");
    }
    blocks.push({ start, end, values });
    open = undefined;
  }
  if (open) issues.push("区块缺少正确的结束标签。");
  if (!blocks.length && !issues.length) issues.push("找不到独立的 <" + protocol.blockTag + "> 区块。");
  return { blocks, issues };
}

export function checkProtocolCaptures(
  protocol: OutputProtocol, input: string, matches: RegexMatch[], binding: RegexProtocolBinding, compatible = false,
): string[] {
  const { blocks, issues } = checkProtocolOutput(protocol, input, compatible);
  if (binding.protocolId !== protocol.id) return [...issues, "捕获映射属于其他协议。"];
  const fieldIds = new Set(protocol.fields.map(({ id }) => id));
  const mapped = new Set(binding.captures.map(({ fieldId }) => fieldId));
  for (const { fieldId } of binding.captures) if (!fieldIds.has(fieldId)) issues.push("捕获映射引用了失效字段 " + fieldId + "。");
  if (mapped.size !== binding.captures.length) issues.push("同一字段存在多个捕获映射。");
  const found = new Set<number>();
  for (const match of matches) {
    const index = blocks.findIndex(({ start, end }) => match.start >= start && match.end <= end && match.end > match.start);
    if (index < 0) {
      issues.push("正则匹配了协议区块之外的文本。");
      continue;
    }
    found.add(index);
    const { values } = blocks[index];
    for (const { fieldId, group } of binding.captures) {
      const actual = typeof group === "number" ? match.captures[group - 1] : match.named[group];
      const expected = values.get(fieldId);
      if ((typeof actual === "string" ? decode(actual) : undefined) !== expected) {
        issues.push("捕获组 " + group + " 与 " + (protocol.fields.find(({ id }) => id === fieldId)?.outputName ?? fieldId) + " 的协议值不一致。");
      }
    }
  }
  if (found.size < blocks.length) issues.push("正则未匹配全部协议区块。");
  return [...new Set(issues)];
}
