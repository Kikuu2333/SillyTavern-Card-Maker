import { newRegexScript, normalizeRegexScript, regexJson } from "../../sillytavern/regex";
import type { RegexLibrary, RegexResource, RegexSample, RegexScript, RegexTestOptions } from "../../types/regex";
import type { BatchFile } from "../../utils/batchExport";
import { genId } from "../../utils/id";
import { asRecord } from "../../utils/json";
import { readBindings, stringIds } from "../protocol/protocolData";
import { normalizeFolders } from "../worldbook/folders";

export const defaultTestOptions: RegexTestOptions = {
  stage: "direct", placement: 2, depth: null, isEdit: false, macros: {},
};

const items = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const hasId = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const uniqueIds = (value: unknown) => [...new Set(items(value).filter(hasId))];

export function createRegexResource(
  script: RegexScript = newRegexScript(), folderId: RegexResource["folderId"] = null,
): RegexResource {
  return { id: genId(), script, folderId, samples: [] };
}

export function copyRegexResource(resource: RegexResource): RegexResource {
  const { embeddedFromCardId: _card, embeddedFromPresetId: _preset, embeddedIndex: _index, ...copy } = resource;
  return {
    ...copy, id: genId(), displayOrder: undefined,
    script: { ...resource.script, id: genId(), scriptName: (resource.script.scriptName || "未命名正则") + " (副本)" },
  };
}

function readSample(value: unknown): RegexSample {
  const sample = asRecord(value);
  const options = asRecord(sample.options);
  const stage = options.stage;
  return {
    id: hasId(sample.id) ? sample.id : genId(),
    name: typeof sample.name === "string" ? sample.name : "测试样本",
    input: typeof sample.input === "string" ? sample.input : "",
    expected: typeof sample.expected === "string" ? sample.expected : null,
    ...(typeof sample.expectedMatches === "number" && Number.isSafeInteger(sample.expectedMatches) && sample.expectedMatches >= 0
      ? { expectedMatches: sample.expectedMatches } : {}),
    ...(Array.isArray(sample.expectedNamed) && sample.expectedNamed.every((group) => group === asRecord(group) &&
      Object.values(asRecord(group)).every((value) => value === null || typeof value === "string"))
      ? { expectedNamed: sample.expectedNamed as RegexSample["expectedNamed"] } : {}),
    options: {
      stage: stage === "message" || stage === "display" || stage === "prompt" ? stage : "direct",
      placement: typeof options.placement === "number" ? options.placement : defaultTestOptions.placement,
      depth: typeof options.depth === "number" ? options.depth : null,
      isEdit: options.isEdit === true,
      macros: Object.fromEntries(Object.entries(asRecord(options.macros))
        .filter((entry): entry is [string, string] => typeof entry[1] === "string")),
    },
  };
}

export function normalizeRegexLibrary(value: unknown): RegexLibrary {
  const library = asRecord(value);
  const folders = normalizeFolders(library.folders);
  const folderIds = new Set(folders.map(({ id }) => id));
  const used = new Set<string>();
  const entries = items(library.entries).map(asRecord).map((entry): RegexResource => {
    let id = hasId(entry.id) ? entry.id : genId();
    while (used.has(id)) id = genId();
    used.add(id);
    return {
      ...entry,
      id,
      script: normalizeRegexScript(entry.script),
      folderId: hasId(entry.folderId) && folderIds.has(entry.folderId) ? entry.folderId : null,
      displayOrder: typeof entry.displayOrder === "number" ? entry.displayOrder : undefined,
      embeddedFromCardId: hasId(entry.embeddedFromCardId) ? entry.embeddedFromCardId : undefined,
      embeddedFromPresetId: hasId(entry.embeddedFromPresetId) ? entry.embeddedFromPresetId : undefined,
      embeddedIndex: typeof entry.embeddedIndex === "number" && Number.isInteger(entry.embeddedIndex) &&
        entry.embeddedIndex >= 0 ? entry.embeddedIndex : undefined,
      samples: items(entry.samples).map(readSample),
      ...(Array.isArray(entry.protocolBindings) ? { protocolBindings: readBindings(entry.protocolBindings) } : {}),
    };
  });
  const groupIds = new Set<string>();
  const groups = items(library.groups).map(asRecord).flatMap((group) => {
    if (!hasId(group.id) || groupIds.has(group.id)) return [];
    groupIds.add(group.id);
    return [{
      ...group,
      ...(Array.isArray(group.outputProtocolIds) ? { outputProtocolIds: stringIds(group.outputProtocolIds) } : {}),
      id: group.id, name: typeof group.name === "string" ? group.name : "未命名正则组",
      scriptIds: uniqueIds(group.scriptIds).filter((id) => used.has(id)),
    }];
  });
  return { entries, folders, groups };
}

