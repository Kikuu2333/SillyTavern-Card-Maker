import { REGEX_PLACEMENTS } from "../../sillytavern/regex";
import type { Preset } from "../../types/preset";
import type { CharacterCard } from "../../types/character";
import type { RegexLibrary, RegexResource, RegexSample, RegexScript } from "../../types/regex";
import { genId } from "../../utils/id";
import { asRecord } from "../../utils/json";
import { addFolder, moveEntries } from "../worldbook/folders";
import { cardRegexAssociations, packageCharacterRegex } from "./characterRegex";
import { copyRegexResource, createRegexResource, removeRegexResources } from "./regexData";
import { compileRegex, depthConfigurationError } from "./regexTestEngine";
import { readTestOptions } from "./workbenchData";

export const regexFields = [
  "scriptName", "findRegex", "replaceString", "trimStrings", "placement", "disabled", "markdownOnly",
  "promptOnly", "runOnEdit", "substituteRegex", "minDepth", "maxDepth",
] as const;
type RegexField = typeof regexFields[number];
type TextField = "findRegex" | "replaceString";
export interface RegexAiSelection { resourceId: string; field: TextField; start: number; end: number; text: string; }
export type RegexAiScope = "any" | "script" | "findRegex" | "replaceString" | "configuration" | "scriptName" | "selection";
export interface RegexAiTarget { id: string; scope: RegexAiScope; selection?: RegexAiSelection; }
export interface RegexAiChange { field: RegexField; before: unknown; after: unknown; offset?: number; }
export interface RegexAiRow { action: string; target: string; resourceId?: string; detail: string; changes?: RegexAiChange[]; error?: string; }
export interface RegexAiPlan {
  before: RegexLibrary;
  after: RegexLibrary;
  rows: RegexAiRow[];
  description: string;
  createdTemps: Map<string, string>;
  tests: { resourceId: string; sample: RegexSample }[];
  changed: Set<string>;
  updated: Set<string>;
  moved: Set<string>;
  deleted: Set<string>;
  groups: Set<string>;
  invalid: boolean;
  authorization?: { key: string; operations: string[] }[];
}

const nonempty = (value: unknown, name: string): string => {
  if (typeof value !== "string" || !value.trim()) throw new Error(name + "需要非空文本。");
  return value;
};
const isField = (value: string): value is RegexField => regexFields.some((field) => field === value);
const operationKeys: Record<string, readonly string[]> = {
  create_folder: ["tempId", "name", "parentId"], create_script: ["tempId", "fields", "folderId"],
  update_script: ["id", "fields"], patch_text: ["id", "field", "before", "after", "start"],
  move_script: ["id", "folderId"], delete_script: ["id"],
  create_group: ["tempId", "name", "scriptIds"], set_group_members: ["id", "scriptIds"],
  add_group_member: ["id", "scriptId"], remove_group_member: ["id", "scriptId"],
};

function patchFields(value: unknown, complete = false) {
  const raw = asRecord(value);
  const entries = Object.entries(raw);
  if (!entries.length || complete && !regexFields.every((field) => Object.prototype.hasOwnProperty.call(raw, field))) {
    throw new Error(complete ? "新建脚本须完整提供 12 个标准字段。" : "需要至少一个可编辑字段。");
  }
  for (const [key, item] of entries) {
    if (!isField(key)) throw new Error("不能写入字段 " + key + "。");
    const valid = key === "scriptName" ? typeof item === "string" && !!item.trim() :
      key === "findRegex" || key === "replaceString" ? typeof item === "string" :
      key === "trimStrings" ? Array.isArray(item) && item.every((part) => typeof part === "string") :
      key === "placement" ? Array.isArray(item) && item.every((part) => REGEX_PLACEMENTS.some(({ value }) => part === value)) :
      key === "minDepth" || key === "maxDepth" ? item === null || typeof item === "number" && Number.isSafeInteger(item) :
      key === "substituteRegex" ? item === 0 || item === 1 || item === 2 : typeof item === "boolean";
    if (!valid) throw new Error(key + " 的值不符合正则字段类型。");
  }
  return raw as Partial<RegexScript>;
}

