import type { OutputField, OutputProtocol, RegexProtocolBinding } from "../../types/protocol";
import { genId } from "../../utils/id";
import { asRecord } from "../../utils/json";

export function newProtocol(): OutputProtocol {
  const now = Date.now();
  return { id: genId(), schemaVersion: 1, revision: 1, name: "新建输出协议", description: "", format: "tags",
    blockTag: "status", fields: [], createdAt: now, updatedAt: now };
}

export function newOutputField(): OutputField {
  return { id: genId(), key: "", outputName: "", displayName: "", aliases: [], type: "string", required: true,
    constraints: {}, description: "", example: "" };
}

export const tagName = /^[\p{L}_][\p{L}\p{N}_.-]*$/u;
const keyName = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const captureName = /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u;
const labelName = /^[^\s:：<>](?:[^\r\n:：<>]*[^\s:：<>])?$/u;

export function validateFieldValue(field: OutputField, value: string): string | undefined {
  if (value === "") return field.constraints.allowEmpty ? undefined : "不可为空";
  if (/[\r\n]/.test(value)) return "值必须占一行";
  if (field.type === "boolean" && value !== "true" && value !== "false") return "应为 true 或 false";
  if (field.type === "number" && (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) ||
      !Number.isFinite(Number(value)))) return "应为有限十进制数字";
  const { min, max, choices } = field.constraints;
  const size = field.type === "number" ? Number(value) : [...value].length;
  if (min !== undefined && size < min) return "低于最小值或最短长度";
  if (max !== undefined && size > max) return "超过最大值或最长长度";
  if (choices?.length && !choices.includes(value)) return "不在允许值列表中";
}

export function protocolError(protocol: OutputProtocol): string | undefined {
  if (!protocol.name.trim() || !tagName.test(protocol.blockTag)) return "需要协议名称和有效的外层标签。";
  const ids = new Set<string>();
  const keys = new Set<string>();
  const names = new Set<string>();
  const nameRule = protocol.format === "tags" ? tagName : labelName;
  for (const field of protocol.fields) {
    const title = field.displayName || field.outputName || field.key;
    if (!field.id || ids.has(field.id) || !keyName.test(field.key) || keys.has(field.key)) {
      return "字段 ID 和机器标识必须唯一，机器标识使用英文字母、数字或下划线，且不能以数字开头。";
    }
    ids.add(field.id);
    keys.add(field.key);
    if (!field.displayName.trim()) return "每个字段需要玩家显示名称。";
    for (const name of [field.outputName, ...field.aliases]) {
      if (!nameRule.test(name) || names.has(name) || protocol.format === "tags" && name === protocol.blockTag) {
        return "字段输出名称和别名必须符合格式、互不重复，且标签名称不能与外层标签相同。";
      }
      names.add(name);
    }
    const { min, max, choices } = field.constraints;
    const bounds = [min, max].filter((n) => n !== undefined);
    if (bounds.some((n) => !Number.isFinite(n) ||
      field.type === "boolean" || field.type === "string" && (!Number.isSafeInteger(n) || n < 0)) ||
      min !== undefined && max !== undefined && min > max) return title + " 的约束范围无效。";
    if (choices?.some((choice) => validateFieldValue(field, choice))) return title + " 有不符合类型或范围的允许值。";
    if (field.example !== "" && validateFieldValue(field, field.example)) return title + " 的示例值不符合约束。";
    if (field.initialValue !== undefined && (typeof field.initialValue !== field.type ||
      validateFieldValue(field, String(field.initialValue)))) return title + " 的初始值不符合约束。";
  }
}

export function stringIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return [...new Set(value.filter((part): part is string => typeof part === "string" && part.length > 0))];
}

export function readBindings(value: unknown): RegexProtocolBinding[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  return value.flatMap((row) => {
    const data = asRecord(row);
    if (typeof data.protocolId !== "string" || !data.protocolId || seen.has(data.protocolId)) return [];
    seen.add(data.protocolId);
    const captures = (Array.isArray(data.captures) ? data.captures : []).map(asRecord)
      .filter(({ fieldId, group }) => typeof fieldId === "string" && fieldId.length > 0 &&
        (typeof group === "number" && Number.isSafeInteger(group) && group > 0 ||
          typeof group === "string" && captureName.test(group)));
    return [{ protocolId: data.protocolId,
      ...(typeof data.acceptAliases === "boolean" ? { acceptAliases: data.acceptAliases } : {}),
      captures: captures.map(({ fieldId, group }) =>
      ({ fieldId: fieldId as string, group: group as string | number })) }];
  });
}

export function readProtocols(value: unknown): OutputProtocol[] {
  const ids = new Set<string>();
  return (Array.isArray(value) ? value : []).flatMap((raw) => {
    const item = asRecord(raw);
    if (item.schemaVersion !== 1 || typeof item.id !== "string" || !item.id || ids.has(item.id) ||
      !Number.isSafeInteger(item.revision) || Number(item.revision) < 1 ||
      typeof item.createdAt !== "number" || typeof item.updatedAt !== "number" ||
      typeof item.name !== "string" || typeof item.description !== "string" || typeof item.blockTag !== "string" ||
      item.format !== "tags" && item.format !== "labels" || !Array.isArray(item.fields)) return [];
    const fields = item.fields.map(asRecord);
    if (fields.some((field) =>
      [field.id, field.key, field.outputName, field.displayName, field.description, field.example]
        .some((part) => typeof part !== "string") ||
      !Array.isArray(field.aliases) || field.aliases.some((alias) => typeof alias !== "string") ||
      field.type !== "string" && field.type !== "number" && field.type !== "boolean" ||
      typeof field.required !== "boolean" || field.constraints !== asRecord(field.constraints) ||
      (asRecord(field.constraints).allowEmpty !== undefined && typeof asRecord(field.constraints).allowEmpty !== "boolean") ||
      (field.valueSource !== undefined && field.valueSource !== "output" && field.valueSource !== "manual") ||
      (field.updateRule !== undefined && field.updateRule !== "replace" && field.updateRule !== "keep-on-empty") ||
      (field.initialValue !== undefined && typeof field.initialValue !== field.type) ||
      (asRecord(field.constraints).choices !== undefined && (!Array.isArray(asRecord(field.constraints).choices) ||
        (asRecord(field.constraints).choices as unknown[]).some((choice) => typeof choice !== "string"))))) return [];
    ids.add(item.id);
    return [item as unknown as OutputProtocol];
  });
}