export function regexLibraryBackup(library: RegexLibrary): string {
  return JSON.stringify({ format: "stcm.regex-library", version: 1, library }, null, 2);
}

export function readRegexLibraryBackup(text: string): RegexLibrary {
  const envelope = asRecord(JSON.parse(text.replace(/^\uFEFF/, "")));
  const library = asRecord(envelope.library);
  if (envelope.format !== "stcm.regex-library" || envelope.version !== 1 ||
      !Array.isArray(library.entries) || !Array.isArray(library.folders) || !Array.isArray(library.groups)) {
    throw new Error("请选择本编辑器的正则资源库备份（版本 1）。");
  }
  return normalizeRegexLibrary(library);
}

export function mergeRegexLibrary(current: RegexLibrary, backup: RegexLibrary): RegexLibrary {
  const merge = <T extends { id: string }>(before: T[], incoming: T[]): T[] => {
    const saved = new Set(incoming.map(({ id }) => id));
    return [...incoming, ...before.filter(({ id }) => !saved.has(id))];
  };
  return normalizeRegexLibrary({
    entries: merge(current.entries, backup.entries),
    groups: merge(current.groups, backup.groups),
    folders: merge(current.folders, backup.folders),
  });
}

export function updateRegexResource(library: RegexLibrary, id: string, patch: Partial<Omit<RegexScript, "id">>): RegexLibrary {
  return {
    ...library,
    entries: library.entries.map((entry) => entry.id === id
      ? { ...entry, script: { ...entry.script, ...patch, id: entry.script.id } }
      : entry),
  };
}

export function removeRegexResources(library: RegexLibrary, ids: ReadonlySet<string>): RegexLibrary {
  return {
    ...library,
    entries: library.entries.filter(({ id }) => !ids.has(id)),
    groups: library.groups.map((group) => ({ ...group, scriptIds: group.scriptIds.filter((id) => !ids.has(id)) })),
  };
}

export function orderedRegexResources(library: RegexLibrary, ids: Iterable<string>): RegexResource[] {
  const byId = new Map(library.entries.map((entry) => [entry.id, entry]));
  return [...new Set(ids)].flatMap((id) => {
    const entry = byId.get(id);
    return entry ? [entry] : [];
  });
}

export function reorderItems<T>(items: T[], from: number, delta: -1 | 1): T[] {
  const to = from + delta;
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function reorderIds(ids: string[], id: string, delta: -1 | 1): string[] {
  return reorderItems(ids, ids.indexOf(id), delta);
}

export function matchesRegexSearch(entry: RegexResource, query: string): boolean {
  if (!query) return true;
  const { scriptName, findRegex, replaceString } = entry.script;
  return [scriptName, findRegex, replaceString].some((text) => text.toLocaleLowerCase().includes(query));
}

export function regexBatchFiles(entries: readonly RegexResource[]): BatchFile[] {
  return entries.map(({ script }) => ({
    name: "regex-" + (script.scriptName.trim() || "untitled"), fallback: "regex-untitled", extension: "json",
    contents: () => ({ data: regexJson([script]) }),
  }));
}