function validateScript(script: RegexScript) {
  const depth = depthConfigurationError(script);
  if (depth) throw new Error(depth);
  if (Number(script.substituteRegex) !== 0 && /\{\{[^{}]+\}\}/.test(script.findRegex)) {
    if ([1, 2].includes(Number(script.substituteRegex))) return "查找表达式含宏，须在给定测试值下验证。";
  }
  compileRegex(script.findRegex);
  return "";
}

function allows(target: RegexAiTarget, id: string, fields: readonly string[], selectionPatch = false) {
  if (target.scope === "any") return;
  if (target.id !== id) throw new Error("操作超出当前正则的修改范围。");
  if (target.scope === "script") return;
  if (target.scope === "selection" && selectionPatch) return;
  if (target.scope === "configuration" && fields.every((field) => !["findRegex", "replaceString", "scriptName"].includes(field))) return;
  if (fields.length === 1 && fields[0] === target.scope) return;
  throw new Error("操作超出所选字段或文本范围。");
}

export function planRegexOperations(
  response: Record<string, unknown>, before: RegexLibrary, target: RegexAiTarget, authorized?: ReadonlySet<string>, readable?: ReadonlySet<string>,
): RegexAiPlan {
  const rows: RegexAiRow[] = [];
  const originals = new Map(before.entries.map((entry) => [entry.id, entry]));
  const entries = new Map(originals);
  let folders = before.folders;
  const groups = new Map(before.groups.map((group) => [group.id, group]));
  const temps = new Map<string, { kind: "script" | "folder" | "group"; id: string }>();
  const changed = new Set<string>(), updated = new Set<string>(), moved = new Set<string>(), deleted = new Set<string>();
  const missing = new Map<string, Set<string>>();
  function authorize(kind: "script" | "group", id: string, operation: string, requiresBody = false) {
    if (!authorized || target.scope !== "any") return;
    const key = JSON.stringify([kind, id]);
    if (authorized.has(key) && (!requiresBody || !readable || readable.has(key))) return;
    if (!(kind === "script" ? originals.has(id) : before.groups.some((group) => group.id === id))) return;
    const operations = missing.get(key) ?? new Set();
    operations.add(operation);
    missing.set(key, operations);
  }
  const changedGroups = new Set<string>();
  const resolve = (kind: "script" | "folder" | "group", ref: unknown): string => {
    const temp = asRecord(ref).tempId;
    const id = typeof ref === "string" ? ref : typeof temp === "string" && temps.get(temp)?.kind === kind ? temps.get(temp)?.id : undefined;
    const known = kind === "script" ? entries : kind === "group" ? groups : new Map(folders.map((folder) => [folder.id, folder]));
    if (!id || !known.has(id)) throw new Error("无效 " + kind + " 引用 " + JSON.stringify(ref) + "。");
    return id;
  };
  const folder = (ref: unknown) => ref === null || ref === undefined ? null : resolve("folder", ref);
  const tempName = (ref: unknown) => {
    if (ref === undefined) return undefined;
    const name = nonempty(ref, "临时 ID");
    if (temps.has(name)) throw new Error("临时 ID 已被使用。");
    return name;
  };
  const register = (kind: "script" | "folder" | "group", id: string, temp?: string) => {
    if (temp) temps.set(temp, { kind, id });
  };
  const unrestricted = () => {
    if (target.scope !== "any") throw new Error("此操作需要「资源库操作」范围。");
  };
  function save(entry: RegexResource, script: RegexScript, changes: RegexAiChange[], action: string) {
    const detail = validateScript(script);
    entries.set(entry.id, { ...entry, script });
    changed.add(entry.id);
    if (originals.has(entry.id)) updated.add(entry.id);
    rows.push({ action, target: script.scriptName, resourceId: entry.id, detail, changes });
  }

  const rawOperations = Array.isArray(response.operations) ? response.operations : [];
  if (response.operations !== undefined && !Array.isArray(response.operations)) {
    rows.push({ action: "解析操作", target: "", detail: "", error: "operations 需要数组。" });
  }
  for (const raw of rawOperations) {
    const operation = asRecord(raw);
    const { op, id, tempId } = operation;
    try {
      const keys = typeof op === "string" ? operationKeys[op] : undefined;
      if (!Array.isArray(keys)) throw new Error("不支持的正则操作。");
      if (Object.keys(operation).some((key) => key !== "op" && !keys.includes(key))) {
        throw new Error("操作包含不支持的参数。");
      }
      if (op === "create_folder") {
        unrestricted();
        const temp = tempName(tempId);
        const name = nonempty(operation.name, "文件夹名");
        const destination = folder(operation.parentId);
        const newId = genId();
        folders = addFolder({ folders, entries: [] }, { id: newId, name, parentId: destination }).folders;
        register("folder", newId, temp);
        rows.push({ action: op, target: name, detail: destination ?? "根目录" });
      } else if (op === "create_script") {
        unrestricted();
        const temp = tempName(tempId);
        const fields = patchFields(operation.fields, true);
        const entry = createRegexResource(undefined, folder(operation.folderId));
        const script = { ...entry.script, ...fields };
        save(entry, script, regexFields.map((field) => ({ field, before: undefined, after: script[field] })), op);
        register("script", entry.id, temp);
      } else if (op === "update_script" || op === "patch_text") {
        const ref = resolve("script", id);
        authorize("script", ref, op, op === "patch_text" || Object.keys(asRecord(operation.fields))
          .some((key) => key === "findRegex" || key === "replaceString"));
        const entry = entries.get(ref)!;
        const current = entry.script;
        if (op === "update_script") {
          const fields = patchFields(operation.fields);
          allows(target, ref, Object.keys(fields));
          const changes = Object.keys(fields).filter(isField).map((field) => ({ field, before: current[field], after: fields[field] }));
          save(entry, { ...current, ...fields }, changes, op);
        } else {
          const field = operation.field;
          if (field !== "findRegex" && field !== "replaceString") throw new Error("局部修改需要查找表达式或替换内容。");
          const beforeText = operation.before;
          const after = operation.after;
          if (typeof beforeText !== "string" || !beforeText.length || typeof after !== "string") throw new Error("局部修改须给出非空原文和替换文本。");
          allows(target, ref, [field], true);
          const source = current[field];
          const selection = target.scope === "selection" ? target.selection : undefined;
          if (target.scope === "selection" && (!selection || selection.resourceId !== ref || selection.field !== field ||
              selection.text !== beforeText || source.slice(selection.start, selection.end) !== beforeText ||
              operation.start !== undefined && operation.start !== selection.start)) throw new Error("原文或选区已变化。");
          const start = selection?.start ?? source.indexOf(beforeText);
          if (start < 0 || !selection && (source.indexOf(beforeText, start + 1) >= 0 ||
              operation.start !== undefined && operation.start !== start)) {
            throw new Error("无法唯一定位原文。请选择具体文本区间，或提供更长的原文。");
          }
          const script = { ...current, [field]: source.slice(0, start) + after + source.slice(start + beforeText.length) };
          save(entry, script, [{ field, before: beforeText, after, offset: start }], op);
        }
      } else if (op === "move_script" || op === "delete_script") {
        unrestricted();
        const ref = resolve("script", id);
        authorize("script", ref, op);
        const entry = entries.get(ref)!;
        if (op === "move_script") {
          const destination = folder(operation.folderId);
          const [next] = moveEntries({ entries: [entry], folders }, new Set([ref]), destination).entries;
          entries.set(ref, next);
          moved.add(ref);
          rows.push({ action: op, target: entry.script.scriptName, resourceId: ref,
            detail: (folders.find(({ id: folderId }) => folderId === entry.folderId)?.name ?? "根目录") +
              " → " + (folders.find(({ id: folderId }) => folderId === destination)?.name ?? "根目录") });
        } else {
          const next = removeRegexResources({ entries: [...entries.values()], folders, groups: [...groups.values()] }, new Set([ref]));
          for (const group of next.groups) {
            if (groups.get(group.id)?.scriptIds.includes(ref)) changedGroups.add(group.id);
            groups.set(group.id, group);
          }
          entries.delete(ref);
          deleted.add(ref);
          rows.push({ action: op, target: entry.script.scriptName, resourceId: ref, detail: "删除正则及各组中的成员引用。" });
        }
      } else if (op === "create_group" || op === "set_group_members" || op === "add_group_member" || op === "remove_group_member") {
        unrestricted();
        const creating = op === "create_group";
        const temp = creating ? tempName(tempId) : undefined;
        const groupId = creating ? genId() : resolve("group", id);
        if (!creating) authorize("group", groupId, op);
        const group = creating ? { id: groupId, name: nonempty(operation.name, "组名"), scriptIds: [] } : groups.get(groupId)!;
        let scriptIds: string[];
        if (op === "add_group_member" || op === "remove_group_member") {
          const scriptId = resolve("script", operation.scriptId);
          if (op === "add_group_member" && group.scriptIds.includes(scriptId)) throw new Error("该脚本已在组内。");
          if (op === "remove_group_member" && !group.scriptIds.includes(scriptId)) throw new Error("该脚本不在组内。");
          scriptIds = op === "add_group_member" ? [...group.scriptIds, scriptId] : group.scriptIds.filter((item) => item !== scriptId);
        } else {
          if (!Array.isArray(operation.scriptIds)) throw new Error("scriptIds 需要有序引用数组。");
          scriptIds = operation.scriptIds.map((ref) => resolve("script", ref));
          if (new Set(scriptIds).size !== scriptIds.length) throw new Error("组内存在重复成员。");
        }
        groups.set(groupId, { ...group, scriptIds });
        changedGroups.add(groupId);
        register("group", groupId, temp);
        rows.push({ action: op, target: group.name, resourceId: groupId, detail: scriptIds.map((ref) => entries.get(ref)!.script.scriptName).join(" → ") || "空组" });
      }
    } catch (reason) {
      rows.push({ action: typeof op === "string" ? op : "解析操作", target: typeof id === "string" ? id : "", detail: "",
        error: reason instanceof Error ? reason.message : String(reason) });
    }
  }
  const tests: RegexAiPlan["tests"] = [];
  if (response.samples !== undefined && !Array.isArray(response.samples)) {
    rows.push({ action: "测试样本", target: "", detail: "", error: "samples 需要数组。" });
  }
  for (const raw of Array.isArray(response.samples) ? response.samples : []) {
    const item = asRecord(raw);
    try {
      const resourceId = resolve("script", item.scriptId);
      authorize("script", resourceId, "添加测试样本");
      if (target.scope !== "any" && resourceId !== target.id) throw new Error("样本超出所选正则范围。");
      if (typeof item.input !== "string" || item.expected !== null && typeof item.expected !== "string") {
        throw new Error("样本需要文本 input 和文本或 null 的 expected。");
      }
      const name = nonempty(item.name, "样本名称");
      const expectedMatches = item.expectedMatches;
      if (expectedMatches !== undefined && (typeof expectedMatches !== "number" || !Number.isSafeInteger(expectedMatches) || expectedMatches < 0)) {
        throw new Error("expectedMatches 需要非负整数。");
      }
      const expectedNamed = item.expectedNamed;
      if (expectedNamed !== undefined && (!Array.isArray(expectedNamed) || expectedNamed.some((value) =>
        value !== asRecord(value) || Object.values(asRecord(value)).some((part) => part !== null && typeof part !== "string")))) {
        throw new Error("expectedNamed 需要一组命名捕获对象。");
      }
      tests.push({ resourceId, sample: { id: genId(), name, input: item.input, expected: item.expected,
        options: readTestOptions(item.options), expectedMatches: expectedMatches as number | undefined, expectedNamed } });
    } catch (reason) {
      rows.push({ action: "测试样本", target: "", detail: "", error: reason instanceof Error ? reason.message : String(reason) });
    }
  }
  if (!rows.length && !tests.length) rows.push({ action: "解析操作", target: "", detail: "", error: "未收到正则操作或测试样本。" });
  const invalid = rows.some(({ error }) => !!error);
  const authorization = invalid ? [] : [...missing].map(([key, operations]) => ({ key, operations: [...operations] }));
  return {
    before, after: authorization.length ? before : { entries: [...entries.values()], folders, groups: [...groups.values()] }, rows, authorization,
    description: typeof response.summary === "string" ? response.summary : "",
    createdTemps: new Map([...temps].flatMap(([temp, { kind, id }]) => kind === "script" ? [[temp, id]] : [])),
    tests, changed, updated, moved, deleted,
    groups: changedGroups, invalid,
  };
}

