import type { RegexScenario, RegexTestOptions, RegexTestTarget, RegexTextTemplate, RegexWorkbenchState } from "../../types/regex";
import { genId } from "../../utils/id";
import { asRecord } from "../../utils/json";
import { defaultTestOptions } from "./regexData";

const isText = (value: unknown): value is string => typeof value === "string";
const text = (value: unknown, fallback = "") => isText(value) ? value : fallback;
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

function option<T extends string>(value: unknown, choices: readonly T[]): T {
  return choices.find((choice) => choice === value) ?? choices[0];
}

export function readTestOptions(value: unknown): RegexTestOptions {
  const raw = asRecord(value);
  return {
    ...defaultTestOptions,
    stage: option(raw.stage, ["direct", "message", "display", "prompt"]),
    depth: typeof raw.depth === "number" && Number.isSafeInteger(raw.depth) ? raw.depth : null,
    placement: typeof raw.placement === "number" && Number.isSafeInteger(raw.placement) ? raw.placement : 2,
    isEdit: raw.isEdit === true,
    macros: Object.fromEntries(Object.entries(asRecord(raw.macros)).filter((pair): pair is [string, string] => isText(pair[1]))),
  };
}

export function parseTestMacros(value: string): Record<string, string> {
  const raw: unknown = JSON.parse(value);
  if (raw !== asRecord(raw) || Object.values(asRecord(raw)).some((item) => !isText(item))) {
    throw new Error("模拟宏必须是键和值均为文本的 JSON 对象。");
  }
  return raw as Record<string, string>;
}

function targets(value: unknown): RegexTestTarget[] {
  return array(value).map(asRecord).flatMap(({ kind, id }) =>
    (kind === "script" || kind === "group" || kind === "card" || kind === "preset") && isText(id) && id ? [{ kind, id }] : []);
}

export function newScenario(name: string, selected: RegexTestTarget[] = []): RegexScenario {
  return { id: genId(), name, targets: selected };
}

export function readWorkbench(value: unknown): RegexWorkbenchState {
  const raw = asRecord(value);
  const options = readTestOptions(raw.options);
  const stage = option(raw.stage, ["direct", "message", "display", "prompt"]);
  const width = typeof raw.width === "number" && Number.isFinite(raw.width) ? raw.width : 390;
  const seen = new Set<string>();
  const scenarios = array(raw.scenarios).map(asRecord).map((item, index) => {
    let id = text(item.id) || genId();
    while (seen.has(id)) id = genId();
    seen.add(id);
    return { id, name: text(item.name, "方案 " + (index + 1)), targets: targets(item.targets) };
  });
  const preview = option(raw.preview, ["source", "player", "ai"]);
  const previousPurpose = isText(raw.protocolId) && raw.protocolId ? "protocol" : preview === "player" ? "preview" : "test";
  return {
    purpose: option(raw.purpose, [previousPurpose, "test", "preview", "protocol"]),
    input: text(raw.input), templateId: text(raw.templateId), scriptId: text(raw.scriptId),
    ...(isText(raw.protocolId) && raw.protocolId ? {
      protocolId: raw.protocolId, protocolAliases: raw.protocolAliases === true,
      protocolExpectation: raw.protocolExpectation === "invalid" ? "invalid" as const : "valid" as const,
    } : {}),
    mode: option(raw.mode, ["single", "sequence", "compare"]),
    stage, options, macroText: text(raw.macroText, JSON.stringify(options.macros, null, 2)),
    preview,
    width: Math.min(1920, Math.max(240, width)), theme: option(raw.theme, ["light", "dark"]),
    layout: option(raw.layout, ["columns", "rows", "switch"]),
    sequence: targets(raw.sequence), scenarios,
  };
}

export function newTemplate(input: string, options?: RegexTestOptions): RegexTextTemplate {
  const now = Date.now();
  return { id: genId(), name: "新建原文模板", input, category: "", description: "", options, createdAt: now, updatedAt: now };
}

export function readTemplates(value: unknown): RegexTextTemplate[] {
  const seen = new Set<string>();
  return array(value).map(asRecord).flatMap((item) => {
    if (!isText(item.input)) return [];
    let id = text(item.id) || genId();
    while (seen.has(id)) id = genId();
    seen.add(id);
    const createdAt = typeof item.createdAt === "number" && Number.isFinite(item.createdAt) ? item.createdAt : Date.now();
    return [{
      id, name: text(item.name, "原文模板"), input: item.input, category: text(item.category),
      description: text(item.description), options: item.options == null ? undefined : readTestOptions(item.options),
      createdAt, updatedAt: typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt,
    }];
  });
}

export function templateBackup(templates: RegexTextTemplate[], state?: RegexWorkbenchState): string {
  return JSON.stringify({ format: "stcm.regex-templates", version: 1, templates, state }, null, 2);
}

export function readTemplateBackup(input: string): { templates: RegexTextTemplate[]; state?: RegexWorkbenchState } {
  const raw = asRecord(JSON.parse(input.replace(/^\uFEFF/, "")));
  if (raw.format !== "stcm.regex-templates" || raw.version !== 1 || !Array.isArray(raw.templates) ||
    raw.templates.some((item) => !isText(asRecord(item).input))) {
    throw new Error("请选择有效的 2.2 原文模板备份（版本 1）。");
  }
  return { templates: readTemplates(raw.templates), state: raw.state == null ? undefined : readWorkbench(raw.state) };
}