export function regexPlanImpact(plan: RegexAiPlan, cards: readonly CharacterCard[], presets: readonly Preset[] = []) {
  const affectedIds = new Set([...plan.updated, ...plan.deleted]);
  const groupIds = new Set(plan.groups);
  const groups = plan.before.groups.filter(({ id, scriptIds }) => groupIds.has(id) || scriptIds.some((scriptId) => affectedIds.has(scriptId)));
  const groupSet = new Set(groups.map(({ id }) => id));
  return {
    groups,
    presets: presets.filter(({ regexAssociations }) => regexAssociations?.some(({ kind, id }) =>
      kind === "group" ? groupSet.has(id) : affectedIds.has(id))),
    cards: cards.filter((card) => cardRegexAssociations(card)?.some(({ kind, id }) =>
      kind === "group" ? groupSet.has(id) : affectedIds.has(id)) ||
      packageCharacterRegex(card, plan.before).rows.some(({ resourceId }) => resourceId && affectedIds.has(resourceId))),
  };
}

export function copyPlanScripts(plan: RegexAiPlan): RegexAiPlan {
  const originals = new Map(plan.before.entries.map((entry) => [entry.id, entry]));
  const copied = new Map<string, RegexResource>();
  const entries = plan.after.entries.map((entry) => {
    const original = originals.get(entry.id);
    if (!original || !plan.updated.has(entry.id)) return entry;
    copied.set(entry.id, copyRegexResource(entry));
    return original;
  });
  const remap = (id: string) => copied.get(id)?.id ?? id;
  return {
    ...plan, after: { ...plan.after, entries: [...entries, ...copied.values()] },
    changed: new Set([...plan.changed].map(remap)), updated: new Set(),
    tests: plan.tests.map((test) => ({ ...test, resourceId: remap(test.resourceId) })),
  };
}

export function sampleResult(sample: RegexSample, value: { output: string; matches: { named: Record<string, string | null> }[]; skipped?: string }) {
  const { expected, expectedMatches, expectedNamed } = sample;
  if (expected === null && expectedMatches === undefined && expectedNamed === undefined) return "未设置预期";
  if (value.skipped) return "脚本未执行 · " + value.skipped;
  return (expected === null || value.output === expected) &&
    (expectedMatches === undefined || value.matches.length === expectedMatches) &&
    (expectedNamed === undefined || expectedNamed.length === value.matches.length && expectedNamed.every((group, index) => {
      const actual = value.matches[index].named;
      return Object.keys(actual).length === Object.keys(group).length &&
        Object.entries(group).every(([key, expectedValue]) => Object.prototype.hasOwnProperty.call(actual, key) && actual[key] === expectedValue);
    })) ? "通过" : "失败 · 实际结果与预期不同";
}
